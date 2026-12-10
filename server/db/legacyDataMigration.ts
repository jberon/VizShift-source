/**
 * One-time carry-over of a pre-rename (QlikShift-era, before 2026-08-20)
 * local data directory into its VizShift home.
 *
 * The rename deliberately shipped without legacy compat code; this module is
 * the single boot-time exception so an evaluator install that upgrades in
 * place does not boot into a silently empty database.
 *
 * Precedence rule (tested): MIGRATE, don't read through. The legacy
 * directory is moved to the new name exactly once, the database files are
 * renamed, and the app only ever opens the new location afterwards. If the
 * new location already exists, it wins and the legacy directory is left
 * untouched (with a console notice) — post-rename state is never clobbered.
 *
 * Steps (mirroring the manual procedure in docs/upgrade.md):
 *   1. Directory level — only when no explicit *_DATA_DIR override is set
 *      and the per-OS legacy dir (…/QlikShift | …/qlikshift) exists while
 *      the new one does not: rename it. Cross-device rename failures fall
 *      back to a recursive copy that keeps the original as a backup.
 *   2. File level — inside the resolved data dir, rename
 *      qlikshift.db / -wal / -shm → vizshift.db* when vizshift.db does not
 *      exist yet. This also heals installs whose *_DATA_DIR points at the
 *      old directory, where only the file names are stale. Sidecars are
 *      renamed BEFORE the main file and rolled back together on failure —
 *      a vizshift.db without its -wal would silently drop the last
 *      transactions.
 *
 * Skipped entirely when SQLITE_DB_PATH is set: that variable predates the
 * rename unchanged, so a pinned database file was never renamed out from
 * under the operator.
 *
 * Every action (and every refusal) is operator-visible on the boot console.
 * Failures are loud but never fatal — the worst outcome is the documented
 * pre-task behavior (a fresh database, legacy data intact on disk) plus a
 * pointer at the manual steps.
 */

import { cpSync, existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import { legacyDataDirCandidate, resolveDataDir } from "./dataDir";

export interface LegacyCarryForwardResult {
  /** Directory-level move performed (copied=true → original kept as backup). */
  movedDir: { from: string; to: string; copied: boolean } | null;
  /** Database files renamed inside the data dir (legacy names). */
  renamedFiles: string[];
  /** Informational notices (already printed to the console). */
  notices: string[];
  /** Non-fatal problems (already printed to the console). */
  problems: string[];
}

function emptyResult(): LegacyCarryForwardResult {
  return { movedDir: null, renamedFiles: [], notices: [], problems: [] };
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function note(result: LegacyCarryForwardResult, text: string): void {
  result.notices.push(text);
  console.warn(`[upgrade] ${text}`);
}

function problem(result: LegacyCarryForwardResult, text: string): void {
  result.problems.push(text);
  console.error(`[upgrade] ${text}`);
}

let ranThisProcess = false;

/**
 * Runs once per process, before anything creates or opens the new data
 * directory (ensureDataDir() would defeat the "new dir doesn't exist yet"
 * precondition). Idempotent by state: on an already-migrated or fresh
 * install every precondition fails and nothing happens.
 */
export function carryForwardLegacyDataDir(): LegacyCarryForwardResult {
  const result = emptyResult();
  if (ranThisProcess) return result;
  ranThisProcess = true;

  // A pinned database file kept its exact path across the rename.
  if (process.env.SQLITE_DB_PATH?.trim()) return result;

  // Step 1: directory level (per-OS default locations only).
  const legacyDir = legacyDataDirCandidate();
  const newDir = resolveDataDir();
  if (legacyDir && existsSync(legacyDir)) {
    if (!existsSync(newDir)) {
      try {
        renameSync(legacyDir, newDir);
        result.movedDir = { from: legacyDir, to: newDir, copied: false };
      } catch (renameError) {
        try {
          cpSync(legacyDir, newDir, { recursive: true });
          result.movedDir = { from: legacyDir, to: newDir, copied: true };
          note(
            result,
            `could not rename ${legacyDir} → ${newDir} (${message(renameError)}); copied it instead. The original is kept as a backup — delete it once you've verified the upgrade.`,
          );
        } catch (copyError) {
          problem(
            result,
            `found pre-rename data at ${legacyDir} but could not move or copy it to ${newDir}: ${message(copyError)}. Booting with a fresh database — your data is untouched; follow the manual steps in docs/upgrade.md.`,
          );
          return result;
        }
      }
    } else {
      note(
        result,
        `both ${legacyDir} (pre-rename) and ${newDir} exist — using ${newDir}; the old directory was left untouched. Merge or delete it to silence this notice (see docs/upgrade.md).`,
      );
    }
  }

  // Step 2: file level, inside whatever directory resolution produced.
  const dir = resolveDataDir();
  renameLegacyDbFiles(dir, result);

  if (result.movedDir || result.renamedFiles.length > 0) {
    printCarryForwardNotice(result, dir);
  }
  return result;
}

/** Sidecar order matters: -wal/-shm move before the main file (see header). */
const DB_RENAME_ORDER = ["-wal", "-shm", ""] as const;

function renameLegacyDbFiles(dir: string, result: LegacyCarryForwardResult): void {
  const legacyDb = join(dir, "qlikshift.db");
  if (!existsSync(legacyDb)) return;
  if (existsSync(join(dir, "vizshift.db"))) {
    note(
      result,
      `${dir} contains both qlikshift.db (pre-rename) and vizshift.db — using vizshift.db; the old file was left untouched. Merge or delete it to silence this notice (see docs/upgrade.md).`,
    );
    return;
  }

  const pairs = DB_RENAME_ORDER.map((suffix) => ({
    fromName: `qlikshift.db${suffix}`,
    from: join(dir, `qlikshift.db${suffix}`),
    to: join(dir, `vizshift.db${suffix}`),
  })).filter((p) => existsSync(p.from));

  // Refuse the whole set if any target already exists (orphaned sidecar):
  // a partial rename risks pairing vizshift.db with a stale foreign -wal.
  const clash = pairs.find((p) => existsSync(p.to));
  if (clash) {
    problem(
      result,
      `not renaming qlikshift.db* in ${dir}: ${clash.to} already exists. Resolve the leftover file manually (see docs/upgrade.md).`,
    );
    return;
  }

  const done: Array<{ from: string; to: string }> = [];
  for (const p of pairs) {
    try {
      renameSync(p.from, p.to);
      done.push(p);
    } catch (err) {
      // Roll back so qlikshift.db keeps a consistent file set.
      for (const d of done.reverse()) {
        try {
          renameSync(d.to, d.from);
        } catch {
          /* best effort — the problem line below names the directory */
        }
      }
      problem(
        result,
        `could not rename ${p.from} → ${p.to}: ${message(err)}. Left the pre-rename files in place — follow the manual steps in docs/upgrade.md.`,
      );
      return;
    }
  }
  result.renamedFiles.push(...pairs.map((p) => p.fromName));
}

/** Operator-visible boot notice, in the style of the first-launch box. */
function printCarryForwardNotice(result: LegacyCarryForwardResult, dir: string): void {
  const lines = [
    "",
    "┌─ VizShift upgrade: pre-rename (QlikShift) data carried forward ──",
  ];
  if (result.movedDir) {
    lines.push(
      `│ Data directory ${result.movedDir.copied ? "copied" : "moved"}:`,
      `│   ${result.movedDir.from}`,
      `│   → ${result.movedDir.to}`,
    );
    if (result.movedDir.copied) {
      lines.push("│   (the original directory is kept as a backup)");
    }
  }
  if (result.renamedFiles.length > 0) {
    lines.push(
      `│ Database files renamed in ${dir}:`,
      `│   ${result.renamedFiles.join(", ")} → vizshift.db*`,
    );
  }
  lines.push(
    "│ Your existing jobs, users, and settings are ready to use.",
    "│ Browser-side state (favorites, tour progress, …) migrates on the",
    "│ next page load in each browser.",
    "└───────────────────────────────────────────────────────────────────",
    "",
  );
  console.info(lines.join("\n"));
}

/** Test seam — allows exercising the once-per-process guard. */
export function __resetLegacyCarryForwardForTests(): void {
  ranThisProcess = false;
}

// Regression tests for Task #329's CLI retention pruning (Task #333).
//
// Two independent guarantees are pinned here:
//
//  1. pruneAfterCliBackup — hermetic, real files in a temp dir. Only the
//     retention-settings module is mocked (it needs the storage singleton);
//     localBackupFs stays REAL so the traversal-safe pruning is exercised
//     against an actual directory tree.
//
//  2. The CLI import path stays LIGHT: nothing statically reachable from
//     scripts/sqlite-backup.ts (including the modules pruneAfterCliBackup
//     dynamically imports) may pull in server/index.ts — the Express
//     bootstrap. That was a real bug during #329: importing the route
//     module dragged the entire server into a one-shot cron script.
//     server/services/localBackupFs.ts exists precisely to prevent that.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// ---------------------------------------------------------------------------
// Mocks. pruneAfterCliBackup imports these dynamically; vi.mock intercepts
// dynamic imports too. localBackupFs is passthrough-by-default with a
// per-test override hook so the "never throws" invariant can be exercised.
// ---------------------------------------------------------------------------

let retentionMeta: () => Promise<{
  configured: boolean;
  keepLast: number;
  updatedAt: string | null;
  updatedBy: string | null;
}>;

vi.mock("../server/services/backupRetentionSettings", () => ({
  BACKUP_RETENTION_DEFAULT_KEEP_LAST: 10,
  loadBackupRetentionMeta: () => retentionMeta(),
}));

type PruneFn = (
  root: string,
  keepLast: number,
  protectName?: string,
) => { pruned: string[]; errors: string[] };

let pruneOverride: PruneFn | null = null;

vi.mock("../server/services/localBackupFs", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../server/services/localBackupFs")>();
  return {
    ...actual,
    pruneLocalBackups: ((root, keepLast, protectName) =>
      (pruneOverride ?? actual.pruneLocalBackups)(
        root,
        keepLast,
        protectName,
      )) satisfies PruneFn,
  };
});

import { pruneAfterCliBackup } from "./sqlite-backup";

// ---------------------------------------------------------------------------
// Helpers — real backup-shaped directories with distinct, ordered mtimes.
// ---------------------------------------------------------------------------

let root: string;

/** Creates a backup dir `name` whose vizshift.db has the given mtime. */
function makeBackup(name: string, ageMinutes: number): void {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const db = join(dir, "vizshift.db");
  writeFileSync(db, `fake db for ${name}`);
  const t = new Date(Date.now() - ageMinutes * 60_000);
  utimesSync(db, t, t);
}

function remaining(): string[] {
  return readdirSync(root).sort();
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qs-prune-test-"));
  pruneOverride = null;
  retentionMeta = async () => ({
    configured: true,
    keepLast: 2,
    updatedAt: null,
    updatedBy: null,
  });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const silent = () => {};

describe("pruneAfterCliBackup", () => {
  it("prunes the root down to the configured keepLast, newest kept", async () => {
    makeBackup("vizshift-backup-a", 40); // oldest
    makeBackup("vizshift-backup-b", 30);
    makeBackup("vizshift-backup-c", 20);
    makeBackup("vizshift-backup-d", 10); // newest (just created)

    const res = await pruneAfterCliBackup(root, "vizshift-backup-d", silent);

    expect(res.errors).toEqual([]);
    expect(res.pruned.sort()).toEqual([
      "vizshift-backup-a",
      "vizshift-backup-b",
    ]);
    expect(remaining()).toEqual(["vizshift-backup-c", "vizshift-backup-d"]);
  });

  it("never prunes the just-created backup, even if it sorts as excess", async () => {
    // Give the protected backup the OLDEST mtime so a naive newest-N cut
    // would select it for deletion.
    makeBackup("vizshift-backup-new", 90);
    makeBackup("vizshift-backup-x", 30);
    makeBackup("vizshift-backup-y", 20);
    makeBackup("vizshift-backup-z", 10);

    const res = await pruneAfterCliBackup(root, "vizshift-backup-new", silent);

    expect(existsSync(join(root, "vizshift-backup-new"))).toBe(true);
    expect(res.pruned).not.toContain("vizshift-backup-new");
    // keepLast=2 keeps z & y; x is excess; "new" is excess-but-protected.
    expect(remaining()).toEqual([
      "vizshift-backup-new",
      "vizshift-backup-y",
      "vizshift-backup-z",
    ]);
  });

  it("falls back to the default keepLast when the retention read throws", async () => {
    retentionMeta = async () => {
      throw new Error("database unreadable (cron must not care)");
    };
    for (let i = 0; i < 12; i++) {
      makeBackup(`vizshift-backup-${String(i).padStart(2, "0")}`, 120 - i);
    }
    const logs: string[] = [];
    const res = await pruneAfterCliBackup(
      root,
      "vizshift-backup-11",
      (l) => logs.push(l),
    );

    // Default keepLast=10 → the two oldest go, ten stay.
    expect(res.pruned.sort()).toEqual([
      "vizshift-backup-00",
      "vizshift-backup-01",
    ]);
    expect(remaining()).toHaveLength(10);
    expect(logs.join("\n")).toContain("using default keepLast=10");
  });

  it("never throws when pruning itself blows up; reports nothing pruned", async () => {
    makeBackup("vizshift-backup-a", 20);
    makeBackup("vizshift-backup-b", 10);
    pruneOverride = () => {
      throw new Error("disk exploded mid-prune");
    };
    const logs: string[] = [];
    await expect(
      pruneAfterCliBackup(root, "vizshift-backup-b", (l) => logs.push(l)),
    ).resolves.toEqual({ pruned: [], errors: [] });
    expect(logs.join("\n")).toContain("retention pruning skipped");
    expect(remaining()).toEqual(["vizshift-backup-a", "vizshift-backup-b"]);
  });

  it("surfaces per-entry removal errors without throwing", async () => {
    pruneOverride = () => ({
      pruned: ["vizshift-backup-old"],
      errors: ["vizshift-backup-stuck: EACCES"],
    });
    const logs: string[] = [];
    const res = await pruneAfterCliBackup(root, "whatever", (l) =>
      logs.push(l),
    );
    expect(res.errors).toEqual(["vizshift-backup-stuck: EACCES"]);
    expect(logs.join("\n")).toContain("backup itself succeeded");
  });
});

// ---------------------------------------------------------------------------
// Import-graph lightness — static walk over TypeScript import/export/dynamic
// import specifiers. If anything reachable from the CLI (including the
// modules pruneAfterCliBackup imports at runtime) reaches server/index.ts,
// a cron backup would boot the whole Express server.
// ---------------------------------------------------------------------------

const REPO = resolve(__dirname, "..");

function resolveSpecifier(fromFile: string, spec: string): string | null {
  if (spec.startsWith("node:")) return null;
  let base: string;
  if (spec.startsWith("@shared/")) {
    base = join(REPO, "shared", spec.slice("@shared/".length));
  } else if (spec.startsWith(".")) {
    base = resolve(dirname(fromFile), spec);
  } else {
    return null; // bare package specifier — not our code
  }
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    base.replace(/\.js$/, ".ts"),
    join(base, "index.ts"),
  ];
  for (const c of candidates) {
    if (c.endsWith(".ts") || c.endsWith(".tsx")) {
      if (existsSync(c)) return c;
    }
  }
  return null;
}

/** All local .ts files transitively reachable from `entry` (static +
 *  dynamic import specifiers, regex-extracted — good enough for a tripwire). */
function reachableFiles(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [resolve(entry)];
  const specRe =
    /(?:import|export)\s[^"'`]*?from\s*["']([^"'`]+)["']|import\s*\(\s*["']([^"'`]+)["']\s*\)|import\s*["']([^"'`]+)["']/g;
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(specRe)) {
      const spec = m[1] ?? m[2] ?? m[3];
      if (!spec) continue;
      const next = resolveSpecifier(file, spec);
      if (next && !seen.has(next)) queue.push(next);
    }
  }
  return seen;
}

describe("CLI import path stays light", () => {
  it("scripts/sqlite-backup.ts never reaches server/index.ts (Express bootstrap)", () => {
    const reach = reachableFiles(join(REPO, "scripts", "sqlite-backup.ts"));
    expect(reach.size).toBeGreaterThan(3); // sanity: the walk actually walked
    // Note: server/routes/clientInfo.ts (a light audit-context helper) is
    // legitimately reachable via the storage/audit chain; the tripwire is
    // the Express bootstrap itself and the route-registration middleware
    // chain that drags it in.
    const offenders = [...reach].filter(
      (f) =>
        f === join(REPO, "server", "index.ts") ||
        f === join(REPO, "server", "routes.ts") ||
        f === join(REPO, "server", "routes", "index.ts") ||
        f === join(REPO, "server", "routes", "localBackup.ts"),
    );
    expect(offenders).toEqual([]);
  });

  it("server/services/localBackupFs.ts imports nothing beyond node builtins", () => {
    const src = readFileSync(
      join(REPO, "server", "services", "localBackupFs.ts"),
      "utf8",
    );
    const specs = [...src.matchAll(/from\s*["']([^"']+)["']/g)].map((m) => m[1]);
    expect(specs.length).toBeGreaterThan(0);
    for (const s of specs) {
      expect(s.startsWith("node:"), `unexpected import "${s}"`).toBe(true);
    }
  });
});

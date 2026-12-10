// Application data directory resolution — where local-first state lives
// (SQLite database, auto-generated local secrets, backups).
//
// Resolution order:
//   1. VIZSHIFT_DATA_DIR env var — explicit operator choice, always wins.
//   2. QLIKSHIFT_DATA_DIR env var — the pre-rename (2026-08-20) name,
//      honored as a DEPRECATED fallback with a one-time boot warning so an
//      upgraded install keeps finding its data. Set VIZSHIFT_DATA_DIR.
//   3. Development (NODE_ENV !== 'production'): `.data/` inside the project
//      directory, so dev state is visible, greppable, and disposable.
//   4. Production: the platform-conventional per-user app data directory:
//        Windows  %APPDATA%\VizShift
//        macOS    ~/Library/Application Support/VizShift
//        Linux    $XDG_DATA_HOME/vizshift or ~/.local/share/vizshift
//
// Nothing here creates directories — callers that need the directory call
// `ensureDataDir()` so read-only code paths never mkdir as a side effect.
// The one-time carry-over of a pre-rename QlikShift data directory lives in
// server/db/legacyDataMigration.ts (hooked into sqlite boot).

import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

function perOsDataDir(names: { win: string; mac: string; linux: string }): string {
  const home = homedir();
  // Per the XDG spec, an EMPTY base-dir variable must be treated as unset
  // (`?? `alone would happily produce a relative "vizshift" path).
  const appData = process.env.APPDATA?.trim();
  const xdgDataHome = process.env.XDG_DATA_HOME?.trim();
  switch (process.platform) {
    case "win32":
      return join(appData || join(home, "AppData", "Roaming"), names.win);
    case "darwin":
      return join(home, "Library", "Application Support", names.mac);
    default:
      return join(xdgDataHome || join(home, ".local", "share"), names.linux);
  }
}

let warnedDeprecatedDataDirEnv = false;

export function resolveDataDir(): string {
  const explicit = process.env.VIZSHIFT_DATA_DIR;
  if (explicit && explicit.trim()) {
    const value = explicit.trim();
    if (process.env.VIZSHIFT_DESKTOP === "1" && !isAbsolute(value)) {
      throw new Error("Packaged desktop VIZSHIFT_DATA_DIR must be absolute");
    }
    return value;
  }
  if (process.env.VIZSHIFT_DESKTOP === "1") {
    throw new Error("Packaged desktop VIZSHIFT_DATA_DIR is required");
  }
  const legacyExplicit = process.env.QLIKSHIFT_DATA_DIR;
  if (legacyExplicit && legacyExplicit.trim()) {
    if (!warnedDeprecatedDataDirEnv) {
      warnedDeprecatedDataDirEnv = true;
      console.warn(
        "[upgrade] QLIKSHIFT_DATA_DIR is deprecated (2026-08-20 rename): honoring it for now, but set VIZSHIFT_DATA_DIR to the same path instead.",
      );
    }
    return legacyExplicit.trim();
  }
  if (process.env.NODE_ENV !== "production") {
    return join(process.cwd(), ".data");
  }
  return perOsDataDir({ win: "VizShift", mac: "VizShift", linux: "vizshift" });
}

/**
 * The pre-rename (QlikShift-era) per-OS data directory this install would
 * have used, or null when per-OS resolution is not in play: an explicit
 * *_DATA_DIR override is set (the operator's directory kept its path across
 * the rename), or development mode (the dev `.data/` dir kept its name).
 * Pure resolution — existence checks are the caller's job.
 */
export function legacyDataDirCandidate(): string | null {
  if (process.env.VIZSHIFT_DATA_DIR?.trim()) return null;
  if (process.env.QLIKSHIFT_DATA_DIR?.trim()) return null;
  if (process.env.NODE_ENV !== "production") return null;
  return perOsDataDir({ win: "QlikShift", mac: "QlikShift", linux: "qlikshift" });
}

export function ensureDataDir(): string {
  const dir = resolveDataDir();
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Test seam — lets tests assert the deprecation warning fires exactly once. */
export function __resetDataDirWarningsForTests(): void {
  warnedDeprecatedDataDirEnv = false;
}

/**
 * Runtime-state exclusions for the public source download — the SINGLE
 * source of truth shared by:
 *
 *   - server/routes/download.ts (EXCLUDE lists used when building the zip)
 *   - scripts/probe-live-portal.ts (post-publish probe that scans the
 *     downloaded zip's entry names for instance-data leaks)
 *
 * Keeping both sides on this one module means a new runtime-state
 * exclusion added for the server is automatically covered by the live
 * probe — they can never drift apart.
 *
 * IMPORTANT: this module must stay pure (no fs, no server imports) so the
 * probe CLI can import it without booting the server (see
 * .agents/memory/cli-server-import-boundary.md).
 *
 * Scope: ONLY instance/runtime data whose leak would hand a customer this
 * instance's contents. Build junk the server also excludes (node_modules,
 * dist, coverage, …) is not a leak class and stays local to download.ts.
 */

/**
 * Directory segment names forbidden at ANY depth in the shipped zip.
 * `.data` holds the embedded SQLite database (jobs, audit chain, AI
 * chats); `data` holds the local storage driver's uploaded files;
 * `.agents` is internal agent working notes; Playwright run junk embeds
 * page snapshots of THIS instance.
 */
export const RUNTIME_STATE_DIRS = [
  ".data",
  "data",
  ".agents",
  "test-results",
  "playwright-report",
] as const;

/**
 * Directory names forbidden ONLY at the project/zip root. `storage/` at
 * the root holds per-org chargeback finance reports (tenant billing
 * data); the same name deeper in the tree (server/storage/**) is real
 * product source, so a blanket segment match would strip shipped code.
 */
export const RUNTIME_STATE_TOP_LEVEL_DIRS = ["storage"] as const;

/**
 * Basename patterns forbidden wherever they live.
 */
export const RUNTIME_STATE_FILE_PATTERNS: readonly RegExp[] = [
  // Anything starting with `.env` — covers .env, .env.production, and
  // sloppier backups like `.envbackup` / `.env.bak`.
  /^\.env/,
  // Any SQLite artifact wherever it lives: *.db / *.sqlite / *.sqlite3
  // plus WAL/SHM/journal sidecars AND backup-style names
  // (live.sqlite.bak, app.db.old). The leading negative lookahead spares
  // real source files whose FINAL extension is code/docs
  // (server/db.sqlite.ts is product code, not a database).
  /^(?!.*\.(ts|tsx|js|jsx|mjs|cjs|md|json|sql|snap)$).*\.(db|sqlite3?)([.-].*)?$/i,
  // DR exercise outputs (evidence/dr-YYYY-MM-DDTHHMMSSZ.md) are real run
  // evidence from THIS instance — WORM-archived per docs/dr-runbook.md §6,
  // never shipped. The tracked evidence/dr-template.md deliberately
  // doesn't match (basename lacks the date shape).
  /^dr-\d{4}-\d{2}-\d{2}T.*\.md$/,
];

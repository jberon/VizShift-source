"use strict";

// Offline, read-only inspection of a disposable runner workspace. Private
// snapshots contain raw settings and rows: never publish them as evidence.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

const MARKER = { kind: "synthetic-windows-upgrade", schemaVersion: 1 };
const SETTINGS = ["localBackups.retention", "localBackups.schedule", "measureNaming.config"];
const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = (message) => { throw new Error(message); };
const under = (parent, child) => {
  const rel = path.relative(parent, child);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

function checkedPath(input, type = "file", allowMissing = false) {
  if (typeof input !== "string" || !path.isAbsolute(input)) fail("An absolute path is required");
  const full = path.resolve(input);
  const parts = [];
  let cursor = full;
  while (true) {
    parts.unshift(cursor);
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  for (let i = 0; i < parts.length; i++) {
    let st;
    try { st = fs.lstatSync(parts[i]); }
    catch (e) {
      if (e.code === "ENOENT" && allowMissing && i === parts.length - 1) return full;
      throw e;
    }
    if (st.isSymbolicLink()) fail(`Symlink/junction refused: ${parts[i]}`);
    if (i < parts.length - 1 && !st.isDirectory()) fail(`Not a directory: ${parts[i]}`);
    if (i === parts.length - 1 && !(type === "directory" ? st.isDirectory() : st.isFile()))
      fail(`Expected regular ${type}: ${parts[i]}`);
  }
  return full;
}

function runnerRoot(runRoot) {
  const root = checkedPath(runRoot, "directory");
  const tmp = fs.realpathSync(os.tmpdir());
  const runner = process.env.RUNNER_TEMP ? checkedPath(process.env.RUNNER_TEMP, "directory") : null;
  if (![tmp, runner].filter(Boolean).some((base) => under(base, root)))
    fail("Run root must be a unique directory strictly below a runner temporary directory");
  const marker = path.join(root, "synthetic-upgrade-run.json");
  checkedPath(marker);
  const parsed = JSON.parse(fs.readFileSync(marker, "utf8"));
  if (parsed.kind !== MARKER.kind || parsed.schemaVersion !== MARKER.schemaVersion)
    fail("Invalid synthetic upgrade run marker");
  return root;
}

function child(root, input, type, allowMissing = false) {
  const full = checkedPath(input, type, allowMissing);
  if (!under(root, full)) fail(`Path outside synthetic run root: ${full}`);
  return full;
}

function fileInventory(root) {
  const result = Object.create(null);
  function walk(dir, prefix) {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      const st = fs.lstatSync(file);
      if (st.isSymbolicLink()) fail(`Symlink/junction refused: ${file}`);
      const relative = prefix ? `${prefix}/${name}` : name;
      if (st.isDirectory()) walk(file, relative);
      else if (st.isFile()) result[relative] = hash(fs.readFileSync(file));
      else fail(`Special file refused: ${file}`);
    }
  }
  walk(root, "");
  return result;
}

function rejectWorkspaceLinks(dir) {
  for (const name of fs.readdirSync(dir)) {
    const entry = path.join(dir, name);
    const st = fs.lstatSync(entry);
    if (st.isSymbolicLink()) fail(`Symlink/junction refused: ${entry}`);
    if (st.isDirectory()) rejectWorkspaceLinks(entry);
    else if (!st.isFile()) fail(`Special workspace file refused: ${entry}`);
  }
}

function sqlInventory(packageRoot) {
  const dir = checkedPath(path.join(packageRoot, "app", "migrations", "sqlite"), "directory");
  const entries = fs.readdirSync(dir).filter((n) => n.endsWith(".sql") && !n.endsWith(".down.sql")).sort();
  if (!entries.length) fail("Package has no SQLite migration SQL");
  // Check ALL entries, including excluded files, so linked files cannot hide
  // behind extension filtering.
  for (const name of fs.readdirSync(dir)) checkedPath(path.join(dir, name));
  return entries.map((filename) => ({ filename, sha256: hash(fs.readFileSync(path.join(dir, filename))) }));
}

function openDb(packageRoot, file, fn, standaloneBackup = false) {
  const modulePath = checkedPath(path.join(packageRoot, "app", "node_modules", "better-sqlite3"), "directory");
  // Check native package entry and its ancestors; package is a runner-owned
  // extraction, never a production install.
  const BetterSqlite3 = require(modulePath);
  const safeFile = checkedPath(file);
  // Online backups contain all committed pages in the standalone .db, but
  // inherit WAL-mode header bytes. SQLite cannot deserialize WAL mode into
  // memory without a sidecar, so normalize ONLY those two header bytes in an
  // ephemeral buffer before integrity_check. Disk bytes and inventory stay
  // untouched; never do this for the live workspace DB (its WAL may have data).
  let target = safeFile;
  if (standaloneBackup) {
    target = fs.readFileSync(safeFile);
    if (target.length < 100 || target.toString("ascii", 0, 16) !== "SQLite format 3\0" ||
        !((target[18] === 1 && target[19] === 1) || (target[18] === 2 && target[19] === 2)))
      fail(`Invalid standalone SQLite backup header: ${safeFile}`);
    if (target[18] === 2) { target[18] = 1; target[19] = 1; }
  }
  const db = new BetterSqlite3(target, { readonly: true, fileMustExist: true });
  try {
    db.pragma("query_only = ON");
    const checks = db.pragma("integrity_check");
    if (checks.length !== 1 || checks[0].integrity_check !== "ok") fail(`SQLite integrity_check failed: ${file}`);
    return fn(db);
  } finally { db.close(); }
}

function snapshot({ packageRoot, workspace, runRoot }) {
  const root = runnerRoot(runRoot);
  const pkg = child(root, packageRoot, "directory");
  const ws = child(root, workspace, "directory");
  if (under(pkg, ws) || under(ws, pkg) || pkg === ws) fail("Package and workspace must be separate");
  rejectWorkspaceLinks(ws);
  const identity = fs.readFileSync(checkedPath(path.join(ws, "desktop-workspace-id")), "utf8").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identity))
    fail("Missing or invalid workspace identity");
  const dbFile = child(root, path.join(ws, "vizshift.db"), "file");
  const data = openDb(pkg, dbFile, (db) => ({
    conversions: db.prepare("SELECT * FROM conversion_jobs ORDER BY id").all(),
    settings: db.prepare(`SELECT * FROM app_settings WHERE key IN (${SETTINGS.map(() => "?").join(",")}) ORDER BY key`).all(...SETTINGS),
    ledger: db.prepare("SELECT filename, sha256 FROM __schema_migrations ORDER BY filename").all(),
    schema: db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name, tbl_name, sql").all(),
  }));
  if (!data.conversions.length || !data.conversions.every((row) =>
    typeof row.id === "string" && ["completed", "completed_unverified"].includes(row.status) &&
    typeof row.conversion_report === "string" && row.conversion_report.trim() &&
    (() => { try { return JSON.parse(row.conversion_report) !== null; } catch { return false; } })()))
    fail("Expected nonempty successful conversions, each with a real conversion_report");
  if (data.settings.length !== SETTINGS.length ||
      SETTINGS.some((key) => !data.settings.some((r) => r.key === key)))
    fail("All three API-created settings must be present");
  const storage = child(root, path.join(ws, "storage"), "directory");
  const backups = child(root, path.join(ws, "backups"), "directory");
  const storageFiles = fileInventory(storage);
  const backupFiles = fileInventory(backups);
  if (!Object.keys(storageFiles).length || !Object.keys(backupFiles).length)
    fail("Storage and backup inventories must be nonempty");
  const backupDbs = Object.keys(backupFiles).filter((name) => name.endsWith(".db"));
  if (!backupDbs.length) fail("No inspectable SQLite database backup found");
  for (const relative of backupDbs) openDb(pkg, path.join(backups, ...relative.split("/")), () => {}, true);
  if (!same(backupFiles, fileInventory(backups)))
    fail("Backup files changed during read-only integrity checks");
  return {
    kind: "synthetic-windows-upgrade-snapshot", schemaVersion: 1,
    runRoot: root, packageRoot: pkg, workspace: ws, workspaceId: identity,
    ...data, storageFiles, backupFiles, packageMigrations: sqlInventory(pkg),
  };
}

function migrations(before, candidate) {
  const previous = before.ledger;
  const baseline = before.packageMigrations;
  const nameMap = new Map(candidate.map((m) => [m.filename, m.sha256]));
  const priorMap = new Map(previous.map((m) => [m.filename, m.sha256]));
  if (!previous.length || !baseline.length || new Set(previous.map((m) => m.filename)).size !== previous.length ||
      new Set(candidate.map((m) => m.filename)).size !== candidate.length)
    fail("Invalid or empty migration ledger/inventory");
  for (const row of previous) {
    if (!baseline.some((m) => m.filename === row.filename && m.sha256 === row.sha256))
      fail(`Baseline migration orphan/hash mismatch: ${row.filename}`);
  }
  if (!same(previous, baseline)) fail("Baseline package has unapplied or mismatched migrations");
  for (const row of baseline) {
    if (nameMap.get(row.filename) !== row.sha256) fail(`Historical migration removed or modified: ${row.filename}`);
  }
  const last = baseline.at(-1).filename;
  const pending = candidate.filter((m) => !priorMap.has(m.filename));
  if (pending.some((m) => m.filename <= last)) fail("Backdated candidate migration refused");
  // A baseline package cannot have unapplied SQL at the moment of upgrade.
  return pending;
}

function validateSnapshot(s, root) {
  if (s?.kind !== "synthetic-windows-upgrade-snapshot" || s.schemaVersion !== 1 ||
      s.runRoot !== root || !under(root, s.packageRoot) || !under(root, s.workspace))
    fail("Snapshot does not belong to this synthetic run");
}

function plan({ before, candidate, runRoot }) {
  const root = runnerRoot(runRoot);
  validateSnapshot(before, root);
  const pkg = child(root, candidate, "directory");
  return { pendingMigrations: migrations(before, sqlInventory(pkg)) };
}

function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function digest(value) { return hash(JSON.stringify(value)); }
function preservedColumns(before, after) {
  return Object.entries(before).every(([column, value]) =>
    Object.hasOwn(after, column) && same(value, after[column]));
}
function preservedFiles(before, after) {
  return Object.entries(before).every(([name, digest]) =>
    Object.hasOwn(after, name) && after[name] === digest);
}
function assertPreserved(before, after) {
  if (before.workspace !== after.workspace || before.workspaceId !== after.workspaceId)
    fail("Workspace identity changed");
  const a = before.conversions, b = after.conversions;
  if (a.length !== b.length || !same(a.map((r) => r.id), b.map((r) => r.id)))
    fail("Conversion IDs changed");
  for (let i = 0; i < a.length; i++)
    if (!preservedColumns(a[i], b[i]))
      fail(`Conversion row/report changed: ${a[i].id}`);
  if (before.settings.length !== after.settings.length ||
      before.settings.some((row, i) => row.key !== after.settings[i]?.key ||
        !preservedColumns(row, after.settings[i])))
    fail("Settings changed");
  if (!preservedFiles(before.storageFiles, after.storageFiles)) fail("Storage files changed");
  if (!preservedFiles(before.backupFiles, after.backupFiles)) fail("Backup files changed");
}

function compare({ before, after, candidate, runRoot }) {
  const root = runnerRoot(runRoot);
  validateSnapshot(before, root);
  validateSnapshot(after, root);
  const pkg = child(root, candidate, "directory");
  if (after.packageRoot !== pkg || !same(after.packageMigrations, sqlInventory(pkg)))
    fail("After snapshot was not made against this candidate package");
  assertPreserved(before, after);
  const pending = migrations(before, after.packageMigrations);
  if (!same(after.ledger, after.packageMigrations)) fail("After ledger does not exactly match candidate SQL inventory");
  if (!pending.length && (!same(before.schema, after.schema) || !same(before.ledger, after.ledger)))
    fail("Schema or ledger changed without pending migrations");
  return {
    preservation: {
      conversionCount: before.conversions.length,
      reportCount: before.conversions.length,
      settingCount: before.settings.length,
      storageFileCount: Object.keys(before.storageFiles).length,
      backupFileCount: Object.keys(before.backupFiles).length,
      workspaceIdentity: true, conversionIds: true, conversionReports: true,
      settings: true, storageFiles: true, backupFiles: true,
    },
    schema: {
      status: pending.length ? "passed" : "not_tested_no_pending_changes",
      historicalSchemaMigrationTested: pending.length > 0,
      pendingMigrations: pending, appliedMigrations: pending,
      beforeLedgerSha256: digest(before.ledger), afterLedgerSha256: digest(after.ledger),
      beforeSchemaSha256: digest(before.schema), afterSchemaSha256: digest(after.schema),
    },
  };
}

function cli(args) {
  const [action, ...options] = args;
  if (!["snapshot", "plan", "compare", "capture-backup", "restore-backup", "compare-restored"].includes(action))
    fail("Expected snapshot, plan, compare, capture-backup, restore-backup or compare-restored");
  const permitted = {
    snapshot: ["package", "workspace", "run-root", "output"],
    plan: ["before", "candidate", "run-root", "output"],
    compare: ["before", "after", "candidate", "run-root", "output"],
    "capture-backup": ["before", "backup", "run-root", "output"],
    "restore-backup": ["fixture", "candidate", "kind", "run-root", "output"],
    "compare-restored": ["fixture", "restored", "candidate", "run-root", "output"],
  }[action];
  const opts = {};
  for (let i = 0; i < options.length; i += 2) {
    const key = options[i]?.replace(/^--/, "");
    if (!options[i]?.startsWith("--") || !permitted.includes(key) || opts[key] || !options[i + 1])
      fail("Invalid CLI arguments");
    opts[key] = options[i + 1];
  }
  if (Object.keys(opts).length !== permitted.length) fail("Missing CLI arguments");
  const root = runnerRoot(opts["run-root"]);
  const output = child(root, opts.output, "file", true);
  if (action === "snapshot" && under(path.resolve(opts.workspace), output))
    fail("Output must not be within workspace");
  if (["capture-backup", "restore-backup", "compare-restored"].includes(action)) {
    const restore = require("./upgrade-restore.cjs");
    restore.checkOutput(root, output, opts, action);
  }
  if (fs.existsSync(output)) fail("Output already exists (refusing overwrite)");
  const read = (key) => JSON.parse(fs.readFileSync(child(root, opts[key], "file"), "utf8"));
  const result = action === "capture-backup"
    ? require("./upgrade-restore.cjs").captureBackup({ before: read("before"), backup: opts.backup, runRoot: root })
    : action === "restore-backup"
      ? require("./upgrade-restore.cjs").restoreBackup({ fixture: read("fixture"), candidate: opts.candidate, kind: opts.kind, runRoot: root })
      : action === "compare-restored"
        ? require("./upgrade-restore.cjs").compareRestored({ fixture: read("fixture"), restored: read("restored"), candidate: opts.candidate, runRoot: root })
        : action === "snapshot"
    ? snapshot({ packageRoot: opts.package, workspace: opts.workspace, runRoot: root })
    : action === "plan"
      ? plan({ before: read("before"), candidate: opts.candidate, runRoot: root })
      : compare({ before: read("before"), after: read("after"), candidate: opts.candidate, runRoot: root });
  fs.writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { flag: "wx", mode: 0o600 });
}

module.exports = { snapshot, plan, compare, sqlInventory, runnerRoot, cli,
  checkedPath, child, under, fileInventory, openDb, migrations, SETTINGS, hash, same, digest,
  preservedColumns, validateSnapshot };
if (require.main === module) {
  try { cli(process.argv.slice(2)); }
  catch (error) { console.error(`upgrade-state: ${error.message}`); process.exitCode = 1; }
}
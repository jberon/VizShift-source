"use strict";

// Disposable synthetic fixtures only; these tests do not attest Windows.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const Database = require("better-sqlite3");
const esbuild = require("esbuild");
const { snapshot, compare, plan, cli, fileInventory } = require("./upgrade-state.cjs");
const { captureBackup, restoreBackup, compareRestored } = require("./upgrade-restore.cjs");

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "synthetic-upgrade-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "synthetic-upgrade-run.json"),
    JSON.stringify({ kind: "synthetic-windows-upgrade", schemaVersion: 1 }));
  const workspace = path.join(root, "workspace");
  const old = path.join(root, "old");
  const next = path.join(root, "next");
  const sql = "CREATE TABLE migration_example (id TEXT);";
  for (const pkg of [old, next]) {
    const native = path.join(pkg, "app/node_modules/better-sqlite3");
    fs.mkdirSync(path.join(native, "build/Release"), { recursive: true });
    fs.cpSync(path.join(__dirname, "../../node_modules/better-sqlite3/lib"), path.join(native, "lib"), { recursive: true });
    fs.copyFileSync(path.join(__dirname, "../../node_modules/better-sqlite3/package.json"), path.join(native, "package.json"));
    fs.copyFileSync(path.join(__dirname, "../../node_modules/better-sqlite3/build/Release/better_sqlite3.node"),
      path.join(native, "build/Release/better_sqlite3.node"));
    for (const dependency of ["bindings", "file-uri-to-path"])
      fs.cpSync(path.join(__dirname, "../../node_modules", dependency),
        path.join(pkg, "app/node_modules", dependency), { recursive: true });
    for (const dependency of ["zod", "kysely"])
      fs.cpSync(path.join(__dirname, "../../node_modules", dependency),
        path.join(pkg, "app/node_modules", dependency), { recursive: true });
    const dir = path.join(pkg, "app/migrations/sqlite");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "0001_initial.sql"), sql);
  }
  esbuild.buildSync({
    entryPoints: [path.join(__dirname, "backup-runtime.ts")], bundle: true,
    platform: "node", format: "cjs", external: ["better-sqlite3"],
    outfile: path.join(next, "app/dist/scripts/windows-backup-runtime.cjs"),
  });
  fs.mkdirSync(path.join(workspace, "storage"), { recursive: true });
  fs.mkdirSync(path.join(workspace, "backups", "backup-a"), { recursive: true });
  fs.writeFileSync(path.join(workspace, "desktop-workspace-id"), "11111111-1111-4111-8111-111111111111");
  fs.writeFileSync(path.join(workspace, "storage", "object.txt"), "real synthetic object");
  fs.writeFileSync(path.join(workspace, "session-secret"), crypto.randomBytes(32), { mode: 0o600 });
  const dbFile = path.join(workspace, "vizshift.db");
  const db = new Database(dbFile);
  db.exec(`CREATE TABLE conversion_jobs (id TEXT PRIMARY KEY, status TEXT, conversion_report TEXT, extra TEXT);
    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT, updated_by TEXT);
    CREATE TABLE __schema_migrations (filename TEXT PRIMARY KEY, sha256 TEXT);
    CREATE TABLE __install_state (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE migration_example (id TEXT);`);
  db.prepare("INSERT INTO __install_state VALUES (?,?)")
    .run("database_identity_v1", `sqlite:${crypto.randomUUID()}`);
  db.prepare("INSERT INTO conversion_jobs VALUES (?,?,?,?)")
    .run("job-1", "completed", '{"actual":"report"}', "baseline field");
  for (const key of ["localBackups.retention", "localBackups.schedule", "measureNaming.config"])
    db.prepare("INSERT INTO app_settings VALUES (?,?,?,?)").run(key, `secret-${key}`, "2025-01-01", "synthetic-admin");
  db.prepare("INSERT INTO __schema_migrations VALUES (?,?)").run("0001_initial.sql", sha(sql));
  db.close();
  fs.copyFileSync(dbFile, path.join(workspace, "backups", "backup-a", "vizshift.db"));
  fs.copyFileSync(path.join(workspace, "session-secret"), path.join(workspace, "backups", "backup-a", "session-secret"));
  const take = (pkg) => snapshot({ packageRoot: pkg, workspace, runRoot: root });
  return { root, workspace, old, next, dbFile, take };
}

test("no pending: preserves real disposable DB, reports, settings, storage and backup", (t) => {
  const f = setup(t);
  const before = f.take(f.old);
  assert.deepEqual(plan({ before, candidate: f.next, runRoot: f.root }), { pendingMigrations: [] });
  const result = compare({ before, after: f.take(f.next), candidate: f.next, runRoot: f.root });
  assert.equal(result.schema.status, "not_tested_no_pending_changes");
  assert.equal(result.schema.historicalSchemaMigrationTested, false);
  assert.equal(result.preservation.reportCount, 1);
  assert.equal(result.preservation.settingCount, 3);
  assert.equal(result.preservation.backupFileCount, 2);
  assert.deepEqual(result.schema.pendingMigrations, []);
  const out = path.join(f.root, "safe.json");
  const a = path.join(f.root, "private-before.json");
  const b = path.join(f.root, "private-after.json");
  fs.writeFileSync(a, JSON.stringify(before));
  fs.writeFileSync(b, JSON.stringify(f.take(f.next)));
  cli(["compare", "--before", a, "--after", b, "--candidate", f.next, "--run-root", f.root, "--output", out]);
  assert.equal(fs.readFileSync(out, "utf8").includes("secret-"), false);
});

test("real pending SQL recorded after applying to disposable DB", (t) => {
  const f = setup(t);
  const before = f.take(f.old);
  const sql = "CREATE TABLE new_feature (id INTEGER);";
  fs.writeFileSync(path.join(f.next, "app/migrations/sqlite/0002_feature.sql"), sql);
  assert.deepEqual(plan({ before, candidate: f.next, runRoot: f.root }).pendingMigrations,
    [{ filename: "0002_feature.sql", sha256: sha(sql) }]);
  const db = new Database(f.dbFile);
  db.exec(sql);
  db.prepare("INSERT INTO __schema_migrations VALUES (?,?)").run("0002_feature.sql", sha(sql));
  db.close();
  const result = compare({ before, after: f.take(f.next), candidate: f.next, runRoot: f.root });
  assert.equal(result.schema.status, "passed");
  assert.equal(result.schema.historicalSchemaMigrationTested, true);
  assert.notEqual(result.schema.beforeSchemaSha256, result.schema.afterSchemaSha256);
  assert.deepEqual(result.schema.appliedMigrations, result.schema.pendingMigrations);
});

test("actual online backup code: WAL-mode DB snapshot does not alter backup inventory", (t) => {
  const f = setup(t);
  fs.rmSync(path.join(f.workspace, "backups", "backup-a"), { recursive: true });
  const script = `
    import { createSqliteBackup } from "./scripts/sqlite-backup.ts";
    import Database from "better-sqlite3";
    const db = new Database(process.argv[1]);
    try {
      db.pragma("journal_mode = WAL");
      db.prepare("INSERT INTO migration_example VALUES (?)").run("committed-in-wal");
      await createSqliteBackup({ raw: db, destRoot: process.argv[2], log: () => {} });
    } finally { db.close(); }
  `;
  const run = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e",
    script, f.dbFile, path.join(f.workspace, "backups")], {
    cwd: path.join(__dirname, "../.."), encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const backups = path.join(f.workspace, "backups");
  const filesBefore = fs.readdirSync(backups, { recursive: true }).sort();
  const before = f.take(f.old);
  assert.deepEqual(before.ledger, before.packageMigrations);
  assert.equal(before.ledger[0].sha256,
    sha(fs.readFileSync(path.join(f.old, "app/migrations/sqlite/0001_initial.sql"))));
  assert.deepEqual(fs.readdirSync(backups, { recursive: true }).sort(), filesBefore);
  assert.ok(Object.keys(before.backupFiles).some((name) => name.endsWith("/vizshift.db")));
  assert.ok(Object.keys(before.backupFiles).some((name) => name.endsWith("/BACKUP_MANIFEST.txt")));
  const after = f.take(f.next);
  assert.deepEqual(before.backupFiles, after.backupFiles);
  assert.equal(compare({ before, after, candidate: f.next, runRoot: f.root }).schema.status,
    "not_tested_no_pending_changes");
});

test("rejects altered historical hashes, orphan, backdated and missing ledger rows", (t) => {
  const f = setup(t);
  const before = f.take(f.old);
  fs.writeFileSync(path.join(f.next, "app/migrations/sqlite/0001_initial.sql"), "SELECT 1;");
  assert.throws(() => plan({ before, candidate: f.next, runRoot: f.root }), /modified/);
  fs.writeFileSync(path.join(f.next, "app/migrations/sqlite/0001_initial.sql"), "CREATE TABLE migration_example (id TEXT);");
  fs.writeFileSync(path.join(f.next, "app/migrations/sqlite/0000_backdated.sql"), "SELECT 1;");
  assert.throws(() => plan({ before, candidate: f.next, runRoot: f.root }), /Backdated/);
  fs.rmSync(path.join(f.next, "app/migrations/sqlite/0000_backdated.sql"));
  const after = f.take(f.next);
  after.ledger = [];
  assert.throws(() => compare({ before, after, candidate: f.next, runRoot: f.root }), /ledger/);
  const orphan = structuredClone(before);
  orphan.ledger.push({ filename: "9999_orphan.sql", sha256: sha("x") });
  assert.throws(() => plan({ before: orphan, candidate: f.next, runRoot: f.root }), /orphan/);
});

test("rejects dropped rows, mutated reports, lost settings and changed inventories", (t) => {
  const f = setup(t);
  const before = f.take(f.old);
  for (const [change, reason] of [
    [(s) => { s.conversions = []; }, /Conversion IDs/],
    [(s) => { s.conversions[0].conversion_report = '{"tampered":true}'; }, /row\/report/],
    [(s) => { s.settings.pop(); }, /Settings/],
    [(s) => { s.storageFiles["object.txt"] = sha("changed"); }, /Storage/],
    [(s) => { s.backupFiles = {}; }, /Backup/],
    [(s) => { s.workspaceId = "other"; }, /Workspace identity/],
  ]) {
    const after = f.take(f.next);
    change(after);
    assert.throws(() => compare({ before, after, candidate: f.next, runRoot: f.root }), reason);
  }
});

test("allows candidate-added columns/files but preserves all baseline values and hashes", (t) => {
  const f = setup(t);
  const before = f.take(f.old);
  const after = f.take(f.next);
  after.conversions[0].candidate_extra = "new";
  after.settings[0].candidate_extra = "new";
  after.storageFiles["candidate-only.txt"] = sha("new");
  after.backupFiles["candidate-only.db"] = sha("new");
  const safe = compare({ before, after, candidate: f.next, runRoot: f.root });
  assert.equal(safe.preservation.storageFileCount, 1);
  assert.equal(safe.preservation.backupFileCount, 2);
  assert.equal(safe.schema.status, "not_tested_no_pending_changes");
});

test("failed conversion cannot be snapshotted as a successful upgrade", (t) => {
  const f = setup(t);
  const db = new Database(f.dbFile);
  db.prepare("UPDATE conversion_jobs SET status = 'failed'").run();
  db.close();
  assert.throws(() => f.take(f.old), /successful conversions/);
});

test("refuses outside paths, unmarked runs, linked workspace content and output", (t) => {
  const f = setup(t);
  const before = f.take(f.old);
  assert.throws(() => snapshot({ packageRoot: f.old, workspace: os.tmpdir(), runRoot: f.root }), /outside/);
  assert.throws(() => plan({ before, candidate: os.tmpdir(), runRoot: f.root }), /outside/);
  const a = path.join(f.root, "before.json");
  fs.writeFileSync(a, JSON.stringify(before));
  assert.throws(() => cli(["plan", "--before", a, "--candidate", f.next, "--run-root", f.root,
    "--output", path.join(os.tmpdir(), "unsafe.json")]), /outside/);
  const link = path.join(f.root, "linked-output.json");
  try { fs.symlinkSync(a, link); } catch (e) {
    if (e.code === "EPERM") return; // Windows account cannot create symlinks.
    throw e;
  }
  assert.throws(() => cli(["plan", "--before", a, "--candidate", f.next, "--run-root", f.root,
    "--output", link]), /Symlink/);
  fs.symlinkSync(f.workspace, path.join(f.root, "linked-workspace"), process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => snapshot({ packageRoot: f.old, workspace: path.join(f.root, "linked-workspace"),
    runRoot: f.root }), /Symlink/);
  fs.rmSync(path.join(f.root, "synthetic-upgrade-run.json"));
  assert.throws(() => f.take(f.old), /ENOENT/);
});

function captured(t) {
  const f = setup(t);
  const before = f.take(f.old);
  const fixture = captureBackup({
    before, backup: path.join(f.workspace, "backups", "backup-a"), runRoot: f.root,
  });
  return { ...f, before, fixture };
}

test("supported plain and authenticated encrypted restore into independent workspaces (not Windows attestation)", (t) => {
  const f = captured(t);
  const original = fileInventory(f.workspace);
  for (const kind of ["plain", "encrypted"]) {
    const receipt = restoreBackup({ fixture: f.fixture, candidate: f.next, kind, runRoot: f.root });
    assert.notEqual(receipt.workspace, f.workspace);
    assert.equal(receipt.restored.safetyCopy, null);
    const result = compareRestored({ fixture: f.fixture, restored: receipt, candidate: f.next, runRoot: f.root });
    assert.equal(result.sourceKind, kind === "plain" ? "baseline-created-backup" : "candidate-encrypted-baseline-backup");
    assert.equal(result.schema.status, "not_tested_no_pending_changes");
    assert.equal(result.reportCount, 1);
    assert.equal(result.settingCount, 3);
    assert.equal(result.encryptionAuthenticated, kind === "encrypted");
    assert.equal(result.wrongKeyRejected, kind === "encrypted");
    assert.deepEqual(Object.keys(result), ["sourceKind", "sourceBackupSha256", "encryptedArtifactSha256",
      "encryptionAuthenticated", "wrongKeyRejected", "integrityCheck", "isolatedWorkspace",
      "sourceBackupUnchanged", "upgradeWorkspaceUnchanged", "sessionSecret", "conversionCount",
      "reportCount", "settingCount", "storageFileCount", "conversionIds", "conversionReports",
      "settings", "storageFiles", "schema"]);
  }
  assert.deepEqual(fileInventory(f.workspace), original);
  assert.deepEqual(fileInventory(f.fixture.frozen), f.fixture.frozenFiles);
  assert.deepEqual(fileInventory(f.fixture.backup), f.fixture.sourceFiles);
});

test("restore after a legitimate main workspace upgrade keeps its post-upgrade bytes untouched (not Windows attestation)", (t) => {
  const f = captured(t);
  const db = new Database(f.dbFile);
  db.prepare("INSERT INTO migration_example VALUES (?)").run("candidate-upgrade-only");
  db.close();
  fs.writeFileSync(path.join(f.workspace, "launcher-upgrade-metadata.json"), '{"candidate":"new"}');
  const upgradedFiles = fileInventory(f.workspace);
  assert.notDeepEqual(upgradedFiles, f.fixture.originalFiles);
  for (const kind of ["plain", "encrypted"]) {
    const receipt = restoreBackup({ fixture: f.fixture, candidate: f.next, kind, runRoot: f.root });
    assert.deepEqual(receipt.originalFiles, upgradedFiles);
    const restoredDb = new Database(path.join(receipt.workspace, "vizshift.db"), { readonly: true });
    try {
      assert.deepEqual(restoredDb.prepare("SELECT * FROM migration_example").all(), []);
    } finally { restoredDb.close(); }
    assert.equal(compareRestored({ fixture: f.fixture, restored: receipt, candidate: f.next, runRoot: f.root }).sourceBackupUnchanged, true);
    assert.deepEqual(fileInventory(f.workspace), upgradedFiles);
    if (kind === "encrypted") {
      fs.writeFileSync(path.join(f.workspace, "launcher-upgrade-metadata.json"), '{"candidate":"changed-after-restore"}');
      assert.throws(() => compareRestored({ fixture: f.fixture, restored: receipt, candidate: f.next, runRoot: f.root }),
        /Original upgrade workspace changed since restore/);
    }
  }
});

test("backup restore detects missing/corrupt backup and tampered baseline source", (t) => {
  const f = captured(t);
  const db = path.join(f.fixture.frozen, "backup", "vizshift.db");
  const original = fs.readFileSync(db);
  fs.rmSync(db);
  assert.throws(() => restoreBackup({ fixture: f.fixture, candidate: f.next, kind: "plain", runRoot: f.root }));
  fs.writeFileSync(db, Buffer.alloc(original.length));
  assert.throws(() => restoreBackup({ fixture: f.fixture, candidate: f.next, kind: "plain", runRoot: f.root }), /Frozen/);
  fs.writeFileSync(db, original);
  fs.appendFileSync(path.join(f.workspace, "backups", "backup-a", "vizshift.db"), "tampered");
  assert.throws(() => restoreBackup({ fixture: f.fixture, candidate: f.next, kind: "plain", runRoot: f.root }), /Source backup/);
});

test("offline restored comparison refuses mutated rows, settings, object and session secret", (t) => {
  const f = captured(t);
  for (const [mutate, reason] of [
    [(ws) => { const db = new Database(path.join(ws, "vizshift.db")); db.exec("DELETE FROM conversion_jobs"); db.close(); }, /Conversion IDs/],
    [(ws) => { const db = new Database(path.join(ws, "vizshift.db")); db.exec("UPDATE conversion_jobs SET conversion_report = '{\"other\":true}'"); db.close(); }, /row\/report/],
    [(ws) => { const db = new Database(path.join(ws, "vizshift.db")); db.exec("DELETE FROM app_settings"); db.close(); }, /Settings/],
    [(ws) => fs.writeFileSync(path.join(ws, "storage", "object.txt"), "changed"), /storage/i],
    [(ws) => fs.writeFileSync(path.join(ws, "session-secret"), "changed"), /session secret/i],
  ]) {
    const receipt = restoreBackup({ fixture: f.fixture, candidate: f.next, kind: "plain", runRoot: f.root });
    mutate(receipt.workspace);
    assert.throws(() => compareRestored({ fixture: f.fixture, restored: receipt, candidate: f.next, runRoot: f.root }), reason);
  }
});

test("restored migration ledger is measured, never invented, including no-pending case", (t) => {
  const f = captured(t);
  const pending = "CREATE TABLE newly_migrated (id TEXT);";
  fs.writeFileSync(path.join(f.next, "app/migrations/sqlite/0002_new.sql"), pending);
  const receipt = restoreBackup({ fixture: f.fixture, candidate: f.next, kind: "plain", runRoot: f.root });
  assert.throws(() => compareRestored({ fixture: f.fixture, restored: receipt, candidate: f.next, runRoot: f.root }), /ledger/);
  const db = new Database(path.join(receipt.workspace, "vizshift.db"));
  db.exec(pending);
  db.prepare("INSERT INTO __schema_migrations VALUES (?,?)").run("0002_new.sql", sha(pending));
  db.close();
  const result = compareRestored({ fixture: f.fixture, restored: receipt, candidate: f.next, runRoot: f.root });
  assert.equal(result.schema.status, "passed");
  assert.deepEqual(result.schema.appliedMigrations, [{ filename: "0002_new.sql", sha256: sha(pending) }]);
});

test("restore CLI rejects unsafe output and source path aliases; receipt cannot point to source", (t) => {
  const f = captured(t);
  const fixtureFile = path.join(f.root, "fixture.json");
  fs.writeFileSync(fixtureFile, JSON.stringify(f.fixture), { mode: 0o600 });
  const invoke = (output) => cli(["restore-backup", "--fixture", fixtureFile, "--candidate", f.next,
    "--kind", "plain", "--run-root", f.root, "--output", output]);
  assert.throws(() => invoke(path.join(f.workspace, "output.json")), /overlaps/);
  assert.throws(() => invoke(path.join(os.tmpdir(), "outside.json")), /outside/);
  assert.throws(() => invoke(path.join(f.next, "output.json")), /overlaps/);
  const receiptPath = path.join(f.root, "receipt.json");
  invoke(receiptPath);
  assert.throws(() => invoke(receiptPath), /already exists/);
  assert.throws(() => cli(["restore-backup", "--fixture", fixtureFile, "--candidate", f.next,
    "--kind", "plain", "--run-root", f.root, "--output", path.join(f.root, "override.json"),
    "--workspace", f.workspace]), /Invalid CLI/);
  const receipt = JSON.parse(fs.readFileSync(receiptPath, "utf8"));
  receipt.workspace = f.workspace;
  assert.throws(() => compareRestored({ fixture: f.fixture, restored: receipt, candidate: f.next, runRoot: f.root }), /isolated/);
  const link = path.join(f.root, "linked-fixture.json");
  try { fs.symlinkSync(fixtureFile, link); } catch (error) {
    if (error.code === "EPERM") return;
    throw error;
  }
  assert.throws(() => cli(["restore-backup", "--fixture", link, "--candidate", f.next,
    "--kind", "plain", "--run-root", f.root, "--output", path.join(f.root, "other.json")]), /Symlink/);
  assert.throws(() => restoreBackup({ fixture: f.fixture, candidate: os.tmpdir(), kind: "plain", runRoot: f.root }), /outside/);
  const candidateAlias = path.join(f.root, "candidate-alias");
  try {
    fs.symlinkSync(f.next, candidateAlias, process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => restoreBackup({ fixture: f.fixture, candidate: candidateAlias, kind: "plain", runRoot: f.root }), /Symlink/);
  } catch (error) {
    if (error.code !== "EPERM") throw error;
  }
  const hardlink = path.join(f.fixture.backup, "linked-object");
  try { fs.linkSync(path.join(f.fixture.backup, "vizshift.db"), hardlink); } catch (error) {
    if (!["EPERM", "EACCES"].includes(error.code)) throw error;
  }
  if (fs.existsSync(hardlink))
    assert.throws(() => restoreBackup({ fixture: f.fixture, candidate: f.next, kind: "plain", runRoot: f.root }), /Hard-linked/);
  fs.rmSync(path.join(f.root, "synthetic-upgrade-run.json"));
  assert.throws(() => restoreBackup({ fixture: f.fixture, candidate: f.next, kind: "plain", runRoot: f.root }), /ENOENT/);
});
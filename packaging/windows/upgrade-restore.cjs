"use strict";

// Private runner-only backup fixture. This is not a Windows launch attestation.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const state = require("./upgrade-state.cjs");
const { child, under, checkedPath, fileInventory, openDb, sqlInventory, migrations,
  SETTINGS, hash, same, digest, preservedColumns, validateSnapshot, runnerRoot } = state;
const fail = (message) => { throw new Error(message); };

function safeInventory(dir) {
  const root = checkedPath(dir, "directory");
  function walk(current) {
    for (const name of fs.readdirSync(current)) {
      const entry = path.join(current, name);
      const st = fs.lstatSync(entry);
      if (st.isSymbolicLink() || (!st.isDirectory() && !st.isFile()))
        fail(`Symlink/junction/special file refused: ${entry}`);
      if (st.isFile() && st.nlink !== 1) fail(`Hard-linked file refused: ${entry}`);
      if (st.isDirectory()) walk(entry);
    }
  }
  walk(root);
  return fileInventory(root);
}

function dataFromBackup(pkg, dbFile) {
  return openDb(pkg, dbFile, (db) => ({
    conversions: db.prepare("SELECT * FROM conversion_jobs ORDER BY id").all(),
    settings: db.prepare(`SELECT * FROM app_settings WHERE key IN (${SETTINGS.map(() => "?").join(",")}) ORDER BY key`).all(...SETTINGS),
    ledger: db.prepare("SELECT filename, sha256 FROM __schema_migrations ORDER BY filename").all(),
    schema: db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name, tbl_name, sql").all(),
  }), true);
}

function requireSameRows(expected, actual) {
  if (!same(expected.conversions.map((r) => r.id), actual.conversions.map((r) => r.id)))
    fail("Conversion IDs changed");
  if (expected.conversions.some((row, i) => !preservedColumns(row, actual.conversions[i])))
    fail("Conversion row/report changed");
  if (expected.settings.length !== actual.settings.length ||
      expected.settings.some((row, i) => !preservedColumns(row, actual.settings[i])))
    fail("Settings changed");
}

function source(fixture, root) {
  if (fixture?.kind !== "synthetic-backup-restore-fixture" || fixture.schemaVersion !== 1 ||
      fixture.runRoot !== root) fail("Fixture does not belong to this synthetic run");
  validateSnapshot(fixture.before, root);
  const ws = child(root, fixture.before.workspace, "directory");
  const backup = child(root, fixture.backup, "directory");
  const frozen = child(root, fixture.frozen, "directory");
  if (!under(path.join(ws, "backups"), backup) || !under(root, frozen) ||
      under(ws, frozen) || under(frozen, ws) || under(backup, frozen))
    fail("Fixture source or frozen location is unsafe");
  if (!same(safeInventory(backup), fixture.sourceFiles)) fail("Source backup changed");
  if (!same(safeInventory(frozen), fixture.frozenFiles)) fail("Frozen backup changed");
  if (!same(safeInventory(path.join(frozen, "storage")), fixture.storageFiles))
    fail("Frozen storage changed");
  const db = child(root, path.join(frozen, "backup", "vizshift.db"), "file");
  if (hash(fs.readFileSync(db)) !== fixture.sourceBackupSha256) fail("Frozen backup database changed");
  const secret = child(root, path.join(frozen, "backup", "session-secret"), "file");
  if (hash(fs.readFileSync(secret)) !== fixture.sessionSecretSha256) fail("Frozen session secret changed");
  return { ws, backup, frozen, db };
}

function captureBackup({ before, backup, runRoot }) {
  const root = runnerRoot(runRoot);
  validateSnapshot(before, root);
  const ws = child(root, before.workspace, "directory");
  const pkg = child(root, before.packageRoot, "directory");
  const src = child(root, backup, "directory");
  if (!under(path.join(ws, "backups"), src)) fail("Backup must be in baseline workspace backups");
  const originalFiles = safeInventory(ws);
  const sourceFiles = safeInventory(src);
  const storageFiles = safeInventory(path.join(ws, "storage"));
  if (!same(storageFiles, before.storageFiles)) fail("Baseline storage changed");
  for (const [name, sha] of Object.entries(sourceFiles)) {
    const relative = `${path.relative(path.join(ws, "backups"), src).split(path.sep).join("/")}/${name}`;
    if (before.backupFiles[relative] !== sha) fail("Baseline backup file changed");
  }
  const db = child(root, path.join(src, "vizshift.db"), "file");
  const secret = child(root, path.join(src, "session-secret"), "file");
  const liveSecret = child(root, path.join(ws, "session-secret"), "file");
  const secretSha = hash(fs.readFileSync(secret));
  if (secretSha !== hash(fs.readFileSync(liveSecret))) fail("Baseline session secret differs from backup");
  const data = dataFromBackup(pkg, db);
  requireSameRows(before, data);
  if (!same(data.ledger, before.ledger) || !same(data.schema, before.schema))
    fail("Backup ledger/schema differs from baseline");
  const frozen = fs.mkdtempSync(path.join(root, "frozen-backup-"));
  fs.chmodSync(frozen, 0o700);
  try {
    fs.cpSync(src, path.join(frozen, "backup"), { recursive: true });
    fs.cpSync(path.join(ws, "storage"), path.join(frozen, "storage"), { recursive: true });
    const frozenFiles = safeInventory(frozen);
    if (!same(safeInventory(src), sourceFiles) || !same(safeInventory(ws), originalFiles))
      fail("Baseline source changed during capture");
    return {
      kind: "synthetic-backup-restore-fixture", schemaVersion: 1, runRoot: root,
      before, backup: src, frozen, originalFiles, sourceFiles, frozenFiles, storageFiles,
      sourceBackupSha256: hash(fs.readFileSync(db)), sessionSecretSha256: secretSha,
      expected: data,
    };
  } catch (error) {
    fs.rmSync(frozen, { recursive: true, force: true });
    throw error;
  }
}

// All inputs are private absolute paths. No inherited NODE_OPTIONS, credentials,
// DOTENV_PATH, HOME or workspace cwd; the supported runtime loads env itself.
const CHILD = `
  (async () => {
    const fs = require("node:fs");
    const [runtimePath, mode, scratch, workspace, resultPath] = process.argv.slice(1);
    const api = require(runtimePath);
    const source = require("node:path").join(scratch, "backup");
    const dbPath = require("node:path").join(workspace, "vizshift.db");
    const sessionSecretPath = require("node:path").join(workspace, "session-secret");
    let encryptedArtifactSha256 = null, encryptionAuthenticated = false, wrongKeyRejected = false;
    if (mode === "encrypted") {
      const crypto = require("node:crypto");
      const p = require("node:path");
      const key = p.join(scratch, "key"), wrong = p.join(scratch, "wrong-key");
      fs.writeFileSync(key, crypto.randomBytes(32), { flag: "wx", mode: 0o600 });
      fs.writeFileSync(wrong, crypto.randomBytes(32), { flag: "wx", mode: 0o600 });
      const encryptedPath = p.join(scratch, "encrypted.db"), outputPath = p.join(scratch, "decrypted.db");
      const keyReference = "synthetic-runner-only";
      await api.encryptSqliteBackup({ plaintextPath: p.join(source, "vizshift.db"),
        outputPath: encryptedPath, keyFile: key, keyReference });
      encryptedArtifactSha256 = crypto.createHash("sha256").update(fs.readFileSync(encryptedPath)).digest("hex");
      const wrongKeyFilesBefore = fs.readdirSync(scratch).sort();
      try {
        await api.decryptSqliteBackup({ encryptedPath, outputPath, keyFile: wrong, keyReference });
      } catch (error) {
        if (!/unable to authenticate|authentication failed|auth(?:entication)? tag/i.test(String(error?.message)))
          throw new Error("Wrong-key attempt failed for a reason other than authentication");
        wrongKeyRejected = !fs.existsSync(outputPath) &&
          fs.readdirSync(scratch).sort().join("\\n") === wrongKeyFilesBefore.join("\\n") &&
          !fs.existsSync(dbPath);
      }
      if (!wrongKeyRejected) throw new Error("Wrong key accepted or installed plaintext");
      const decrypted = await api.decryptSqliteBackup({ encryptedPath, outputPath, keyFile: key, keyReference });
      if (decrypted.encryptedArtifact.sha256 !== encryptedArtifactSha256 ||
          decrypted.verifiedEncryption.authenticated !== true) throw new Error("Encryption authentication failed");
      encryptionAuthenticated = true;
      const staged = p.join(scratch, "decrypted-backup");
      fs.mkdirSync(staged, { mode: 0o700 });
      fs.copyFileSync(outputPath, p.join(staged, "vizshift.db"));
      fs.copyFileSync(p.join(source, "session-secret"), p.join(staged, "session-secret"));
      // The supported restore must receive a directory so it restores the secret.
      var restoreSource = staged;
    }
    const restored = api.restoreSqliteBackup({ source: restoreSource || source,
      dbPath, sessionSecretPath, log: () => {} });
    fs.writeFileSync(resultPath, JSON.stringify({ restored, encryptedArtifactSha256,
      encryptionAuthenticated, wrongKeyRejected }), { flag: "wx", mode: 0o600 });
  })().catch(() => process.exit(1));
`;

function restoreBackup({ fixture, candidate, kind, runRoot }) {
  const root = runnerRoot(runRoot);
  if (!["plain", "encrypted"].includes(kind)) fail("Expected plain or encrypted");
  const { frozen, db } = source(fixture, root);
  const pkg = child(root, candidate, "directory");
  if (pkg === fixture.before.packageRoot || under(fixture.before.workspace, pkg) ||
      under(pkg, fixture.before.workspace) || under(frozen, pkg) || under(pkg, frozen))
    fail("Candidate overlaps source workspace/frozen backup");
  migrations(fixture.before, sqlInventory(pkg));
  const runtime = child(root, path.join(pkg, "app", "dist", "scripts", "windows-backup-runtime.cjs"), "file");
  // The main workspace has already been upgraded. Pin its CURRENT inventory
  // before restore, not the historical pre-upgrade bytes in the capture fixture.
  const originalFiles = safeInventory(fixture.before.workspace);
  const scratch = fs.mkdtempSync(path.join(root, "restore-scratch-"));
  const workspace = fs.mkdtempSync(path.join(root, "restored-workspace-"));
  fs.chmodSync(scratch, 0o700);
  fs.chmodSync(workspace, 0o700);
  try {
    fs.cpSync(path.join(frozen, "backup"), path.join(scratch, "backup"), { recursive: true });
    if (hash(fs.readFileSync(path.join(scratch, "backup", "vizshift.db"))) !== fixture.sourceBackupSha256)
      fail("Staged backup hash changed");
    fs.writeFileSync(path.join(workspace, "desktop-workspace-id"), crypto.randomUUID(), { mode: 0o600 });
    const childEnv = {};
    for (const key of ["SystemRoot", "WINDIR", "PATH", "TMP", "TEMP"]) {
      if (process.env[key]) childEnv[key] = process.env[key];
    }
    Object.assign(childEnv, { DOTENV_PATH: path.join(scratch, "nonexistent.env"),
      DB_PROVIDER: "sqlite", SQLITE_DB_PATH: path.join(workspace, "vizshift.db") });
    const childResult = path.join(scratch, "result.json");
    const run = spawnSync(process.execPath,
      ["-e", CHILD, runtime, kind, scratch, workspace, childResult],
      { cwd: scratch, env: childEnv, encoding: "utf8", timeout: 120000, maxBuffer: 1024 * 1024 });
    if (run.error || run.status !== 0)
      fail("Supported backup restore or encryption failed in isolated child");
    const result = JSON.parse(fs.readFileSync(childResult, "utf8"));
    if (!same(result.restored, { restoredDb: true, restoredSessionSecret: true, safetyCopy: null }))
      fail("Restore did not create a new database with session secret and no safety copy");
    const restoredDb = child(root, path.join(workspace, "vizshift.db"), "file");
    if (hash(fs.readFileSync(restoredDb)) !== fixture.sourceBackupSha256) fail("Restored database bytes differ");
    openDb(pkg, restoredDb, () => {}, true);
    if (hash(fs.readFileSync(path.join(workspace, "session-secret"))) !== fixture.sessionSecretSha256)
      fail("Restored session secret differs");
    fs.cpSync(path.join(frozen, "storage"), path.join(workspace, "storage"), { recursive: true });
    if (!same(safeInventory(path.join(workspace, "storage")), fixture.storageFiles))
      fail("Restored storage differs");
    if (!same(safeInventory(fixture.before.workspace), originalFiles))
      fail("Original workspace changed during restore");
    if (fs.readFileSync(path.join(workspace, "desktop-workspace-id"), "utf8").trim() === fixture.before.workspaceId)
      fail("Restored workspace identity was reused");
    return {
      kind: "synthetic-backup-restore-receipt", schemaVersion: 1, runRoot: root,
      workspace, candidate: pkg, restoreKind: kind, ...result,
      sourceBackupSha256: fixture.sourceBackupSha256,
      restoredDbSha256: fixture.sourceBackupSha256,
      originalFiles, sourceFiles: fixture.sourceFiles,
      frozenFiles: fixture.frozenFiles,
    };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function compareRestored({ fixture, restored, candidate, runRoot }) {
  const root = runnerRoot(runRoot);
  const { ws: originalWorkspace } = source(fixture, root);
  const pkg = child(root, candidate, "directory");
  if (restored?.kind !== "synthetic-backup-restore-receipt" || restored.schemaVersion !== 1 ||
      restored.runRoot !== root || restored.candidate !== pkg ||
      !["plain", "encrypted"].includes(restored.restoreKind) ||
      restored.sourceBackupSha256 !== fixture.sourceBackupSha256 ||
      !restored.originalFiles || typeof restored.originalFiles !== "object" ||
      !same(restored.sourceFiles, fixture.sourceFiles) ||
      !same(restored.frozenFiles, fixture.frozenFiles) ||
      !same(restored.restored, { restoredDb: true, restoredSessionSecret: true, safetyCopy: null }))
    fail("Invalid restored receipt");
  if (!same(safeInventory(originalWorkspace), restored.originalFiles))
    fail("Original upgrade workspace changed since restore");
  const ws = child(root, restored.workspace, "directory");
  if (!path.basename(ws).startsWith("restored-workspace-") || path.dirname(ws) !== root ||
      ws === fixture.before.workspace || under(ws, fixture.before.workspace) ||
      under(fixture.before.workspace, ws) || under(pkg, ws) || under(ws, pkg))
    fail("Restored workspace is not isolated");
  safeInventory(ws);
  const identity = fs.readFileSync(child(root, path.join(ws, "desktop-workspace-id"), "file"), "utf8").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identity) ||
      identity === fixture.before.workspaceId) fail("Restored workspace identity is not independent");
  if (hash(fs.readFileSync(child(root, path.join(ws, "session-secret"), "file"))) !== fixture.sessionSecretSha256)
    fail("Restored session secret changed");
  if (!same(safeInventory(path.join(ws, "storage")), fixture.storageFiles))
    fail("Restored storage files changed");
  const actual = openDb(pkg, child(root, path.join(ws, "vizshift.db"), "file"), (db) => ({
    conversions: db.prepare("SELECT * FROM conversion_jobs ORDER BY id").all(),
    settings: db.prepare(`SELECT * FROM app_settings WHERE key IN (${SETTINGS.map(() => "?").join(",")}) ORDER BY key`).all(...SETTINGS),
    ledger: db.prepare("SELECT filename, sha256 FROM __schema_migrations ORDER BY filename").all(),
    schema: db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name, tbl_name, sql").all(),
  }));
  requireSameRows(fixture.expected, actual);
  const candidateMigrations = sqlInventory(pkg);
  const pending = migrations(fixture.before, candidateMigrations);
  if (!same(actual.ledger, candidateMigrations)) fail("Restored migration ledger does not match candidate inventory");
  if (!pending.length && (!same(actual.schema, fixture.expected.schema) ||
      !same(actual.ledger, fixture.expected.ledger)))
    fail("Restored schema/ledger changed without pending migrations");
  if (restored.restoreKind === "encrypted" &&
      (!/^[0-9a-f]{64}$/.test(restored.encryptedArtifactSha256) ||
       !restored.encryptionAuthenticated || !restored.wrongKeyRejected))
    fail("Encrypted backup authentication evidence missing");
  if (restored.restoreKind === "plain" &&
      (restored.encryptedArtifactSha256 !== null || restored.encryptionAuthenticated || restored.wrongKeyRejected))
    fail("Unexpected plain backup encryption evidence");
  return {
    sourceKind: restored.restoreKind === "plain" ? "baseline-created-backup" : "candidate-encrypted-baseline-backup",
    sourceBackupSha256: fixture.sourceBackupSha256,
    encryptedArtifactSha256: restored.encryptedArtifactSha256,
    encryptionAuthenticated: restored.encryptionAuthenticated, wrongKeyRejected: restored.wrongKeyRejected,
    integrityCheck: true, isolatedWorkspace: true, sourceBackupUnchanged: true,
    upgradeWorkspaceUnchanged: true, sessionSecret: true,
    conversionCount: fixture.expected.conversions.length,
    reportCount: fixture.expected.conversions.length, settingCount: fixture.expected.settings.length,
    storageFileCount: Object.keys(fixture.storageFiles).length,
    conversionIds: true, conversionReports: true, settings: true, storageFiles: true,
    schema: {
      status: pending.length ? "passed" : "not_tested_no_pending_changes",
      historicalSchemaMigrationTested: pending.length > 0,
      pendingMigrations: pending, appliedMigrations: pending,
      beforeLedgerSha256: digest(fixture.expected.ledger), afterLedgerSha256: digest(actual.ledger),
      beforeSchemaSha256: digest(fixture.expected.schema), afterSchemaSha256: digest(actual.schema),
    },
  };
}

function checkOutput(root, output, opts, action) {
  const input = action === "capture-backup" ? opts.before : opts.fixture;
  const parsed = JSON.parse(fs.readFileSync(child(root, input, "file"), "utf8"));
  const before = action === "capture-backup" ? parsed : parsed.before;
  validateSnapshot(before, root);
  const forbidden = [before.workspace, before.packageRoot];
  if (opts.candidate) forbidden.push(child(root, opts.candidate, "directory"));
  if (action !== "capture-backup") forbidden.push(parsed.frozen);
  if (action === "compare-restored") {
    const receipt = JSON.parse(fs.readFileSync(child(root, opts.restored, "file"), "utf8"));
    forbidden.push(receipt.workspace);
  }
  if (forbidden.some((dir) => output === dir || under(dir, output) || under(output, dir)))
    fail("Private output overlaps workspace, package or frozen source");
}

module.exports = { captureBackup, restoreBackup, compareRestored, checkOutput };
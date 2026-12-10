const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const Database = require("better-sqlite3");
const {importWorkspace} = require("./import-workspace.cjs");
const objectId = "12345678-1234-1234-1234-123456789abc";
function fixture(t, {wal = false} = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "vizshift carry over "));
  t.after(() => fs.rmSync(base, {recursive: true, force: true}));
  const source = path.join(base, "old extracted app");
  const data = path.join(source, ".data");
  const storage = path.join(source, "data", "storage");
  const dest = path.join(base, "new workspace");
  fs.mkdirSync(data, {recursive: true});
  fs.mkdirSync(path.join(storage, "uploads"), {recursive: true});
  fs.writeFileSync(path.join(storage, "uploads", objectId), "synthetic object payload");
  fs.writeFileSync(path.join(data, "session-secret"), "synthetic-test-secret");
  const dbFile = path.join(data, "vizshift.db");
  const db = new Database(dbFile);
  if (wal) db.pragma("journal_mode=WAL");
  db.exec("CREATE TABLE conversion_jobs(id TEXT PRIMARY KEY, source_file_path TEXT, conversion_report TEXT)");
  db.prepare("INSERT INTO conversion_jobs VALUES(?,?,?)").run("sample", "/objects/uploads/" + objectId, JSON.stringify({synthetic: true}));
  db.close();
  return {base, source, data, storage, dest, dbFile};
}
function digest(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
test("actual readonly SQLite backup imports normal .data plus data/storage, preserving originals and values", async t => {
  const f = fixture(t, {wal: true});
  fs.writeFileSync(path.join(f.data, "desktop-initialization.json"), JSON.stringify({schemaVersion: 1, workspaceId: "old-id", state: "established"}));
  const before = digest(f.dbFile);
  const names = fs.readdirSync(f.data).sort();
  const result = await importWorkspace(f.source, f.dest, {sourceLocked: true});
  assert.equal(result.imported, true);
  assert.equal(digest(f.dbFile), before);
  assert.deepEqual(fs.readdirSync(f.data).sort(), names, "Readonly WAL checks must not create source sidecars");
  assert.equal(fs.existsSync(path.join(f.dest, "desktop-initialization.json")), false, "Imported workspace must mint its own launcher identity");
  assert.equal(fs.readFileSync(path.join(f.dest, "storage/uploads", objectId), "utf8"), "synthetic object payload");
  const db = new Database(path.join(f.dest, "vizshift.db"), {readonly: true});
  assert.equal(db.prepare("SELECT source_file_path FROM conversion_jobs").get().source_file_path, "/objects/uploads/" + objectId);
  assert.equal(db.pragma("integrity_check")[0].integrity_check, "ok");
  db.close();
  const manifest = JSON.parse(fs.readFileSync(path.join(f.dest, "carry-over-manifest.json"), "utf8"));
  for (const item of manifest.files) {
    assert.equal(fs.statSync(path.join(f.dest, item.path)).size, item.sizeBytes);
    assert.equal(digest(path.join(f.dest, item.path)), item.sha256);
  }
});
test("refuses established destination and preserves it", async t => {
  const f = fixture(t);
  fs.mkdirSync(f.dest); fs.writeFileSync(path.join(f.dest, "precious.txt"), "keep");
  await assert.rejects(importWorkspace(f.source, f.dest, {sourceLocked: true}), /not empty/);
  assert.equal(fs.readFileSync(path.join(f.dest, "precious.txt"), "utf8"), "keep");
});
test("requires launcher lock precondition; refuses uncheckpointed WAL", async t => {
  const f = fixture(t);
  await assert.rejects(importWorkspace(f.source, f.dest), /locks were not established/);
  const writer = new Database(f.dbFile);
  writer.pragma("journal_mode=WAL");
  writer.prepare("INSERT INTO conversion_jobs(id) VALUES(?)").run("another");
  try { await assert.rejects(importWorkspace(f.source, f.dest, {sourceLocked: true}), /Uncheckpointed WAL/); }
  finally { writer.close(); }
  assert.equal(fs.existsSync(f.dest), false);
});
test("refuses ambiguous object roots, missing objects and absolute stored references", async t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.data, "storage"));
  await assert.rejects(importWorkspace(f.source, f.dest, {sourceLocked: true}), /Ambiguous object roots/);
  fs.rmdirSync(path.join(f.data, "storage"));
  fs.unlinkSync(path.join(f.storage, "uploads", objectId));
  await assert.rejects(importWorkspace(f.source, f.dest, {sourceLocked: true}), /Missing object/);
  fs.writeFileSync(path.join(f.storage, "uploads", objectId), "restored test object");
  const db = new Database(f.dbFile);
  db.prepare("UPDATE conversion_jobs SET conversion_report=?").run(JSON.stringify({outputFilePath: "C:\\outside\\precious.pbix"}));
  db.close();
  await assert.rejects(importWorkspace(f.source, f.dest, {sourceLocked: true}), /Unsupported absolute/);
  assert.equal(fs.existsSync(f.dest), false);
});
test("refuses source symlinks without traversing them", {skip: process.platform === "win32" ? "Windows symlink privilege is runner-dependent; launcher rejects reparse points" : false}, async t => {
  const f = fixture(t);
  fs.symlinkSync(path.join(f.storage, "uploads"), path.join(f.data, "linked"));
  await assert.rejects(importWorkspace(f.source, f.dest, {sourceLocked: true}), /Symlink/);
  assert.equal(fs.existsSync(f.dest), false);
});
test("refuses a dangling destination symlink without replacing it", {skip: process.platform === "win32"}, async t => {
  const f = fixture(t);
  fs.symlinkSync(path.join(f.base, "missing target"), f.dest);
  await assert.rejects(importWorkspace(f.source, f.dest, {sourceLocked: true}), /Symlink/);
  assert.equal(fs.lstatSync(f.dest).isSymbolicLink(), true);
});
test("concurrent source mutation fails before atomic publish and removes only its staging", async t => {
  const f = fixture(t);
  const pending = importWorkspace(f.source, f.dest, {sourceLocked: true});
  // better-sqlite3's native backup yields before completion. Windows locks stop
  // this write in production; this test exercises the independent recheck.
  fs.writeFileSync(path.join(f.data, "session-secret"), "changed during copy");
  await assert.rejects(pending, /Source changed during import/);
  assert.equal(fs.existsSync(f.dest), false);
  assert.deepEqual(fs.readdirSync(f.base), ["old extracted app"]);
});
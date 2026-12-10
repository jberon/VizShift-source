"use strict";
// Offline carry-over engine. The Windows launcher holds deny-write/delete handles
// to every source file throughout this operation. No server or restore is started.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const Database = require("better-sqlite3");

function fail(message) {
  throw new Error(message + " Originals were not changed. Ask IT to review this offline source; do not delete WAL files or reset the database.");
}
function existsEntry(item) {
  try { fs.lstatSync(item); return true; }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}
function assertPlain(item) {
  const stat = fs.lstatSync(item);
  if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) fail("Symlink/reparse/special files are unsupported: " + item);
  return stat;
}
function tree(folder) {
  const result = [];
  if (!fs.existsSync(folder)) return result;
  for (let ancestor = folder; ; ancestor = path.dirname(ancestor)) {
    assertPlain(ancestor);
    if (ancestor === path.dirname(ancestor)) break;
  }
  function visit(current) {
    const stat = assertPlain(current);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(current).sort()) visit(path.join(current, name));
    } else result.push(current);
  }
  visit(folder);
  return result;
}
function sha(file) {
  const h = crypto.createHash("sha256");
  const handle = fs.openSync(file, "r");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let count;
    while ((count = fs.readSync(handle, buffer, 0, buffer.length, null)) > 0) h.update(buffer.subarray(0, count));
    return h.digest("hex");
  } finally { fs.closeSync(handle); }
}
function snapshot(files) {
  return files.map(file => {
    const s = assertPlain(file);
    return {file, sizeBytes: s.size, sha256: sha(file)};
  });
}
function layout(source) {
  source = path.resolve(source);
  assertPlain(source);
  for (let parent = source; ; parent = path.dirname(parent)) {
    assertPlain(parent);
    if (parent === path.dirname(parent)) break;
  }
  const nested = path.join(source, ".data");
  if (fs.existsSync(path.join(source, ".env"))) fail("Source .env needs actual database/storage configuration review");
  const direct = fs.existsSync(path.join(source, "vizshift.db"));
  if (direct && fs.existsSync(nested)) fail("Ambiguous direct database and .data folder");
  const data = direct ? source : nested;
  if (!fs.existsSync(path.join(data, "vizshift.db"))) fail("Expected .data/vizshift.db (or a selected data folder containing vizshift.db)");
  const roots = [path.join(data, "storage")];
  if (!direct) roots.push(path.join(source, "data", "storage"));
  const storageRoots = roots.filter(p => fs.existsSync(p));
  if (storageRoots.length > 1) fail("Ambiguous object roots (.data/storage and data/storage both exist)");
  const storage = storageRoots[0] || null;
  const files = [...new Set([...tree(data), ...(storage && !storage.startsWith(data + path.sep) ? tree(storage) : [])])].sort();
  for (const file of files) {
    if (path.basename(file).toLowerCase() === ".env") fail("A source .env needs configuration review before import");
    if (/\.(?:sqlite3?|db)$/i.test(path.basename(file)) && path.dirname(file) === data && path.basename(file) !== "vizshift.db") fail("More than one candidate database");
    if (/(?:-wal|-journal)$/.test(file) && fs.statSync(file).size !== 0) fail("Uncheckpointed WAL/journal found. Reopen and cleanly stop the OLD app before importing");
    if (/\.env\.json(?:\.tmp)?$/.test(file)) fail("Encrypted object sidecars need key-provider review before an offline import");
  }
  return {source, data, storage, files, database: path.join(data, "vizshift.db")};
}
function quote(value) { return '"' + value.replaceAll('"', '""') + '"'; }
function inspectReferences(db, storage) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  function inspect(value, context, pathField) {
    if (typeof value !== "string") return;
    if (pathField && value.startsWith("/objects/") && !/^\/objects\/uploads\/[a-f0-9-]{36}$/.test(value)) fail("Unsupported stored object layout in " + context);
    // Validate object references wherever stored (including report/audit JSON).
    const references = value.match(/\/objects\/uploads\/[a-f0-9-]{36}/g) || [];
    for (const object of references) {
      if (!storage || !fs.existsSync(path.join(storage, "uploads", object.split("/").pop()))) fail("Missing object required by " + context + ": " + object);
    }
    if ((/^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value) ||
        (pathField && value.startsWith("/") && !/^\/(?:objects\/uploads\/|temp\/)/.test(value)))) {
      fail("Unsupported absolute filesystem reference in " + context + ". IT must map and verify its object location first");
    }
    // Serialized JSON can carry nested filesystem paths; do not rewrite audit
    // payloads, signed/encrypted settings, or any other immutable records.
    if (/^\s*[\[{]/.test(value)) {
      let parsed;
      try { parsed = JSON.parse(value); } catch { return; }
      const visit = (item, field) => {
        if (typeof item === "string") inspect(item, context, /path|file|directory|folder/i.test(field));
        else if (Array.isArray(item)) item.forEach(child => visit(child, field));
        else if (item && typeof item === "object") Object.entries(item).forEach(([key, child]) => visit(child, key));
      };
      visit(parsed, "");
    }
  }
  for (const {name} of tables) {
    for (const row of db.prepare("SELECT * FROM " + quote(name)).iterate()) {
      for (const [column, value] of Object.entries(row)) inspect(value, name + "." + column, /path|file|directory|folder/i.test(column));
    }
  }
}
function integrity(db) {
  const rows = db.pragma("integrity_check");
  if (rows.length !== 1 || rows[0].integrity_check !== "ok") fail("SQLite integrity_check failed");
  if (db.pragma("foreign_key_check").length) fail("SQLite foreign_key_check failed");
}
function logicalDigest(db) {
  // Native backup should preserve every value, not merely the migration ledger.
  const h = crypto.createHash("sha256");
  for (const row of db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name").iterate()) h.update(JSON.stringify(row));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
  for (const {name} of tables) {
    h.update(name);
    const statement = db.prepare("SELECT * FROM " + quote(name)).raw(true).safeIntegers(true);
    for (const row of statement.iterate()) h.update(JSON.stringify(row, (_, value) => typeof value === "bigint" ? value.toString() + "n" : value));
  }
  return h.digest("hex");
}
async function importWorkspace(source, destination, options = {}) {
  if (options.sourceLocked !== true) fail("Source deny-write locks were not established by the launcher");
  const sourceLayout = layout(source);
  destination = path.resolve(destination);
  if (destination === sourceLayout.source || destination.startsWith(sourceLayout.source + path.sep) ||
      sourceLayout.source.startsWith(destination + path.sep)) fail("Source and destination must not contain each other");
  for (let parent = path.dirname(destination); ; parent = path.dirname(parent)) {
    if (fs.existsSync(parent)) assertPlain(parent);
    if (parent === path.dirname(parent)) break;
  }
  if (existsEntry(destination)) assertPlain(destination);
  if (existsEntry(destination) && tree(destination).length !== 0) fail("Destination workspace is not empty");
  if (existsEntry(destination) && fs.readdirSync(destination).length !== 0) fail("Destination contains directories; refusing collisions");
  const before = snapshot(sourceLayout.files);
  const stage = destination + ".import-" + crypto.randomUUID();
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  fs.mkdirSync(stage);
  let sourceDb;
  let checkDb;
  let published = false;
  try {
    // Even SQLite's readonly WAL-mode open may create -wal/-shm siblings.
    // Work from a byte-verified locked-source snapshot so originals stay untouched.
    const snapshotDir = path.join(stage, ".source-snapshot");
    fs.mkdirSync(snapshotDir);
    const snapshotDb = path.join(snapshotDir, "vizshift.db");
    fs.copyFileSync(sourceLayout.database, snapshotDb, fs.constants.COPYFILE_EXCL);
    if (sha(snapshotDb) !== before.find(item => item.file === sourceLayout.database).sha256) fail("Locked database changed while copying");
    sourceDb = new Database(snapshotDb, {readonly: true, fileMustExist: true});
    integrity(sourceDb);
    if (!sourceDb.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversion_jobs'").get()) fail("Not a recognized VizShift database");
    inspectReferences(sourceDb, sourceLayout.storage);
    const originalLogical = logicalDigest(sourceDb);
    const copied = [];
    const used = new Set(["vizshift.db", "desktop-workspace-id", "desktop-instance-id", "desktop.lock", "carry-over-manifest.json"]);
    for (const item of before) {
      const file = item.file;
      if (file === sourceLayout.database || /(?:-wal|-shm|-journal)$/.test(file)) continue;
      let relative;
      if (sourceLayout.storage && (file.startsWith(sourceLayout.storage + path.sep))) {
        relative = path.join("storage", path.relative(sourceLayout.storage, file));
      } else relative = path.relative(sourceLayout.data, file);
      if (["desktop.lock", "desktop-workspace-id", "desktop-instance-id", "desktop-server.log", "desktop-initialization.json"].includes(relative)) continue;
      const key = relative.toLowerCase();
      if (used.has(key) || relative.startsWith("..") || relative.startsWith(".source-snapshot") || path.isAbsolute(relative)) fail("Destination path collision: " + relative);
      used.add(key);
      const target = path.join(stage, relative);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL);
      if (fs.statSync(target).size !== item.sizeBytes || sha(target) !== item.sha256) fail("Copied file verification failed: " + relative);
      copied.push({path: relative, sizeBytes: item.sizeBytes, sha256: item.sha256});
    }
    await sourceDb.backup(path.join(stage, "vizshift.db"));
    checkDb = new Database(path.join(stage, "vizshift.db"), {readonly: true, fileMustExist: true});
    integrity(checkDb);
    if (logicalDigest(checkDb) !== originalLogical) fail("SQLite backup logical-content verification failed");
    checkDb.close(); checkDb = null;
    sourceDb.close(); sourceDb = null;
    fs.rmSync(snapshotDir, {recursive: true, force: true});
    // The readonly verification may have created empty WAL/SHM for the target.
    for (const suffix of ["-wal", "-shm"]) {
      const extra = path.join(stage, "vizshift.db" + suffix);
      if (fs.existsSync(extra)) fs.unlinkSync(extra);
    }
    // Both file inventory and every source byte must remain unchanged.
    const after = snapshot(layout(source).files);
    if (JSON.stringify(before) !== JSON.stringify(after)) fail("Source changed during import; no workspace published");
    copied.push({path: "vizshift.db", sizeBytes: fs.statSync(path.join(stage, "vizshift.db")).size, sha256: sha(path.join(stage, "vizshift.db"))});
    fs.writeFileSync(path.join(stage, "carry-over-manifest.json"), JSON.stringify({
      schemaVersion: 1, source: sourceLayout.source, importedAt: new Date().toISOString(),
      originalPreserved: true, sqliteLogicalSha256: originalLogical, sourceFiles: before, files: copied,
    }, null, 2), {flag: "wx"});
    if (existsEntry(destination)) {
      assertPlain(destination);
      if (fs.readdirSync(destination).length) fail("Destination became nonempty during import");
      fs.rmdirSync(destination); // Only an empty directory, never recursive.
    }
    fs.renameSync(stage, destination); // Sibling stage: same-volume atomic publish.
    published = true;
    return {imported: true, files: copied.length, bytes: copied.reduce((n, f) => n + f.sizeBytes, 0)};
  } finally {
    if (checkDb) checkDb.close();
    if (sourceDb) sourceDb.close();
    if (!published) fs.rmSync(stage, {recursive: true, force: true});
  }
}
module.exports = {layout, importWorkspace};
async function runFromLauncher(source, destination) {
  const database = layout(source).database;
  // Independently check the GUI's Windows deny-write handle is still present.
  // A readonly ACL is not evidence of a stopped/locked source.
  let writable;
  try { writable = fs.openSync(database, "r+"); }
  catch (error) {
    if (error.code !== "EBUSY") fail("Could not verify the launcher's Windows sharing lock (" + error.code + ")");
  }
  if (writable !== undefined) {
    fs.closeSync(writable);
    fail("The source is not held under the launcher's deny-write lock");
  }
  return importWorkspace(source, destination, {sourceLocked: true});
}
if (require.main === module) {
  if (process.platform !== "win32" || process.argv.length !== 4) {
    console.error("This helper is invoked by the Windows launcher's locked offline carry-over flow.");
    process.exitCode = 1;
  } else runFromLauncher(process.argv[2], process.argv[3])
    .then(result => console.log(JSON.stringify(result)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
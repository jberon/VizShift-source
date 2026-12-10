/**
 * Isolated compiled-app check. This is NOT a Windows package verification:
 * it uses this machine's Node/native modules, never the user's real workspace.
 * Build first, then node scripts/verify-desktop-runtime.mjs [--serve] [--port=8099].
 */
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const serve = process.argv.includes("--serve");
const port = Number(process.argv.find((arg) => arg.startsWith("--port="))?.split("=")[1] ?? 8099);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid test port");
if (!existsSync(join(root, "dist/index.cjs"))) throw new Error("Build the application before this check");
const fixture = mkdtempSync(join(tmpdir(), "vizshift-desktop-verification-"));
const app = join(fixture, "application with spaces");
const workspace = join(fixture, "fresh workspace");
mkdirSync(app);
const assets = JSON.parse(readFileSync(join(root, "packaging/windows/assets.json"), "utf8"));
for (const name of [...assets.trees, ...assets.sqlDirectories, ...assets.files]) {
  const target = join(app, name);
  mkdirSync(dirname(target), { recursive: true });
  cpSync(join(root, name), target, { recursive: true });
}
// Deliberately reuses installed native modules. This cannot establish Windows support.
symlinkSync(join(root, "node_modules"), join(app, "node_modules"), "junction");
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
writeFileSync(join(app, "release.json"), JSON.stringify({ version, revision }));
const instanceId = randomUUID();
const workspaceId = randomUUID();
const url = `http://127.0.0.1:${port}`;
const env = {
  PATH: process.env.PATH || "",
  HOME: homedir(),
  NODE_ENV: "production",
  HOST: "127.0.0.1",
  PORT: String(port),
  DB_PROVIDER: "sqlite",
  STORAGE_DRIVER: "local",
  VIZSHIFT_DESKTOP: "1",
  VIZSHIFT_DESKTOP_INSTANCE_ID: instanceId,
  VIZSHIFT_DESKTOP_WORKSPACE_ID: workspaceId,
  VIZSHIFT_DATA_DIR: workspace,
  SQLITE_DB_PATH: join(workspace, "vizshift.db"),
  LOCAL_STORAGE_DIR: join(workspace, "storage"),
  WORKER_MODE: "supervised",
  WORKER_COUNT: "1",
};
if (process.platform === "win32") {
  for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
}
const child = spawn(process.execPath, [join(app, "dist/index.cjs")], {
  cwd: app, env, stdio: ["pipe", "pipe", "pipe"],
});
let log = "";
for (const stream of [child.stdout, child.stderr]) {
  stream.on("data", (chunk) => { log = (log + chunk.toString()).slice(-24000); });
}
child.on("error", (error) => { log += `\nTest server spawn failed: ${error.message}`; });
let cleaning = false;
async function cleanup() {
  if (cleaning) return;
  cleaning = true;
  if (child.exitCode === null) {
    child.stdin.write("vizshift-desktop-quit\n");
    await Promise.race([
      new Promise((done) => child.once("exit", done)),
      new Promise((done) => setTimeout(done, 15000).unref()),
    ]);
  }
  if (child.exitCode !== null) rmSync(fixture, { recursive: true, force: true });
  else console.error("Test server did not stop; isolated fixture retained for inspection:", fixture);
}
process.on("SIGTERM", () => { void cleanup().then(() => process.exit(0)); });
process.on("SIGINT", () => { void cleanup().then(() => process.exit(0)); });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
try {
  let ready;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Test server exited: ${child.exitCode}\n${log}`);
    try {
      const response = await fetch(`${url}/api/desktop/status`, { signal: AbortSignal.timeout(3000) });
      if (response.ok) {
        const status = await response.json();
        if (status.instanceId !== instanceId || status.workspaceId !== workspaceId) {
          throw new Error("Another process owns the test port");
        }
        if (status.ready) { ready = status; break; }
      }
    } catch (error) {
      if (error.message === "Another process owns the test port") throw error;
    }
    await sleep(350);
  }
  if (!ready) throw new Error(`Test server readiness timed out\n${log}`);
  const jobsResponse = await fetch(`${url}/api/jobs`);
  if (!jobsResponse.ok || (await jobsResponse.json()).length !== 0) throw new Error("Expected a new, empty isolated workspace");
  const blocked = await fetch(`${url}/api/desktop/status`, { headers: { Origin: "https://untrusted.example" } });
  if (blocked.status !== 403) throw new Error("Desktop origin boundary failed");
  const metadata = await (await fetch(`${url}/api/download/windows-info`)).json();
  if (metadata.available !== false) throw new Error("An uninstalled package must not be marked available");
  const source = await fetch(`${url}/api/download/source`);
  if (source.status !== 503) throw new Error("A compiled-only package must not emit an incomplete source ZIP");
  console.log(JSON.stringify({
    event: "DESKTOP_TEST_READY", url, platform: process.platform,
    app: ready.app, version: ready.version, workspaceId,
    windowsPackageVerified: false,
  }));
  if (serve) {
    console.log("Serving isolated desktop fixture for browser verification. SIGTERM stops it and removes only this temporary fixture.");
    child.once("exit", (code) => {
      if (!cleaning) { console.error(log); process.exitCode = code || 1; }
    });
  } else {
    await cleanup();
  }
} catch (error) {
  console.error(error.message);
  await cleanup();
  process.exitCode = 1;
}
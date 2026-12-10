import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const tools = ["tsx", "tsc", "vite"];
const ensureScript = resolve("scripts/ensure-deps.sh");
const mergeScript = resolve("scripts/post-merge.sh");

function fixture(t, { ready = [], repair = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "vizshift-deps-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "fake-bin");
  const modulesBin = join(dir, "node_modules", ".bin");
  mkdirSync(bin);
  mkdirSync(modulesBin, { recursive: true });
  for (const tool of ready) {
    writeFileSync(join(modulesBin, tool), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  }
  const npm = join(bin, "npm");
  writeFileSync(npm, `#!/bin/sh
set -eu
printf '%s\\n' "$@" > npm-args.txt
case " $* " in
  *" --include=dev "*)
    ${repair ? `for tool in tsx tsc vite; do
      printf '#!/bin/sh\\nexit 0\\n' > "node_modules/.bin/$tool"
      chmod +x "node_modules/.bin/$tool"
    done` : ":"}
    ;;
esac
`, { mode: 0o755 });
  chmodSync(npm, 0o755);
  return {
    dir,
    run: (script = ensureScript) => spawnSync("bash", [script], {
      cwd: dir,
      encoding: "utf8",
      env: {
        PATH: `${bin}${delimiter}${process.env.PATH}`,
        NODE_ENV: "production",
        npm_config_omit: "dev",
        MSSQL_CONNECTION_STRING: "",
      },
    }),
    args: () => readFileSync(join(dir, "npm-args.txt"), "utf8").trim().split("\n"),
  };
}

test("complete development tools skip installation even in production mode", (t) => {
  const f = fixture(t, { ready: tools });
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(f.dir, "npm-args.txt")), false);
});

test("repair explicitly includes development tools despite production and omit settings", (t) => {
  const f = fixture(t);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(f.args()[0], "install");
  assert.ok(f.args().includes("--include=dev"));
  for (const tool of tools) assert.ok(existsSync(join(f.dir, "node_modules", ".bin", tool)));
});

test("missing Vite also triggers repair", (t) => {
  const f = fixture(t, { ready: ["tsx", "tsc"] });
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(join(f.dir, "npm-args.txt")));
  assert.ok(existsSync(join(f.dir, "node_modules", ".bin", "vite")));
});

test("a successful install that leaves tools missing fails the startup check", (t) => {
  const f = fixture(t, { repair: false });
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /development tools.*still missing/i);
});

test("post-merge installation retains development tools without running database commands", (t) => {
  const f = fixture(t);
  const result = f.run(mergeScript);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(f.args(), ["install", "--include=dev"]);
  assert.match(result.stdout, /skipping db:push/);
});
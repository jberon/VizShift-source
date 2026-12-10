import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

describe("wait-for-mssql.sh", () => {
  let dir: string;
  let calls: string;
  let counter: string;
  let dockerCalls: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "wait-for-mssql-"));
    calls = join(dir, "sqlcmd.calls");
    counter = join(dir, "sqlcmd.counter");
    dockerCalls = join(dir, "docker.calls");

    writeFileSync(
      join(dir, "sqlcmd"),
      `#!/usr/bin/env bash
set -u
printf '%s\\n' "$*" >> "$FAKE_SQLCMD_CALLS"
query=''
while (($#)); do
  if [[ "$1" == '-Q' ]]; then query="$2"; break; fi
  shift
done
if [[ "$query" == 'SELECT @@VERSION' ]]; then
  if [[ "\${FAKE_HANG_ASSERTION:-0}" == 1 ]]; then sleep 10; fi
  echo 'FAKE SQL SERVER VERSION'
  exit "\${FAKE_ASSERTION_EXIT:-0}"
fi
if [[ "\${FAKE_HANG_PROBE:-0}" == 1 ]]; then
  echo 'probe entered fake hang' >&2
  sleep 10
fi
n=0
[[ ! -f "$FAKE_SQLCMD_COUNTER" ]] || n="$(cat "$FAKE_SQLCMD_COUNTER")"
n=$((n + 1))
printf '%s' "$n" > "$FAKE_SQLCMD_COUNTER"
if ((n >= \${FAKE_SUCCESS_ON:-9999})); then exit 0; fi
echo "sqlcmd diagnostic attempt $n: login timeout for \${FAKE_DIAGNOSTIC_SECRET:-unknown}" >&2
exit 1
`,
    );
    writeFileSync(
      join(dir, "docker"),
      `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_DOCKER_CALLS"
if [[ "$1" == inspect ]]; then
  echo 'status=running health=unhealthy'
  exit "\${FAKE_DOCKER_INSPECT_EXIT:-0}"
fi
echo 'bounded fake container log'
exit "\${FAKE_DOCKER_LOGS_EXIT:-0}"
`,
    );
    chmodSync(join(dir, "sqlcmd"), 0o755);
    chmodSync(join(dir, "docker"), 0o755);
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function run(overrides: NodeJS.ProcessEnv = {}) {
    const password = "Secret-Not-For-Logs!";
    const result = spawnSync("bash", ["scripts/wait-for-mssql.sh"], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH ?? ""}`,
        FAKE_SQLCMD_CALLS: calls,
        FAKE_SQLCMD_COUNTER: counter,
        FAKE_DOCKER_CALLS: dockerCalls,
        FAKE_DIAGNOSTIC_SECRET: password,
        MSSQL_READY_PASSWORD: password,
        MSSQL_READY_ATTEMPTS: "3",
        MSSQL_READY_DELAY_SECONDS: "0",
        MSSQL_READY_COMMAND_TIMEOUT_SECONDS: "1",
        MSSQL_CONTAINER_ID: "",
        ...overrides,
      },
    });
    return { ...result, output: `${result.stdout}${result.stderr}`, password };
  }

  it("handles delayed readiness and runs a visible final assertion", () => {
    const result = run({ FAKE_SUCCESS_ON: "2" });

    expect(result.status).toBe(0);
    expect(result.output).toContain("mssql ready after 2 attempt(s)");
    expect(result.output).toContain("FAKE SQL SERVER VERSION");
    const invocationLog = readFileSync(calls, "utf8");
    expect(invocationLog.match(/SELECT 1/g)).toHaveLength(2);
    expect(invocationLog.match(/SELECT @@VERSION/g)).toHaveLength(1);
    expect(result.output).not.toContain(result.password);
  });

  it("exits nonzero after all attempts and surfaces the final sqlcmd error", () => {
    const result = run();

    expect(result.status).toBe(1);
    expect(result.output).toContain(
      "mssql readiness failed after 3 attempts (polling budget: up to 6 seconds)",
    );
    expect(result.output).toContain("final sqlcmd error:");
    expect(result.output).toContain("sqlcmd diagnostic attempt 3");
    expect(result.output).not.toContain("attempt 1:");
    expect(result.output).not.toContain(result.password);
  });

  it("attempts bounded Docker diagnostics without masking readiness failure", () => {
    const result = run({
      MSSQL_CONTAINER_ID: "container-123",
      FAKE_DOCKER_INSPECT_EXIT: "9",
      FAKE_DOCKER_LOGS_EXIT: "8",
    });

    expect(result.status).toBe(1);
    expect(result.output).toContain("status=running health=unhealthy");
    expect(result.output).toContain("bounded fake container log");
    expect(result.output).toContain("original readiness failure is unchanged");
    const invocationLog = readFileSync(dockerCalls, "utf8");
    expect(invocationLog).toContain("inspect");
    expect(invocationLog).toContain("logs --tail 100 container-123");
  });

  it.each([
    ["MSSQL_READY_ATTEMPTS", "0"],
    ["MSSQL_READY_ATTEMPTS", "1.5"],
    ["MSSQL_READY_DELAY_SECONDS", "-1"],
    ["MSSQL_READY_DELAY_SECONDS", "3601"],
    ["MSSQL_READY_COMMAND_TIMEOUT_SECONDS", "0"],
    ["MSSQL_READY_COMMAND_TIMEOUT_SECONDS", "301"],
  ])("rejects invalid bound %s=%s before invoking sqlcmd", (name, value) => {
    const result = run({ [name]: value });

    expect(result.status).toBe(2);
    expect(result.output).toContain(`${name} must be an integer`);
    expect(() => readFileSync(calls, "utf8")).toThrow();
  });

  it("bounds a hung polling command and identifies its timeout", () => {
    const started = Date.now();
    const result = run({
      MSSQL_READY_ATTEMPTS: "1",
      FAKE_HANG_PROBE: "1",
      MSSQL_CONTAINER_ID: "container-123",
    });

    expect(result.status).toBe(1);
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(result.output).toContain("sqlcmd probe timed out after 1 seconds");
    expect(result.output).toContain("Docker diagnostics for MSSQL container");
  });

  it.each([
    [{ FAKE_ASSERTION_EXIT: "7" }, "exit 7"],
    [{ FAKE_HANG_ASSERTION: "1" }, "timed out after 1 seconds"],
  ])("routes a hung or failing final assertion through full diagnostics", (mode, expected) => {
    const started = Date.now();
    const result = run({
      FAKE_SUCCESS_ON: "1",
      MSSQL_CONTAINER_ID: "container-123",
      ...mode,
    });

    expect(result.status).toBe(1);
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(result.output).toContain("final SELECT @@VERSION assertion failed");
    expect(result.output).toContain(expected);
    expect(result.output).toContain("final sqlcmd error:");
    expect(result.output).toContain("status=running health=unhealthy");
    expect(result.output).toContain("bounded fake container log");
    expect(result.output).not.toContain(result.password);
  });
});

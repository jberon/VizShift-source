/**
 * Task #124 — End-to-end boot-guard assertion.
 *
 * Spawns a fresh node process that calls `validateProductionSecrets()`
 * the same way `server/index.ts` does (line ~127) and exits non-zero
 * when issues are present. Verifies:
 *   - production + WORKER_MODE=inline → exit code 1, "WORKER_MODE" on stderr
 *   - production + WORKER_MODE=external → exit code 0
 *
 * This complements the unit tests in `provider.test.ts` by exercising
 * the *full* boot wiring (in-process import, sync cache prime, exit on
 * issue) rather than the validator function in isolation.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import { writeFileSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

function runBootProbe(env: Record<string, string>): {
  status: number | null;
  stderr: string;
  stdout: string;
} {
  const dir = mkdtempSync(join(tmpdir(), "vizshift-boot-"));
  const probe = join(dir, "probe.ts");
  // Mirror the boot sequence in server/index.ts: bootSecrets() then
  // validateProductionSecrets(); exit 1 with the issue list on stderr
  // if any issue surfaces.
  writeFileSync(
    probe,
    `
      import {
        bootSecrets,
        validateProductionSecrets,
      } from "${join(__dirname, "provider").replace(/\\/g, "/")}";
      (async () => {
        await bootSecrets([
          "SESSION_SECRET",
          "SHARED_GATE_PASSWORD",
          "MSSQL_CONNECTION_STRING",
        ]);
        const issues = validateProductionSecrets();
        if (issues.length > 0) {
          for (const i of issues) {
            console.error(
              JSON.stringify({ secret: i.name, reason: i.reason }),
            );
          }
          process.exit(1);
        }
        process.exit(0);
      })();
    `,
  );
  try {
    const res = spawnSync(
      process.execPath,
      ["--import", "tsx", probe],
      {
        env: {
          ...process.env,
          ...env,
          // Disable VITEST so anything that branches on it behaves
          // production-like, and unset PORTAL_ONLY so portal exemption
          // doesn't accidentally apply.
          VITEST: "",
          PORTAL_ONLY: "",
        },
        encoding: "utf8",
        timeout: 30_000,
      },
    );
    return {
      status: res.status,
      stderr: res.stderr || "",
      stdout: res.stdout || "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("Task #124 — production boot guard (end-to-end)", () => {
  // tsx is part of the dev toolchain on Replit + CI; if it ever
  // disappears, this test should self-skip rather than cause a
  // confusing "ENOENT tsx" failure.
  const tsxAvailable = spawnSync(process.execPath, ["--import", "tsx", "-e", "0"]).status === 0;
  const maybe = tsxAvailable ? it : it.skip;

  maybe(
    "exits 1 with a WORKER_MODE issue when production + WORKER_MODE=inline",
    () => {
      const r = runBootProbe({
        NODE_ENV: "production",
        WORKER_MODE: "inline",
        SESSION_SECRET: "x".repeat(64),
        SHARED_GATE_PASSWORD: "x".repeat(20),
        MSSQL_CONNECTION_STRING: "Server=x;Database=q",
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/"secret":"WORKER_MODE"/);
      expect(r.stderr).toMatch(/external/);
    },
    20_000,
  );

  maybe(
    "exits 0 when production + WORKER_MODE=external + all other secrets healthy",
    () => {
      const r = runBootProbe({
        NODE_ENV: "production",
        WORKER_MODE: "external",
        SESSION_SECRET: "x".repeat(64),
        SHARED_GATE_PASSWORD: "x".repeat(20),
        MSSQL_CONNECTION_STRING: "Server=x;Database=q",
      });
      expect(r.status).toBe(0);
      expect(r.stderr).toBe("");
    },
    20_000,
  );

  maybe(
    "rejects production local storage without shared RWX acknowledgement at one plus one replicas",
    () => {
      const r = runBootProbe({
        NODE_ENV: "production",
        DEPLOYMENT_PROFILE: "production",
        DEPLOYMENT_WEB_REPLICAS: "1",
        DEPLOYMENT_WORKER_REPLICAS: "1",
        RELEASE_IMAGE_DIGEST: `sha256:${"a".repeat(64)}`,
        STORAGE_DRIVER: "local",
        STORAGE_PERSISTENCE_ENABLED: "true",
        STORAGE_PERSISTENCE_SHARED: "false",
        LOCAL_STORAGE_RISK_ACKNOWLEDGEMENT: "",
        WORKER_MODE: "external",
        SESSION_SECRET: "x".repeat(64),
        SHARED_GATE_PASSWORD: "x".repeat(20),
        MSSQL_CONNECTION_STRING: "Server=x;Database=q",
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/"secret":"STORAGE_PERSISTENCE_SHARED"/);
      expect(r.stderr).toMatch(/"secret":"LOCAL_STORAGE_RISK_ACKNOWLEDGEMENT"/);
    },
    20_000,
  );

  maybe(
    "accepts production local storage only with shared RWX acknowledgement at one plus one replicas",
    () => {
      const r = runBootProbe({
        NODE_ENV: "production",
        DEPLOYMENT_PROFILE: "production",
        DEPLOYMENT_WEB_REPLICAS: "1",
        DEPLOYMENT_WORKER_REPLICAS: "1",
        RELEASE_IMAGE_DIGEST: `sha256:${"a".repeat(64)}`,
        STORAGE_DRIVER: "local",
        STORAGE_PERSISTENCE_ENABLED: "true",
        STORAGE_PERSISTENCE_SHARED: "true",
        LOCAL_STORAGE_RISK_ACKNOWLEDGEMENT:
          "I understand local storage requires a shared RWX volume and accept the operational risk.",
        WORKER_MODE: "external",
        SESSION_SECRET: "x".repeat(64),
        SHARED_GATE_PASSWORD: "x".repeat(20),
        MSSQL_CONNECTION_STRING: "Server=x;Database=q",
      });
      expect(r.status).toBe(0);
      expect(r.stderr).toBe("");
    },
    20_000,
  );
});

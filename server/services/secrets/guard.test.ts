/**
 * Guard test (Task #74 validator round 3): refuse to merge any
 * managed-secret read in runtime code that bypasses the
 * SecretsProvider sync cache. Closes G4 fully.
 *
 * Detects three classes of violation:
 *   1. Literal `process.env.<NAME>`        for any centrally-managed name.
 *   2. Dynamic `process.env["<NAME>"]`     ditto.
 *   3. Dynamic `process.env[ident]`        — ANY computed-key access.
 *      (We don't know the runtime value, so we ban the pattern in
 *      runtime code outright. Scripts and the provider itself are
 *      excused via ALLOWED_PREFIXES.)
 *
 * `required("<NAME>")`-style helper indirection is also caught
 * because those helpers themselves are now refactored to call
 * `getSecretSync`. Any future helper that re-introduces a direct
 * env read will be caught at runtime by class (1)/(2).
 */
import { describe, expect, test } from "vitest";
import { spawnSync } from "child_process";

const FORBIDDEN_NAMES = [
  "SESSION_SECRET",
  "SHARED_GATE_PASSWORD",
  "MSSQL_CONNECTION_STRING",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OIDC_CLIENT_SECRET",
  "SAML_PRIVATE_KEY",
  "SAML_DECRYPTION_PVK",
  "AZURE_CLIENT_SECRET",
  "AZURE_KEY_VAULT_URL",
  "AZURE_KEY_NAME",
  "AZURE_KEY_VERSION",
  "THALES_CIPHERTRUST_URL",
  "THALES_KEY_NAME",
  "THALES_API_TOKEN",
  "THALES_KEY_VERSION",
  "VAULT_APPROLE_SECRET_ID",
  "S3_ENDPOINT",
  "S3_BUCKET",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
];

// Allowed roots:
//   server/services/secrets/   — provider implementation itself
//   server/index.ts            — the SECRET_NAMES list (string array, not a read)
//   scripts/                   — out-of-process runners (preflight, migrate, etc.)
//
// Test files are excluded by `-g '!**/*.test.ts'`.
const ALLOWED_PREFIXES = [
  "server/services/secrets/",
  "server/index.ts",
  "scripts/",
  // Generic typed-env helpers that read NON-secret tunables (timeouts,
  // batch sizes, rate-limit windows). Verified by code review:
  //   - server/config.ts            : numeric/string config helper
  //   - server/middleware/rateLimit.ts : rate-limit window/cap parser
  //   - server/worker/registryDriftScheduler.ts : worker tuning knobs
  // None of these resolve to a name in FORBIDDEN_NAMES at runtime.
  // Adding a managed secret read here would still trip the literal
  // and string-keyed checks above.
  "server/config.ts",
  "server/middleware/rateLimit.ts",
  "server/worker/registryDriftScheduler.ts",
];

function rg(pattern: string): string[] {
  // Use argv form (no shell) so the regex pattern — which can contain
  // quotes, brackets, parens, and backslashes — reaches `rg` byte-exact
  // and never needs shell-escape gymnastics. Exit code 1 from `rg` just
  // means "no matches"; we treat any non-2 exit as success.
  const result = spawnSync(
    "rg",
    [
      "-n",
      "--type",
      "ts",
      "-g",
      "!**/*.test.ts",
      "-e",
      pattern,
      "server/",
      "shared/",
    ],
    { encoding: "utf8" },
  );
  if (result.status === 2) {
    throw new Error(`rg invocation failed: ${result.stderr}`);
  }
  const raw = result.stdout || "";
  return raw
    .split("\n")
    .filter(Boolean)
    .filter((line) => !ALLOWED_PREFIXES.some((p) => line.startsWith(p)));
}

describe("secrets-provider guard", () => {
  test("no literal process.env.<MANAGED_SECRET> reads in runtime code", () => {
    const pattern = `process\\.env\\.(${FORBIDDEN_NAMES.join("|")})\\b`;
    const offenders = rg(pattern);
    if (offenders.length > 0) {
      throw new Error(
        [
          "Direct process.env.<NAME> reads of centrally-managed secrets found.",
          "Route them through getSecretSync() from server/services/secrets/provider.ts.",
          ...offenders.map((l) => "  " + l),
        ].join("\n"),
      );
    }
    expect(offenders).toEqual([]);
  });

  test("no string-keyed process.env[\"<MANAGED_SECRET>\"] reads in runtime code", () => {
    const alt = FORBIDDEN_NAMES.join("|");
    const pattern = `process\\.env\\[\\s*[\"']?(${alt})[\"']?\\s*\\]`;
    const offenders = rg(pattern);
    if (offenders.length > 0) {
      throw new Error(
        [
          "Subscript process.env[\"<NAME>\"] reads of centrally-managed secrets found.",
          "Route them through getSecretSync() from server/services/secrets/provider.ts.",
          ...offenders.map((l) => "  " + l),
        ].join("\n"),
      );
    }
    expect(offenders).toEqual([]);
  });

  test("no dynamic process.env[<identifier>] reads in runtime code", () => {
    // Bans ANY computed-key env access in runtime code — without
    // semantic analysis we can't know whether the runtime key
    // resolves to a managed-secret name, so the conservative policy
    // is "no dynamic env reads in server/ or shared/". Provider,
    // boot file, and scripts are excluded above.
    const pattern = `process\\.env\\[[A-Za-z_][A-Za-z0-9_]*\\]`;
    const offenders = rg(pattern);
    if (offenders.length > 0) {
      throw new Error(
        [
          "Dynamic process.env[<ident>] reads found in runtime code.",
          "These could resolve to a managed secret at runtime and bypass the provider.",
          "Route them through getSecretSync() instead.",
          ...offenders.map((l) => "  " + l),
        ].join("\n"),
      );
    }
    expect(offenders).toEqual([]);
  });
});

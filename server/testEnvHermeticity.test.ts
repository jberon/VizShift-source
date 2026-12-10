import { describe, it, expect } from "vitest";
import {
  scrubAfterDotenvLoad,
  GATED_DOTENV_ALLOWLIST,
} from "./testEnvHermeticity";

/**
 * Regression tests for the architect-flagged leak: on an on-prem box the
 * `.env` carries deployment secrets/config well beyond the connection
 * string, and NONE of it may reach unit-test processes.
 */
describe("scrubAfterDotenvLoad", () => {
  /** Simulate: env before loadEnv, then loadEnv adds `.env` keys. */
  function simulate(gated: boolean) {
    const env: NodeJS.ProcessEnv = {
      PATH: "/usr/bin",
      AMBIENT_PLATFORM_VAR: "kept", // present before loadEnv — not ours to touch
    };
    const before = new Set(Object.keys(env));
    // What a hospital-shaped .env would inject:
    env.MSSQL_CONNECTION_STRING = "canary";
    env.SESSION_SECRET = "canary";
    env.SHARED_GATE_PASSWORD = "canary";
    env.S3_ACCESS_KEY_ID = "canary";
    env.VAULT_ADDR = "canary";
    env.CYBERARK_CCP_URL = "canary";
    const scrubbed = scrubAfterDotenvLoad(before, env, gated);
    return { env, scrubbed };
  }

  it("unit mode: reverts EVERY dotenv-added key, keeps prior ambient env", () => {
    const { env } = simulate(false);
    expect(env.MSSQL_CONNECTION_STRING).toBeUndefined();
    expect(env.SESSION_SECRET).toBeUndefined();
    expect(env.SHARED_GATE_PASSWORD).toBeUndefined();
    expect(env.S3_ACCESS_KEY_ID).toBeUndefined();
    expect(env.VAULT_ADDR).toBeUndefined();
    expect(env.CYBERARK_CCP_URL).toBeUndefined();
    expect(env.PATH).toBe("/usr/bin");
    expect(env.AMBIENT_PLATFORM_VAR).toBe("kept");
  });

  it("gated mode: keeps ONLY the allowlist, still scrubs the rest", () => {
    const { env } = simulate(true);
    expect(env.MSSQL_CONNECTION_STRING).toBe("canary");
    expect(env.SESSION_SECRET).toBeUndefined();
    expect(env.SHARED_GATE_PASSWORD).toBeUndefined();
    expect(env.S3_ACCESS_KEY_ID).toBeUndefined();
    expect(env.VAULT_ADDR).toBeUndefined();
    expect(env.CYBERARK_CCP_URL).toBeUndefined();
    expect(GATED_DOTENV_ALLOWLIST).toEqual(["MSSQL_CONNECTION_STRING"]);
  });

  it("unit mode: strips an AMBIENT (pre-loadEnv) connection string too", () => {
    const env: NodeJS.ProcessEnv = { MSSQL_CONNECTION_STRING: "exported-in-shell" };
    const before = new Set(Object.keys(env));
    scrubAfterDotenvLoad(before, env, false);
    expect(env.MSSQL_CONNECTION_STRING).toBeUndefined();
  });

  it("gated mode: does not delete an ambient connection string (CI injects it directly)", () => {
    const env: NodeJS.ProcessEnv = { MSSQL_CONNECTION_STRING: "ci-injected" };
    const before = new Set(Object.keys(env));
    scrubAfterDotenvLoad(before, env, true);
    expect(env.MSSQL_CONNECTION_STRING).toBe("ci-injected");
  });

  it("live contract: this very test process has no connection string outside gated runs", () => {
    if (process.env.RUN_MSSQL_INTEGRATION !== "1") {
      expect(process.env.MSSQL_CONNECTION_STRING).toBeUndefined();
    }
  });
});

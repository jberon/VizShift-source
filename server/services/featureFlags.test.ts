import { describe, it, expect, afterEach } from "vitest";
import {
  pbixVisualsV2Enabled,
  pbixScriptV2Enabled,
  pbixModelV2Enabled,
} from "./featureFlags";

const KEYS = ["PBIX_VISUALS_V2", "PBIX_SCRIPT_V2", "PBIX_MODEL_V2"] as const;

function snapshotEnv(): Record<(typeof KEYS)[number], string | undefined> {
  return Object.fromEntries(KEYS.map((k) => [k, process.env[k]])) as Record<
    (typeof KEYS)[number],
    string | undefined
  >;
}

function restoreEnv(snap: Record<(typeof KEYS)[number], string | undefined>): void {
  for (const k of KEYS) {
    if (snap[k] === undefined) delete process.env[k];
    else process.env[k] = snap[k];
  }
}

describe("featureFlags — V2 defaults flipped on (Task #105)", () => {
  const snap = snapshotEnv();
  afterEach(() => restoreEnv(snap));

  for (const k of KEYS) {
    it(`${k} defaults to ON when unset`, () => {
      delete process.env[k];
      const fn =
        k === "PBIX_VISUALS_V2"
          ? pbixVisualsV2Enabled
          : k === "PBIX_SCRIPT_V2"
            ? pbixScriptV2Enabled
            : pbixModelV2Enabled;
      expect(fn()).toBe(true);
    });

    it(`${k}=off (and false/0/no/disabled) opts out`, () => {
      const fn =
        k === "PBIX_VISUALS_V2"
          ? pbixVisualsV2Enabled
          : k === "PBIX_SCRIPT_V2"
            ? pbixScriptV2Enabled
            : pbixModelV2Enabled;
      for (const v of ["off", "false", "0", "no", "disabled", "OFF", "False"]) {
        process.env[k] = v;
        expect(fn(), `${k}=${v}`).toBe(false);
      }
    });

    it(`${k}=on (and true/1/yes/enabled) opts in`, () => {
      const fn =
        k === "PBIX_VISUALS_V2"
          ? pbixVisualsV2Enabled
          : k === "PBIX_SCRIPT_V2"
            ? pbixScriptV2Enabled
            : pbixModelV2Enabled;
      for (const v of ["on", "true", "1", "yes", "enabled", "ON", "True"]) {
        process.env[k] = v;
        expect(fn(), `${k}=${v}`).toBe(true);
      }
    });

    it(`${k}=garbage falls through to default (ON)`, () => {
      process.env[k] = "rabbit";
      const fn =
        k === "PBIX_VISUALS_V2"
          ? pbixVisualsV2Enabled
          : k === "PBIX_SCRIPT_V2"
            ? pbixScriptV2Enabled
            : pbixModelV2Enabled;
      expect(fn()).toBe(true);
    });
  }
});

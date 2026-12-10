/**
 * Task #128 — admin-controlled settings for the live measure-fidelity
 * comparator.
 *
 * Storage shape (all in `app_settings`):
 *   - `measureFidelity.samplingDensity` — `off` | `low` | `medium` | `high`
 *     (default `medium`; "off" disables enqueue entirely).
 *   - `xmla.endpoint`                   — plain URL string
 *   - `xmla.token`                      — AES-256-GCM encrypted via secretCrypto
 *   - `xmla.datasetId`                  — optional plain string
 *   - `qlikEngine.appId`                — Qlik app id used for hypercube extraction
 *
 * The `samplingDensity → N` mapping (matches `docs/measured-fidelity.md`
 * § Sampling strategy):
 *   off    → 0
 *   low    → 200
 *   medium → 1000
 *   high   → 10000
 *
 * Helper functions are intentionally tiny so the routes layer + worker
 * runner share one source of truth and we don't end up with two
 * out-of-sync default tables.
 */
import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";

export type SamplingDensity = "off" | "low" | "medium" | "high";

export const SAMPLING_DENSITY_VALUES: readonly SamplingDensity[] = ["off", "low", "medium", "high"] as const;

export const DEFAULT_SAMPLING_DENSITY: SamplingDensity = "medium";

const DENSITY_TO_N: Record<SamplingDensity, number> = {
  off: 0,
  low: 200,
  medium: 1000,
  high: 10000,
};

export function densityToSampleCount(d: SamplingDensity): number {
  return DENSITY_TO_N[d] ?? DENSITY_TO_N[DEFAULT_SAMPLING_DENSITY];
}

export function isSamplingDensity(s: string | null | undefined): s is SamplingDensity {
  return !!s && (SAMPLING_DENSITY_VALUES as readonly string[]).includes(s);
}

export interface MeasureFidelitySettings {
  samplingDensity: SamplingDensity;
  sampleCount: number;
  xmla: {
    endpoint: string | null;
    /** Decrypted bearer token. Only loaded server-side; never echoed to clients. */
    token: string | null;
    datasetId: string | null;
  };
  qlikEngine: {
    /** Optional default app id; per-job override always wins. */
    appId: string | null;
    /**
     * Per-org Engine API URL override. When set, overrides the
     * `QLIK_BASELINE_BASE_URL` env var. Stored plain (URLs are not
     * sensitive). Accepts `wss://`, `ws://`, `https://`, or `http://`
     * (the last two are rewritten to `wss://` / `ws://` at use).
     */
    url: string | null;
    /**
     * Per-org Engine API bearer token override. When set, overrides
     * `QLIK_BASELINE_TOKEN`. AES-256-GCM encrypted at rest.
     */
    token: string | null;
  };
}

export interface MeasureFidelitySettingsStatus {
  samplingDensity: SamplingDensity;
  sampleCount: number;
  xmla: {
    endpoint: string | null;
    datasetId: string | null;
    /** True iff a bearer token is stored (never returns the secret itself). */
    hasToken: boolean;
  };
  qlikEngine: {
    appId: string | null;
    url: string | null;
    /** True iff a per-org bearer token is stored (never returns the secret itself). */
    hasToken: boolean;
    /** True iff `QLIK_BASELINE_BASE_URL` (engine ws url fallback) is set. */
    envEngineUrlPresent: boolean;
    /** True iff `QLIK_BASELINE_TOKEN` is set. */
    envTokenPresent: boolean;
  };
}

async function readPlain(key: string): Promise<string | null> {
  const r = await storage.getAppSetting(key);
  return r?.value ?? null;
}

async function readSecret(key: string): Promise<string | null> {
  const r = await storage.getAppSetting(key);
  if (!r) return null;
  try {
    return decryptSecret(r.value);
  } catch {
    return null;
  }
}

export async function loadMeasureFidelitySettings(): Promise<MeasureFidelitySettings> {
  const [
    rawDensity,
    endpoint,
    datasetId,
    qlikAppId,
    qlikEngineUrl,
    token,
    qlikEngineToken,
  ] = await Promise.all([
    readPlain("measureFidelity.samplingDensity"),
    readPlain("xmla.endpoint"),
    readPlain("xmla.datasetId"),
    readPlain("qlikEngine.appId"),
    readPlain("qlikEngine.url"),
    readSecret("xmla.token"),
    readSecret("qlikEngine.token"),
  ]);
  const density: SamplingDensity = isSamplingDensity(rawDensity)
    ? rawDensity
    : DEFAULT_SAMPLING_DENSITY;
  return {
    samplingDensity: density,
    sampleCount: densityToSampleCount(density),
    xmla: {
      endpoint: endpoint || null,
      token: token || null,
      datasetId: datasetId || null,
    },
    qlikEngine: {
      appId: qlikAppId || null,
      url: qlikEngineUrl || null,
      token: qlikEngineToken || null,
    },
  };
}

export async function loadMeasureFidelitySettingsStatus(): Promise<MeasureFidelitySettingsStatus> {
  const [
    rawDensity,
    endpoint,
    datasetId,
    qlikAppId,
    qlikUrl,
    xmlaTokenRow,
    qlikTokenRow,
  ] = await Promise.all([
    readPlain("measureFidelity.samplingDensity"),
    readPlain("xmla.endpoint"),
    readPlain("xmla.datasetId"),
    readPlain("qlikEngine.appId"),
    readPlain("qlikEngine.url"),
    storage.getAppSetting("xmla.token"),
    storage.getAppSetting("qlikEngine.token"),
  ]);
  const density: SamplingDensity = isSamplingDensity(rawDensity)
    ? rawDensity
    : DEFAULT_SAMPLING_DENSITY;
  return {
    samplingDensity: density,
    sampleCount: densityToSampleCount(density),
    xmla: {
      endpoint: endpoint || null,
      datasetId: datasetId || null,
      hasToken: !!xmlaTokenRow,
    },
    qlikEngine: {
      appId: qlikAppId || null,
      url: qlikUrl || null,
      hasToken: !!qlikTokenRow,
      envEngineUrlPresent: !!process.env.QLIK_BASELINE_BASE_URL,
      envTokenPresent: !!process.env.QLIK_BASELINE_TOKEN,
    },
  };
}

export interface MeasureFidelitySettingsInput {
  samplingDensity: SamplingDensity;
  xmla: {
    endpoint: string | null;
    datasetId: string | null;
    /** Pass `null` to leave existing token untouched, "" to clear, otherwise replace. */
    token: string | null | "";
  };
  qlikEngine: {
    appId: string | null;
    url: string | null;
    /** Pass `null` to leave existing token untouched, "" to clear, otherwise replace. */
    token: string | null | "";
  };
}

export async function saveMeasureFidelitySettings(
  input: MeasureFidelitySettingsInput,
  updatedBy: string | null,
): Promise<void> {
  await storage.setAppSetting("measureFidelity.samplingDensity", input.samplingDensity, updatedBy);
  if (input.xmla.endpoint) {
    await storage.setAppSetting("xmla.endpoint", input.xmla.endpoint, updatedBy);
  } else {
    await storage.deleteAppSetting("xmla.endpoint");
  }
  if (input.xmla.datasetId) {
    await storage.setAppSetting("xmla.datasetId", input.xmla.datasetId, updatedBy);
  } else {
    await storage.deleteAppSetting("xmla.datasetId");
  }
  if (input.xmla.token === "") {
    await storage.deleteAppSetting("xmla.token");
  } else if (typeof input.xmla.token === "string" && input.xmla.token.length > 0) {
    await storage.setAppSetting("xmla.token", encryptSecret(input.xmla.token), updatedBy);
  }
  if (input.qlikEngine.appId) {
    await storage.setAppSetting("qlikEngine.appId", input.qlikEngine.appId, updatedBy);
  } else {
    await storage.deleteAppSetting("qlikEngine.appId");
  }
  if (input.qlikEngine.url) {
    await storage.setAppSetting("qlikEngine.url", input.qlikEngine.url, updatedBy);
  } else {
    await storage.deleteAppSetting("qlikEngine.url");
  }
  if (input.qlikEngine.token === "") {
    await storage.deleteAppSetting("qlikEngine.token");
  } else if (typeof input.qlikEngine.token === "string" && input.qlikEngine.token.length > 0) {
    await storage.setAppSetting(
      "qlikEngine.token",
      encryptSecret(input.qlikEngine.token),
      updatedBy,
    );
  }
}

/**
 * Resolve the measured measure-fidelity comparator's readiness against
 * the *live* admin settings + Qlik env fallback. This is the single
 * IO-bound wrapper around the pure `resolveMeasureFidelityReadiness`
 * verdict — shared by the operator CLI (`measure-fidelity status`) and
 * the go-live readiness wizard so they can never drift on how the
 * config resolves.
 */
export async function resolveMeasureFidelityReadinessLive(): Promise<
  import("./measureFidelitySelfTest").MeasureFidelityReadiness
> {
  const { resolveQlikSenseConfig } = await import("./qlikSenseClient");
  const { resolveMeasureFidelityReadiness } = await import(
    "./measureFidelitySelfTest"
  );
  const settings = await loadMeasureFidelitySettings();
  const qlikEnv = resolveQlikSenseConfig();
  return resolveMeasureFidelityReadiness({
    samplingDensity: settings.samplingDensity,
    sampleCount: settings.sampleCount,
    xmlaEndpoint: settings.xmla.endpoint,
    xmlaTokenPresent: !!settings.xmla.token,
    xmlaDatasetId: settings.xmla.datasetId,
    qlikUrlFromSettings: settings.qlikEngine.url,
    qlikUrlFromEnv: qlikEnv?.baseUrl ?? null,
    qlikTokenPresent: !!(settings.qlikEngine.token ?? qlikEnv?.token),
    qlikDefaultAppId: settings.qlikEngine.appId,
  });
}

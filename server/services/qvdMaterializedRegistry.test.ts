import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../storage", () => {
  const settings = new Map<string, { value: string }>();
  return {
    storage: {
      getAppSetting: vi.fn(async (k: string) => settings.get(k)),
      setAppSetting: vi.fn(async (k: string, v: string) => {
        settings.set(k, { value: v });
      }),
      deleteAppSetting: vi.fn(async (k: string) => {
        settings.delete(k);
      }),
      __settings: settings,
    },
  };
});

vi.mock("./secretCrypto", () => ({
  encryptSecret: (s: string) => `enc:${s}`,
  decryptSecret: (s: string) => s.replace(/^enc:/, ""),
}));

import {
  isMaterializeAsParquetEnabled,
  setMaterializeAsParquetEnabled,
  loadMaterializedQvdMap,
  upsertMaterializedQvd,
  deleteMaterializedQvd,
  buildMaterializedQvdLookup,
  clearMaterializedCache,
} from "./qvdMaterializedRegistry";

describe("qvdMaterializedRegistry", () => {
  beforeEach(async () => {
    clearMaterializedCache();
    const { storage } = await import("../storage");
    (storage as any).__settings.clear();
  });

  it("opt-in defaults to true (Task #143) and round-trips via app_settings", async () => {
    // Task #143 flipped the default from false → true for "as automated as possible".
    expect(await isMaterializeAsParquetEnabled()).toBe(true);
    await setMaterializeAsParquetEnabled(false, "admin");
    clearMaterializedCache();
    expect(await isMaterializeAsParquetEnabled()).toBe(false);
    await setMaterializeAsParquetEnabled(true, "admin");
    clearMaterializedCache();
    expect(await isMaterializeAsParquetEnabled()).toBe(true);
  });

  it("upsert / delete materialized records keyed by lowercase basename", async () => {
    await upsertMaterializedQvd(
      "Mart_Sales.QVD",
      {
        parquetPath: "storage://parquet/mart_sales.parquet",
        sha256: "abc",
        materializedAt: new Date().toISOString(),
        sourceJobId: "j1",
      },
      "admin",
    );
    const map = await loadMaterializedQvdMap();
    expect(map["mart_sales.qvd"]?.parquetPath).toBe(
      "storage://parquet/mart_sales.parquet",
    );
    await deleteMaterializedQvd("MART_SALES.qvd", "admin");
    const after = await loadMaterializedQvdMap();
    expect(after["mart_sales.qvd"]).toBeUndefined();
  });

  it("buildMaterializedQvdLookup returns null when opt-in is explicitly off", async () => {
    // Task #143 flipped default to true, so we must explicitly disable to
    // exercise the "opt-in off → null lookup" branch.
    await setMaterializeAsParquetEnabled(false, "admin");
    clearMaterializedCache();
    await upsertMaterializedQvd(
      "x.qvd",
      {
        parquetPath: "p",
        sha256: "h",
        materializedAt: new Date().toISOString(),
        sourceJobId: null,
      },
      null,
    );
    expect(await buildMaterializedQvdLookup()).toBeNull();
  });

  it("buildMaterializedQvdLookup matches lowercase basename across path variants", async () => {
    await setMaterializeAsParquetEnabled(true, "admin");
    await upsertMaterializedQvd(
      "Sales.qvd",
      {
        parquetPath: "/data/sales.parquet",
        sha256: "h",
        materializedAt: new Date().toISOString(),
        sourceJobId: "j1",
      },
      "admin",
    );
    clearMaterializedCache();
    const lookup = await buildMaterializedQvdLookup();
    expect(lookup).not.toBeNull();
    expect(lookup!("lib://Mart/SALES.QVD")?.parquetPath).toBe("/data/sales.parquet");
    expect(lookup!("missing.qvd")).toBeNull();
  });
});

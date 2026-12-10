import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resolveWriterMode, previewSelection, previewSelectionForIr, writePbix, PbixWriterError } from "./index";
import type { IrPbix } from "../ir";

const sampleIr: IrPbix = {
  name: "S",
  compatibilityLevel: 1550,
  model: {
    culture: "en-US",
    tables: [
      {
        name: "T",
        columns: [{ name: "A", dataType: "string" }],
        partitions: [{ name: "P", mode: "import", mExpression: "let a=1 in a" }],
      },
    ],
  },
  report: { pages: [] },
};

const ENV_KEYS = ["PBIX_WRITER", "PBI_TOOLS_SIDECAR_URL", "PBI_TOOLS_SERVICE_TOKEN"] as const;
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("resolveWriterMode", () => {
  it("defaults to auto when unset", () => {
    delete process.env.PBIX_WRITER;
    expect(resolveWriterMode()).toBe("auto");
  });
  it("honors explicit legacy", () => {
    process.env.PBIX_WRITER = "legacy";
    expect(resolveWriterMode()).toBe("legacy");
  });
  it("honors explicit pbi-tools (and the pbitools alias)", () => {
    process.env.PBIX_WRITER = "pbi-tools";
    expect(resolveWriterMode()).toBe("pbi-tools");
    process.env.PBIX_WRITER = "pbitools";
    expect(resolveWriterMode()).toBe("pbi-tools");
  });
  it("falls back to auto for unknown values", () => {
    process.env.PBIX_WRITER = "rabbit";
    expect(resolveWriterMode()).toBe("auto");
  });
});

describe("previewSelection", () => {
  it("auto + sidecar unconfigured ⇒ legacy", async () => {
    delete process.env.PBIX_WRITER;
    delete process.env.PBI_TOOLS_SIDECAR_URL;
    delete process.env.PBI_TOOLS_SERVICE_TOKEN;
    expect(await previewSelection()).toBe("legacy");
  });
  it("auto + sidecar configured ⇒ pbi-tools", async () => {
    delete process.env.PBIX_WRITER;
    process.env.PBI_TOOLS_SIDECAR_URL = "https://sidecar.test";
    process.env.PBI_TOOLS_SERVICE_TOKEN = "tkn";
    expect(await previewSelection()).toBe("pbi-tools");
  });
});

describe("previewSelectionForIr", () => {
  // Task #131: IR shape no longer affects writer eligibility — any IR
  // (including legacy fixtures still carrying `prebuiltLayout`) is
  // pbi-tools-eligible in `auto` when the sidecar is configured. This
  // test pins the post-migration behavior so a re-introduction of an
  // IR-shape gate is caught.
  it("auto + sidecar configured + any IR ⇒ pbi-tools (post #131)", async () => {
    delete process.env.PBIX_WRITER;
    process.env.PBI_TOOLS_SIDECAR_URL = "https://sidecar.test";
    process.env.PBI_TOOLS_SERVICE_TOKEN = "tkn";
    const irWithPrebuilt = {
      ...sampleIr,
      report: { pages: [], prebuiltLayout: { id: 0, sections: [] } },
    };
    expect(await previewSelectionForIr(irWithPrebuilt)).toBe("pbi-tools");
    expect(await previewSelectionForIr(sampleIr)).toBe("pbi-tools");
  });
});

describe("writePbix", () => {
  it("auto without sidecar produces a buffer via legacy", async () => {
    delete process.env.PBIX_WRITER;
    delete process.env.PBI_TOOLS_SIDECAR_URL;
    delete process.env.PBI_TOOLS_SERVICE_TOKEN;
    const r = await writePbix(sampleIr);
    expect(r.writer).toBe("legacy");
    expect(r.fellBack).toBe(false);
    expect(r.buffer.length).toBeGreaterThan(100);
  });

  it("hard-pinned legacy never probes pbi-tools", async () => {
    process.env.PBIX_WRITER = "legacy";
    process.env.PBI_TOOLS_SIDECAR_URL = "https://sidecar.test";
    process.env.PBI_TOOLS_SERVICE_TOKEN = "tkn";
    const r = await writePbix(sampleIr);
    expect(r.writer).toBe("legacy");
    expect(r.fellBack).toBe(false);
  });

  it("hard-pinned pbi-tools throws when sidecar isn't configured", async () => {
    process.env.PBIX_WRITER = "pbi-tools";
    delete process.env.PBI_TOOLS_SIDECAR_URL;
    delete process.env.PBI_TOOLS_SERVICE_TOKEN;
    await expect(writePbix(sampleIr)).rejects.toBeInstanceOf(PbixWriterError);
  });

  // Task #131: legacy `prebuiltLayout` IRs no longer route to legacy in
  // auto mode — pbi-tools accepts them too (sidecar passes through
  // verbatim). This is the post-migration replacement for the previous
  // "⇒ legacy" assertion.
  it("auto + sidecar configured + prebuiltLayout ⇒ pbi-tools (post #131)", async () => {
    delete process.env.PBIX_WRITER;
    process.env.PBI_TOOLS_SIDECAR_URL = "https://sidecar.test";
    process.env.PBI_TOOLS_SERVICE_TOKEN = "tkn";
    const irWithPrebuilt: IrPbix = {
      ...sampleIr,
      report: { pages: [], prebuiltLayout: { id: 0, sections: [] } },
    };
    const fakeBytes = Buffer.from("PBIX-FROM-PBI-TOOLS");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(fakeBytes, {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
      })) as typeof fetch;
    try {
      const r = await writePbix(irWithPrebuilt);
      expect(r.writer).toBe("pbi-tools");
      expect(r.fellBack).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  // Hot-path eligibility: a visual-less IR (no `prebuiltLayout`) in
  // `auto` mode with the sidecar configured MUST go through pbi-tools.
  // This is the integration-level proof that visual-less PBIXes (load-
  // script-only conversions, jobs without Qlik sheets) get real
  // upstream Microsoft schema validation today via the sidecar — not
  // silent fallback to legacy.
  it("auto + sidecar configured + no prebuiltLayout ⇒ pbi-tools (hot-path eligibility)", async () => {
    delete process.env.PBIX_WRITER;
    process.env.PBI_TOOLS_SIDECAR_URL = "https://sidecar.test";
    process.env.PBI_TOOLS_SERVICE_TOKEN = "tkn";
    const fakeBytes = Buffer.from("PBIX-FROM-PBI-TOOLS");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(fakeBytes, {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
      })) as typeof fetch;
    try {
      const r = await writePbix(sampleIr);
      expect(r.writer).toBe("pbi-tools");
      expect(r.fellBack).toBe(false);
      expect(r.buffer.equals(fakeBytes)).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  // Task #131 — `prebuiltLayout` no longer triggers an IR-shape
  // rejection at the pbi-tools writer; the sidecar accepts it
  // verbatim. The error path now reduces to ordinary HTTP failure.
  it("hard-pinned pbi-tools surfaces sidecar HTTP errors (PbixWriterError)", async () => {
    process.env.PBIX_WRITER = "pbi-tools";
    process.env.PBI_TOOLS_SIDECAR_URL = "https://sidecar.test";
    process.env.PBI_TOOLS_SERVICE_TOKEN = "tkn";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("nope", { status: 400 })) as typeof fetch;
    try {
      await expect(writePbix(sampleIr)).rejects.toBeInstanceOf(PbixWriterError);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { writePbixFromIrLegacy } from "./writers/legacyWriter";
import { detectPbixSchemaDrift, buildDriftProbeIr } from "./schemaDrift";

/**
 * Task #253 — self-regression guard for the legacy PBIX writer.
 * The "no drift" test is the real contract: if a future writer change
 * drops a part, renames a DataModelSchema key, or bumps Version, this
 * fails and forces a conscious update of the golden descriptor. The
 * corruption tests prove the detector actually catches each drift class
 * (so a green "no drift" run means something).
 */
describe("detectPbixSchemaDrift", () => {
  it("reports zero drift for a freshly emitted legacy-writer PBIX", async () => {
    const buf = await writePbixFromIrLegacy(buildDriftProbeIr());
    const result = await detectPbixSchemaDrift(buf);
    expect(result.drift).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("flags a non-zip / corrupt buffer as drift instead of throwing", async () => {
    const result = await detectPbixSchemaDrift(Buffer.from("this is not a zip file"));
    expect(result.ok).toBe(false);
    expect(result.drift.join(" ")).toMatch(/not a readable zip/i);
  });

  it("flags a PBIX with a required part removed", async () => {
    const zip = await JSZip.loadAsync(await writePbixFromIrLegacy(buildDriftProbeIr()));
    zip.remove("DataModelSchema");
    const result = await detectPbixSchemaDrift(await zip.generateAsync({ type: "nodebuffer" }));
    expect(result.ok).toBe(false);
    expect(result.drift.some((d) => d.includes("DataModelSchema"))).toBe(true);
  });

  it("flags a PBIX whose Version string no longer matches the pin", async () => {
    const zip = await JSZip.loadAsync(await writePbixFromIrLegacy(buildDriftProbeIr()));
    zip.file("Version", "9.9.9-drifted");
    const result = await detectPbixSchemaDrift(await zip.generateAsync({ type: "nodebuffer" }));
    expect(result.ok).toBe(false);
    expect(result.drift.some((d) => /Version part/i.test(d))).toBe(true);
  });

  it("flags a DataModelSchema missing a required top-level key", async () => {
    const zip = await JSZip.loadAsync(await writePbixFromIrLegacy(buildDriftProbeIr()));
    const dms = JSON.parse(await zip.file("DataModelSchema")!.async("string"));
    delete dms.model;
    zip.file("DataModelSchema", JSON.stringify(dms, null, 2));
    const result = await detectPbixSchemaDrift(await zip.generateAsync({ type: "nodebuffer" }));
    expect(result.ok).toBe(false);
    expect(result.drift.some((d) => d.includes("model"))).toBe(true);
  });

  it("flags a DataModelSchema whose model.tables is emptied", async () => {
    const zip = await JSZip.loadAsync(await writePbixFromIrLegacy(buildDriftProbeIr()));
    const dms = JSON.parse(await zip.file("DataModelSchema")!.async("string"));
    dms.model.tables = [];
    zip.file("DataModelSchema", JSON.stringify(dms, null, 2));
    const result = await detectPbixSchemaDrift(await zip.generateAsync({ type: "nodebuffer" }));
    expect(result.ok).toBe(false);
    expect(result.drift.some((d) => /tables/i.test(d))).toBe(true);
  });
});

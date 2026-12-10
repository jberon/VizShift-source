/**
 * Format lock-in for the bundled sample apps: every buffer must parse
 * through the REAL production parsers —
 *
 *   - `parseQVDFile` (XML head): table, typed fields, expressions, script
 *   - `tryParseQvfSheetsFromZip` (zip tail): sheets + visual objects
 *
 * If either parser changes in a way that breaks the hybrid layout, this
 * suite fails before a presenter ever sees an empty demo. No mocks.
 */
import { describe, it, expect } from "vitest";
import { buildSampleQlikApps } from "./sampleQlikApps";
import { parseQVDFile, analyzeLoadScriptFidelity } from "../conversion";
import { tryParseQvfSheetsFromZip } from "../services/qlikObjectParser";
import { computeJobQvdIndexRows } from "../services/jobQvdIndex";

describe("sampleQlikApps (hybrid QVF format)", () => {
  it("builds three distinct hospital apps", async () => {
    const apps = await buildSampleQlikApps();
    expect(apps).toHaveLength(3);
    expect(new Set(apps.map((a) => a.id)).size).toBe(3);
    expect(new Set(apps.map((a) => a.department))).toEqual(
      new Set(["Cardiology", "Emergency", "Quality"]),
    );
    for (const app of apps) {
      expect(app.fileName.endsWith(".qvf")).toBe(true);
      expect(app.buffer.length).toBeGreaterThan(500);
    }
  });

  it("every app parses through the real QVD/QVF header parser", async () => {
    const apps = await buildSampleQlikApps();
    for (const app of apps) {
      const parsed = await parseQVDFile(app.buffer);
      expect(parsed.tableName.length, app.id).toBeGreaterThan(0);
      expect(parsed.recordCount, app.id).toBeGreaterThan(0);
      expect(parsed.fields.length, app.id).toBeGreaterThanOrEqual(8);
      expect(parsed.expressions?.length ?? 0, app.id).toBeGreaterThanOrEqual(5);
      expect(parsed.loadScript, app.id).toBeTruthy();
    }
  });

  it("every app yields sheets + visual objects through the real zip parser", async () => {
    const apps = await buildSampleQlikApps();
    for (const app of apps) {
      const sheets = await tryParseQvfSheetsFromZip(app.buffer);
      expect(sheets.length, app.id).toBeGreaterThanOrEqual(2);
      const objectCount = sheets.reduce((n, s) => n + s.objects.length, 0);
      expect(objectCount, app.id).toBeGreaterThanOrEqual(4);
      // Sheets carry real titles (drive Power BI page names).
      for (const s of sheets) expect(s.title.length, app.id).toBeGreaterThan(0);
    }
  });

  it("qvd fidelity rows are stamped with qvdBasename — the PRIMARY per-file attribution path (Task #406)", async () => {
    // The supply-chain index (job_qvd_index) attributes per-file fidelity
    // counts through mFidelity rows' `qvdBasename` — the shape every modern
    // conversion produces. A single-file legacy fallback exists in
    // computeJobQvdIndexRows for pre-#388 reports, but the demo seeds must
    // never depend on it: each sample app references exactly ONE .qvd, so a
    // stamping regression would be silently masked by that fallback (counts
    // would stay correct until the fallback changed, then zero out the demo).
    // Locking "every qvd row carries the expected qvdBasename" makes the
    // fallback a structural no-op for the demo fixtures. The deliberately
    // legacy-shaped fixtures live in jobQvdIndex.test.ts, labeled as such.
    const expectedByApp: Record<string, string> = {
      "cardiology-kpi-dashboard": "CardiologyEncounters.qvd",
      "ed-throughput": "EdVisits.qvd",
      "quality-outcomes-scorecard": "QualityMeasures.qvd",
    };
    const apps = await buildSampleQlikApps();
    for (const app of apps) {
      const expected = expectedByApp[app.id];
      expect(expected, `unknown sample app ${app.id} — extend expectedByApp`).toBeTruthy();
      const parsed = await parseQVDFile(app.buffer);
      // Same analysis the worker stamps onto conversionReport.mFidelity.
      const mFidelity = analyzeLoadScriptFidelity(parsed.loadScript);
      const qvdRows = mFidelity.tables.filter(
        (t) => t.sourceKind === "qvd" || t.sourceKind === "qvd_file",
      );
      expect(qvdRows.length, app.id).toBeGreaterThan(0);
      // PRIMARY path: every qvd-kind row is attributed to the script's file.
      // (The fallback only ever folds rows WITHOUT a qvdBasename.)
      for (const row of qvdRows) {
        expect(row.qvdBasename, `${app.id}/${row.tableName}`).toBe(expected);
      }
      // And the index computation credits the per-file counts directly.
      const rows = computeJobQvdIndexRows({
        conversionReport: { qvdMetadata: { loadScript: parsed.loadScript }, mFidelity },
        sourceFileName: app.fileName,
      });
      const ref = rows.find((r) => r.relation === "ref" && r.basename === expected);
      expect(ref, app.id).toBeTruthy();
      expect(ref!.qvdTableCount, app.id).toBe(qvdRows.length);
    }
  });

  it("showcases the honest paths: set analysis, Section Access, INLINE, script-order rewrite, custom extension", async () => {
    const apps = await buildSampleQlikApps();
    const byId = Object.fromEntries(apps.map((a) => [a.id, a]));

    const cardio = await parseQVDFile(byId["cardiology-kpi-dashboard"].buffer);
    const cardioExprs = JSON.stringify(cardio.expressions ?? []);
    expect(cardioExprs).toContain("Peek");            // manual-rewrite path
    expect(cardioExprs).toContain("Rank(");           // ranking / backing-object path
    expect(cardioExprs).toContain("{<");              // set analysis
    expect(cardio.loadScript).toContain("INLINE");    // real-M path

    const ed = await parseQVDFile(byId["ed-throughput"].buffer);
    expect(ed.loadScript).toContain("SECTION ACCESS"); // RLS translation path
    expect(ed.loadScript).toContain("WHERE");          // documented WHERE limitation
    const edSheets = await tryParseQvfSheetsFromZip(byId["ed-throughput"].buffer);
    const edTypes = edSheets.flatMap((s) => s.objects.map((o) => o.chartType));
    expect(edTypes).toContain("custom_extension");     // honest unsupported-visual card

    const quality = await parseQVDFile(byId["quality-outcomes-scorecard"].buffer);
    expect(JSON.stringify(quality.expressions ?? [])).toContain("SepsisCaseFlag={1}");
  });
});

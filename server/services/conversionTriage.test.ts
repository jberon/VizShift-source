import { describe, it, expect } from "vitest";
import type { ConversionReport } from "@shared/schema";
import { triageJob, summarizeTriage, type TriageableJob } from "./conversionTriage";

function report(overrides: Partial<ConversionReport> = {}): ConversionReport {
  return {
    summary: {
      totalFields: 10,
      convertedFields: 10,
      warningsCount: 0,
      errorsCount: 0,
      recordsProcessed: 100,
    },
    ...overrides,
  } as ConversionReport;
}

function completed(overrides: Partial<ConversionReport> = {}): TriageableJob {
  return { status: "completed", conversionReport: report(overrides) };
}

describe("triageJob", () => {
  it("requires review for parser diagnostics even when legacy counts look clean", () => {
    const result = triageJob({
      status: "completed",
      conversionReport: {
        summary: { totalFields: 1, convertedFields: 1, warningsCount: 0, errorsCount: 0, recordsProcessed: 1 },
        mFidelity: {
          tables: [],
          dataSources: [],
          counts: { real: 0, placeholder: 0, manualReview: 0 },
          parserDiagnostics: [{ code: "unterminated_quoted_literal", message: "Malformed script" }],
          requiresManualReview: true,
          truncated: true,
        },
      },
    });
    expect(result.verdict).toBe("needs_review");
    expect(result.signals.dataSourcesManual).toBe(1);
    expect(result.reasons).toEqual(expect.arrayContaining([
      expect.stringContaining("Load-script parser findings"),
    ]));
  });

  it("requires review for conservative relationship diagnostics despite a stale clean summary", () => {
    const result = triageJob({
      status: "completed",
      conversionReport: {
        summary: { totalFields: 1, convertedFields: 1, warningsCount: 0, errorsCount: 0, recordsProcessed: 1 },
        relationships: {
          detected: [],
          flagged: [],
          counts: { detected: 0, flagged: 0, requiresManualReview: 1 },
          diagnostics: [{
            code: "semantic_load_unsupported",
            message: "MAPPING LOAD omitted",
            table: "MapA",
            requiresManualReview: true,
          }],
        },
      },
    });
    expect(result.verdict).toBe("needs_review");
    expect(result.reasons).toEqual(expect.arrayContaining([
      expect.stringContaining("Relationship inference findings"),
    ]));
  });

  it("never marks ambiguous SELECT projections or concat ambiguity auto_ready", () => {
    for (const code of ["expression_without_alias", "automatic_concatenate_ambiguity"]) {
      const result = triageJob(completed({
        relationships: {
          detected: [],
          flagged: [],
          counts: { detected: 0, flagged: 0, requiresManualReview: 1 },
          diagnostics: [{
            code,
            message: "Conservative inference omitted ambiguous evidence",
            requiresManualReview: true,
          }],
        },
      }));
      expect(result.verdict).toBe("needs_review");
      expect(result.reasons).toEqual(expect.arrayContaining([
        expect.stringContaining("Relationship inference findings"),
      ]));
    }
  });

  it("never marks an omitted COLLATE projection auto_ready", () => {
    const result = triageJob(completed({
      mFidelity: {
        tables: [{
          tableName: "A",
          sourceKind: "sql_server",
          fidelity: "manual_review",
          reason: "script_parser_review:expression_without_alias",
          provenance: "in_app_load",
        }],
        dataSources: [],
        counts: { real: 0, placeholder: 0, manualReview: 1 },
        parserDiagnostics: [{
          code: "expression_without_alias",
          message: "name COLLATE Latin1_General_CI_AS was omitted",
          tableName: "A",
        }],
        requiresManualReview: true,
      },
    }));
    expect(result.verdict).toBe("needs_review");
    expect(result.reasons).toEqual(expect.arrayContaining([
      expect.stringContaining("Load-script parser findings"),
    ]));
  });

  it("never marks unmatched LOAD-bearing dispatch auto_ready", () => {
    const result = triageJob(completed({
      relationships: {
        detected: [],
        flagged: [],
        counts: { detected: 0, flagged: 0, requiresManualReview: 1 },
        diagnostics: [{
          code: "unparsed_load_bearing_statement",
          message: "LOAD-bearing statement was not recognized",
          requiresManualReview: true,
        }],
      },
    }));
    expect(result.verdict).toBe("needs_review");
    expect(result.reasons).toEqual(expect.arrayContaining([
      expect.stringContaining("Relationship inference findings"),
    ]));
  });

  it("keeps clean URI/Unicode-boundary relationship evidence auto_ready", () => {
    const result = triageJob(completed({
      relationships: {
        detected: [{
          fromTable: "A",
          fromColumn: "K",
          toTable: "C",
          toColumn: "K",
          cardinality: "manyToOne",
          crossFilter: "single",
          isActive: true,
          confidence: "medium",
          rule: "identical_field_name",
        }],
        flagged: [],
        counts: { detected: 1, flagged: 0, requiresManualReview: 0 },
      },
    }));
    expect(result.verdict).toBe("auto_ready");
    expect(result.reasons).toEqual([]);
  });

  it("never marks an unresolved Unicode qualified SQL source auto_ready", () => {
    const result = triageJob(completed({
      relationships: {
        detected: [],
        flagged: [],
        diagnostics: [{
          code: "sql_source_identifier_unsupported",
          message: "SQL FROM source is not a complete supported qualified identifier",
          tableName: "DifferentLabel",
        }, {
          code: "sql_join_identifier_unsupported",
          message: "SQL JOIN source is not a complete supported qualified identifier",
          tableName: "MultipartJoin",
        }],
        counts: { detected: 0, flagged: 0, requiresManualReview: 2 },
      },
      mFidelity: {
        tables: [{
          tableName: "DifferentLabel",
          fidelity: "manual_review",
          sourceKind: "unknown",
          reason: "script_parser_review:sql_source_identifier_unsupported",
        }],
        dataSources: [],
        counts: { real: 0, placeholder: 0, manualReview: 1 },
        requiresManualReview: true,
        parserDiagnostics: [{
          code: "sql_source_identifier_unsupported",
          message: "SQL FROM source is not a complete supported qualified identifier",
          tableName: "DifferentLabel",
        }, {
          code: "sql_join_identifier_unsupported",
          message: "SQL JOIN source is not a complete supported qualified identifier",
          tableName: "MultipartJoin",
        }],
      },
    }));
    expect(result.verdict).not.toBe("auto_ready");
    expect(result.reasons.join(" ")).toContain("parser findings require manual review");
  });

  it("never marks case-distinct Qlik labels with a Power BI collision auto_ready", () => {
    const result = triageJob(completed({
      relationships: {
        detected: [],
        flagged: [],
        diagnostics: [{
          code: "powerbi_table_name_collision",
          message: 'Qlik tables "a" and "A" collide in Power BI',
          requiresManualReview: true,
        }],
        counts: { detected: 0, flagged: 0, requiresManualReview: 1 },
      },
    }));
    expect(result.verdict).not.toBe("auto_ready");
    expect(result.reasons.join(" ")).toContain("Relationship inference findings");
  });

  it("never marks missing or ambiguous partition bindings auto_ready", () => {
    for (const code of ["partition_binding_missing", "partition_binding_ambiguous"]) {
      const result = triageJob(completed({
        mFidelity: {
          tables: [],
          dataSources: [],
          counts: { real: 0, placeholder: 0, manualReview: 0 },
          requiresManualReview: true,
          parserDiagnostics: [{
            code,
            message: `${code} requires exact partition review`,
            tableName: "A",
          }],
        },
      }));
      expect(result.verdict, code).not.toBe("auto_ready");
      expect(result.reasons.join(" "), code).toContain("parser findings require manual review");
    }
  });

  it("never marks an accepted but non-executable SQL projection auto_ready", () => {
    const result = triageJob(completed({
      mFidelity: {
        tables: [{
          tableName: "A",
          fidelity: "placeholder",
          sourceKind: "oracle",
          reason: "sql_projection_expression_unsupported:oracle",
        }],
        dataSources: [],
        counts: { real: 0, placeholder: 1, manualReview: 0 },
        requiresManualReview: true,
      },
    }));
    expect(result.verdict).not.toBe("auto_ready");
    expect(result.reasons.join(" ")).toContain("manual");
  });

  it("never marks nested preceding projection loss auto_ready", () => {
    const result = triageJob(completed({
      mFidelity: {
        tables: [{
          tableName: "Final",
          fidelity: "placeholder",
          sourceKind: "csv",
          reason: "nested_preceding_load_unsupported:layer_1:qlik_projection_expression_unsupported:Added",
        }],
        dataSources: [],
        counts: { real: 0, placeholder: 1, manualReview: 0 },
        requiresManualReview: true,
      },
    }));
    expect(result.verdict).not.toBe("auto_ready");
    expect(result.reasons.join(" ")).toContain("manual");
  });

  it("never marks an external-query self reference auto_ready", () => {
    const result = triageJob(completed({
      mFidelity: {
        tables: [{
          tableName: "Combined",
          fidelity: "placeholder",
          sourceKind: "csv",
          reason: "concatenate_external_query_self_reference",
        }],
        dataSources: [],
        counts: { real: 0, placeholder: 1, manualReview: 0 },
        requiresManualReview: true,
      },
    }));
    expect(result.verdict).not.toBe("auto_ready");
  });

  it("uses fidelity alone to block unmaterialized implicit concatenation", () => {
    const result = triageJob(completed({
      summary: { warningsCount: 0, errorsCount: 0 },
      relationshipDiagnostics: undefined,
      mFidelity: {
        tables: [{
          tableName: "B",
          fidelity: "placeholder",
          sourceKind: "csv",
          reason: "implicit_concatenation_unmaterialized",
        }],
        dataSources: [],
        counts: { real: 1, placeholder: 1, manualReview: 0 },
        requiresManualReview: true,
      },
    }));
    expect(result.verdict).toBe("needs_review");
    expect(result.reasons.join(" ")).toContain("manual");
  });
  it("marks a clean completed job auto_ready with no reasons", () => {
    const r = triageJob(
      completed({
        expressionFidelity: { total: 12, autoTranslated: 12, flagged: 0, flaggedReasons: {} },
        visualSummary: { counts: { translated: 8, placeholder: 0, total: 8 }, outcomes: [] },
        mFidelity: { tables: [], dataSources: [], counts: { real: 3, placeholder: 0 } },
      }),
    );
    expect(r.verdict).toBe("auto_ready");
    expect(r.reasons).toEqual([]);
  });

  it("flags jobs with expressions needing rewrite", () => {
    const r = triageJob(
      completed({ expressionFidelity: { total: 12, autoTranslated: 9, flagged: 3, flaggedReasons: {} } }),
    );
    expect(r.verdict).toBe("needs_review");
    expect(r.signals.expressionsFlagged).toBe(3);
    expect(r.reasons[0]).toContain("3 expressions need manual rewrite");
  });

  it("flags placeholder visuals", () => {
    const r = triageJob(
      completed({ visualSummary: { counts: { translated: 5, placeholder: 1, total: 6 }, outcomes: [] } }),
    );
    expect(r.verdict).toBe("needs_review");
    expect(r.signals.visualsPlaceholder).toBe(1);
    expect(r.reasons[0]).toContain("1 visual fell back");
  });

  it("demotes auto_ready when visuals are translated but backed by BLANK() fallback measures", () => {
    const r = triageJob(
      completed({
        // Layout mapped cleanly (no placeholder visuals) yet a measure fell back.
        visualSummary: {
          counts: { translated: 6, placeholder: 0, total: 6 },
          outcomes: [],
          fallbackMeasureCount: 2,
        },
      }),
    );
    expect(r.verdict).toBe("needs_review");
    expect(r.signals.visualsFallbackMeasures).toBe(2);
    expect(r.reasons[0]).toContain("2 visual measures are untranslated placeholders");
  });

  it("routes a pure-QVD structure-only conversion (zero warnings, placeholder M) to needs_review", () => {
    // #311 — bare .qvd uploads land with warningsCount 0; the mFidelity
    // placeholder (structure only, no data rows) must still block auto_ready.
    const r = triageJob(
      completed({
        expressionFidelity: { total: 0, autoTranslated: 0, flagged: 0, flaggedReasons: {} },
        mFidelity: {
          tables: [
            {
              tableName: "EncounterFacts",
              sourceKind: "qvd",
              fidelity: "placeholder",
              reason: "qvd_requires_upstream_conversion",
            },
          ],
          dataSources: [
            {
              name: "encounter_facts.qvd",
              type: "qvd_file",
              kind: "qvd",
              requiresManualCompletion: true,
            },
          ],
          counts: { real: 0, placeholder: 1 },
        },
      }),
    );
    expect(r.verdict).toBe("needs_review");
    expect(r.signals.dataSourcesManual).toBe(1);
    expect(r.reasons.join(" ")).toMatch(/manual/i);
  });

  it("flags data sources needing manual completion via the per-source flag", () => {
    const r = triageJob(
      completed({
        mFidelity: {
          tables: [],
          dataSources: [
            { name: "a", type: "t", kind: "resident", requiresManualCompletion: true },
            { name: "b", type: "t", kind: "sql", requiresManualCompletion: false },
          ],
          counts: { real: 1, placeholder: 0 },
        },
      }),
    );
    expect(r.verdict).toBe("needs_review");
    expect(r.signals.dataSourcesManual).toBe(1);
    expect(r.reasons[0]).toContain("1 data source");
  });

  it("falls back to placeholder table count when the per-source flag is absent", () => {
    const r = triageJob(
      completed({
        mFidelity: { tables: [], dataSources: [], counts: { real: 1, placeholder: 2 } },
      }),
    );
    expect(r.signals.dataSourcesManual).toBe(2);
    expect(r.verdict).toBe("needs_review");
  });

  it("flags hard conversion errors", () => {
    const r = triageJob(
      completed({
        summary: { totalFields: 1, convertedFields: 1, warningsCount: 0, errorsCount: 4, recordsProcessed: 1 },
      }),
    );
    expect(r.signals.errors).toBe(4);
    expect(r.verdict).toBe("needs_review");
  });

  it("demotes fields whose Text emission is only an unknown-type fallback", () => {
    const r = triageJob(completed({
      dataTypeMapping: [{
        sourceField: "Opaque",
        sourceType: "VENDOR_BINARY",
        targetField: "Opaque",
        targetType: "Text",
        sourceTypeMapping: {
          rawSourceType: "VENDOR_BINARY",
          canonicalType: "TEXT",
          physicalPowerBIType: "Text",
          status: "unknown",
          reason: "unrecognized_source_type",
        },
      }],
    }));
    expect(r.signals.sourceTypesUnknown).toBe(1);
    expect(r.verdict).toBe("needs_review");
    expect(r.reasons[0]).toContain("emitted as Text for safety");
  });

  it("uses authoritative diagnostics even when the summary warning tally is stale", () => {
    const r = triageJob(completed({
      summary: {
        totalFields: 1,
        convertedFields: 1,
        warningsCount: 0,
        errorsCount: 0,
        recordsProcessed: 1,
      },
      sourceTypeDiagnostics: {
        unknownCount: 1,
        entries: [{
          field: "Opaque",
          rawSourceType: null,
          reason: "missing_source_type_without_inferential_tags",
          physicalFallback: "Text",
          requiresManualReview: true,
        }],
        truncated: false,
      },
    }));
    expect(r.signals.sourceTypesUnknown).toBe(1);
    expect(r.verdict).toBe("needs_review");
  });

  it("keeps old reports without source-type evidence compatible", () => {
    const r = triageJob(completed({
      dataTypeMapping: [{
        sourceField: "Legacy",
        sourceType: "TEXT",
        targetField: "Legacy",
        targetType: "Text",
      }],
    }));
    expect(r.signals.sourceTypesUnknown).toBe(0);
    expect(r.verdict).toBe("auto_ready");
  });

  it("accumulates multiple reasons", () => {
    const r = triageJob(
      completed({
        expressionFidelity: { total: 5, autoTranslated: 3, flagged: 2, flaggedReasons: {} },
        visualSummary: { counts: { translated: 1, placeholder: 3, total: 4 }, outcomes: [] },
      }),
    );
    expect(r.reasons).toHaveLength(2);
  });

  it("returns not_ready for in-flight jobs", () => {
    expect(triageJob({ status: "processing", conversionReport: null }).verdict).toBe("not_ready");
    expect(triageJob({ status: "pending", conversionReport: null }).verdict).toBe("not_ready");
  });

  it("returns not_ready with a failure reason for failed jobs", () => {
    const r = triageJob({ status: "failed", conversionReport: null });
    expect(r.verdict).toBe("not_ready");
    expect(r.reasons[0]).toContain("failed");
  });

  it("never claims auto_ready for a completed job with no report", () => {
    const r = triageJob({ status: "completed", conversionReport: null });
    expect(r.verdict).toBe("needs_review");
  });
});

describe("summarizeTriage", () => {
  it("rolls a fleet into counts + auto-ready percentage", () => {
    const jobs: TriageableJob[] = [
      completed({ expressionFidelity: { total: 1, autoTranslated: 1, flagged: 0, flaggedReasons: {} } }),
      completed({ expressionFidelity: { total: 1, autoTranslated: 1, flagged: 0, flaggedReasons: {} } }),
      completed({ expressionFidelity: { total: 2, autoTranslated: 1, flagged: 1, flaggedReasons: {} } }),
      { status: "pending", conversionReport: null },
    ];
    const s = summarizeTriage(jobs);
    expect(s.total).toBe(4);
    expect(s.completed).toBe(3);
    expect(s.autoReady).toBe(2);
    expect(s.needsReview).toBe(1);
    expect(s.notReady).toBe(1);
    expect(s.autoReadyPercent).toBe(67);
  });

  it("reports 0% auto-ready when nothing is completed", () => {
    const s = summarizeTriage([{ status: "pending", conversionReport: null }]);
    expect(s.autoReadyPercent).toBe(0);
    expect(s.completed).toBe(0);
  });
});

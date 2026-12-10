/**
 * Task #55 — unit tests for the AI expression fixer service.
 */
import { describe, it, expect, vi } from "vitest";
import {
  validateProposedDax,
  buildPrompts,
  parseAiResponse,
  selectFlaggedExpressions,
  buildContext,
  generateSuggestionsForJob,
} from "./aiExpressionFixer";
import type { ConversionJob, Expression, DataMapping } from "@shared/schema";

describe("validateProposedDax", () => {
  it("rejects empty", () => {
    expect(validateProposedDax("", "Sum(x)")).toBe("empty");
  });
  it("rejects unbalanced parens", () => {
    expect(validateProposedDax("SUM('T'[A])(", "Sum(A)")).toBe("unbalanced");
  });
  it("rejects unbalanced brackets", () => {
    expect(validateProposedDax("CALCULATE(SUM('T'[A])", "x")).toBe("unbalanced");
  });
  it("ignores brackets inside strings", () => {
    expect(validateProposedDax('IF([A] = "(", 1, 0)', "x")).toBeNull();
  });
  it("rejects model echoing the Qlik back", () => {
    expect(validateProposedDax("Sum(Sales)", "Sum(Sales)")).toBe("echoed_qlik");
  });
  it("rejects literal-only output", () => {
    expect(validateProposedDax("42", "Sum(x)")).toBe("no_dax_constructs");
  });
  it("accepts a normal DAX measure", () => {
    expect(validateProposedDax("CALCULATE(SUM('Sales'[Amount]))", "Sum(Amount)")).toBeNull();
  });
  it("rejects too-long output", () => {
    expect(validateProposedDax("X(" + "a".repeat(4100) + ")", "x")).toBe("too_long");
  });
});

describe("buildPrompts", () => {
  it("includes table name, fields, peer measures, and expressions", () => {
    const { system, user } = buildPrompts(
      {
        jobId: "j1",
        jobName: "Sales Cube",
        tableName: "Sales",
        fields: [{ name: "Amount", type: "numeric" }],
        peerMeasures: [{ name: "Total", dax: "SUM('Sales'[Amount])" }],
      },
      [{ name: "AvgAmount", qlik: "Avg(Amount)" }],
    );
    expect(system).toContain("DAX");
    expect(system).toContain("Sales");
    expect(user).toContain("[Amount] (numeric)");
    expect(user).toContain("Total := SUM('Sales'[Amount])");
    expect(user).toContain("name: AvgAmount");
    expect(user).toContain("qlik: Avg(Amount)");
  });
});

describe("parseAiResponse", () => {
  const batch = [
    { name: "A", qlik: "Sum(x)" },
    { name: "B", qlik: "Avg(y)" },
  ];

  it("parses JSONL output", () => {
    const raw = [
      '{"name":"A","dax":"SUM(\'T\'[x])","confidence":"high","reasoning":"direct"}',
      '{"name":"B","dax":"AVERAGE(\'T\'[y])","confidence":"medium","reasoning":""}',
    ].join("\n");
    const out = parseAiResponse(raw, batch);
    expect(out).toHaveLength(2);
    expect(out[0].name).toBe("A");
    expect(out[0].confidence).toBe("high");
    expect(out[0].validationError).toBeUndefined();
  });

  it("parses JSON array output", () => {
    const raw = JSON.stringify([
      { name: "A", dax: "SUM('T'[x])", confidence: "high", reasoning: "" },
    ]);
    const out = parseAiResponse(raw, batch);
    expect(out).toHaveLength(1);
  });

  it("strips ```json fences and numbered prefixes", () => {
    const raw = [
      "```json",
      '1. {"name":"A","dax":"SUM(\'T\'[x])","confidence":"low","reasoning":"x"}',
      "```",
    ].join("\n");
    const out = parseAiResponse(raw, batch);
    expect(out).toHaveLength(1);
    expect(out[0].confidence).toBe("low");
  });

  it("ignores items whose name is not in the batch", () => {
    const raw = '{"name":"Z","dax":"SUM(\'T\'[x])","confidence":"high","reasoning":""}';
    const out = parseAiResponse(raw, batch);
    expect(out).toHaveLength(0);
  });

  it("flags validation errors on the proposal", () => {
    const raw = '{"name":"A","dax":"Sum(x)","confidence":"high","reasoning":""}';
    const out = parseAiResponse(raw, batch);
    expect(out[0].validationError).toBe("echoed_qlik");
  });
});

describe("selectFlaggedExpressions", () => {
  const exprs = [
    { name: "Ok", daxExpression: "SUM(x)", translationStatus: "translated" },
    { name: "Empty", daxExpression: "", translationStatus: "translated" },
    { name: "NeedsReview", daxExpression: "x", translationStatus: "needs_review" },
    { name: "Manual", daxExpression: "x", translationStatus: "manual_required" },
    { name: "NotXl", daxExpression: "x", translationStatus: "not_translatable" },
  ] as Expression[];

  it("picks empty + non-translated rows", () => {
    const { flagged, truncated } = selectFlaggedExpressions(exprs, 10);
    expect(flagged.map((c) => c.name)).toEqual([
      "Empty", "NeedsReview", "Manual", "NotXl",
    ]);
    expect(truncated).toBe(false);
  });

  it("caps at the requested limit", () => {
    const { flagged, truncated } = selectFlaggedExpressions(exprs, 2);
    expect(flagged).toHaveLength(2);
    expect(truncated).toBe(true);
  });
});

describe("buildContext", () => {
  it("builds context from job, mappings, peer measures", () => {
    const job = {
      id: "j1", name: "Sales Cube",
      conversionReport: { qvdMetadata: { tableName: "Sales" } },
    } as unknown as ConversionJob;
    const mappings = [
      { sourceField: "Amount", sourceType: "numeric" },
    ] as DataMapping[];
    const exprs = [
      { name: "Total", daxExpression: "SUM('Sales'[Amount])",
        translationStatus: "translated", complexity: "low" },
    ] as Expression[];
    const ctx = buildContext(job, mappings, exprs);
    expect(ctx.tableName).toBe("Sales");
    expect(ctx.fields).toEqual([{ name: "Amount", type: "numeric" }]);
    expect(ctx.peerMeasures).toEqual([
      { name: "Total", dax: "SUM('Sales'[Amount])" },
    ]);
  });
});

describe("generateSuggestionsForJob", () => {
  function fakeStorage(overrides: Partial<any> = {}) {
    return {
      getConversionJob: vi.fn(async () => ({
        id: "j1", name: "Job",
        conversionReport: { qvdMetadata: { tableName: "T" } },
      })),
      getExpressionsByJob: vi.fn(async () => [
        { name: "BadExpr", qlikExpression: "Sum({<x={'a'}>}y)",
          daxExpression: "", translationStatus: "needs_review" } as Expression,
      ]),
      getDataMappings: vi.fn(async () => [
        { sourceField: "y", sourceType: "numeric" } as DataMapping,
      ]),
      bulkInsertAiDaxSuggestions: vi.fn(async (rows: any[]) =>
        rows.map((r, i) => ({ ...r, id: `s${i}`, status: "proposed",
          decidedBy: null, decidedAt: null, createdAt: new Date(),
          reasoning: r.reasoning ?? null, contextSnapshot: r.contextSnapshot ?? null,
          model: r.model ?? null }))),
      ...overrides,
    };
  }

  it("returns ai_not_configured when no key", async () => {
    const out = await generateSuggestionsForJob("j1", {
      isAiConfigured: () => false,
      storage: fakeStorage() as any,
    });
    expect(out.reason).toBe("ai_not_configured");
    expect(out.proposed).toEqual([]);
  });

  it("returns no_job for missing job", async () => {
    const out = await generateSuggestionsForJob("j1", {
      isAiConfigured: () => true,
      storage: { ...fakeStorage(), getConversionJob: vi.fn(async () => undefined) } as any,
    });
    expect(out.reason).toBe("no_job");
  });

  it("returns no_flagged when nothing to fix", async () => {
    const out = await generateSuggestionsForJob("j1", {
      isAiConfigured: () => true,
      storage: { ...fakeStorage(), getExpressionsByJob: vi.fn(async () => []) } as any,
    });
    expect(out.reason).toBe("no_flagged");
  });

  it("calls OpenAI, validates, persists", async () => {
    const callOpenAi = vi.fn(async () =>
      '{"name":"BadExpr","dax":"CALCULATE(SUM(\'T\'[y]), \'T\'[x] = \\"a\\")","confidence":"high","reasoning":"set analysis"}',
    );
    const s = fakeStorage();
    const out = await generateSuggestionsForJob("j1", {
      isAiConfigured: () => true,
      storage: s as any,
      callOpenAi,
      batchSize: 5,
    });
    expect(callOpenAi).toHaveBeenCalledTimes(1);
    expect(s.bulkInsertAiDaxSuggestions).toHaveBeenCalledTimes(1);
    expect(out.proposed).toHaveLength(1);
    expect(out.flaggedConsidered).toBe(1);
    expect(out.rejectedByValidation).toBe(0);
  });

  it("counts validation rejections without persisting them", async () => {
    const callOpenAi = vi.fn(async () =>
      '{"name":"BadExpr","dax":"42","confidence":"high","reasoning":""}',
    );
    const s = fakeStorage();
    const out = await generateSuggestionsForJob("j1", {
      isAiConfigured: () => true,
      storage: s as any,
      callOpenAi,
    });
    expect(out.rejectedByValidation).toBe(1);
    expect(out.proposed).toHaveLength(0);
    expect(s.bulkInsertAiDaxSuggestions).toHaveBeenCalledWith([]);
  });

  it("wraps OpenAI failures with batch context", async () => {
    const callOpenAi = vi.fn(async () => { throw new Error("rate limited"); });
    await expect(
      generateSuggestionsForJob("j1", {
        isAiConfigured: () => true,
        storage: fakeStorage() as any,
        callOpenAi,
      }),
    ).rejects.toThrow(/batch 1.*rate limited/);
  });
});

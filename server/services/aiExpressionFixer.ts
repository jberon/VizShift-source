/**
 * Task #55 — AI fixer for expressions still flagged after the legacy
 * translator + Task #54 pattern library have run.
 *
 * Pipeline:
 *   1. Pull the conversion job + its persisted expressions + data mappings.
 *   2. Filter to expressions whose translation needs analyst rework
 *      (`translationStatus === 'needs_review'` or empty DAX).
 *   3. Cap at `AI_FIXER_MAX_EXPRESSIONS_PER_JOB` (default 25) so a
 *      pathological 5,000-expression QVF can't run up an OpenAI bill.
 *   4. One OpenAI request per BATCH (default 10 expressions/batch),
 *      not one per expression — keeps token usage predictable and
 *      lets the model see peer expressions for context-aware naming.
 *   5. Local DAX validation: balanced brackets/parens, non-empty,
 *      doesn't accidentally include the Qlik original verbatim,
 *      contains at least one DAX function token.
 *   6. Persist via `storage.bulkInsertAiDaxSuggestions` (idempotent
 *      per (job, expression_name)).
 *
 * Caller (worker) wraps the whole entrypoint in try/catch so an OpenAI
 * outage cannot wedge the conversion's terminal state.
 */
import type {
  ConversionJob,
  ConversionReport,
  DataMapping,
  Expression,
  InsertAiDaxSuggestion,
  AiDaxSuggestion,
  AiSuggestionConfidence,
} from "@shared/schema";
import { storage } from "../storage";
import { getOpenAi, isAiConfigured, runChatCompletion } from "./openaiClient";

export const AI_FIXER_DEFAULT_MAX = 25;
export const AI_FIXER_DEFAULT_BATCH_SIZE = 10;
export const AI_FIXER_DEFAULT_MODEL = "gpt-4.1-mini";

export interface FixerCandidate {
  name: string;
  qlik: string;
}

export interface FixerContext {
  jobId: string;
  jobName: string;
  tableName: string | null;
  fields: Array<{ name: string; type: string }>;
  peerMeasures: Array<{ name: string; dax: string }>;
}

export interface FixerProposal {
  name: string;
  qlik: string;
  proposedDax: string;
  confidence: AiSuggestionConfidence;
  reasoning: string;
  validationError?: string;
}

export interface GenerateResult {
  proposed: AiDaxSuggestion[];
  skippedExisting: number;
  flaggedConsidered: number;
  rejectedByValidation: number;
  truncated: boolean;
  reason?: "no_flagged" | "ai_not_configured" | "no_job";
}

/**
 * Reads `process.env.AI_FIXER_MAX_EXPRESSIONS_PER_JOB` lazily so test
 * setup can flip it without re-importing. Clamps to [1, 200] so a
 * mistyped env value can never push us into "free for all" territory.
 */
function readMaxPerJob(): number {
  const raw = Number.parseInt(
    String(process.env.AI_FIXER_MAX_EXPRESSIONS_PER_JOB ?? ""),
    10,
  );
  if (!Number.isFinite(raw)) return AI_FIXER_DEFAULT_MAX;
  return Math.max(1, Math.min(200, raw));
}

function readBatchSize(): number {
  const raw = Number.parseInt(
    String(process.env.AI_FIXER_BATCH_SIZE ?? ""),
    10,
  );
  if (!Number.isFinite(raw)) return AI_FIXER_DEFAULT_BATCH_SIZE;
  return Math.max(1, Math.min(50, raw));
}

/**
 * Local DAX sanity check. Cheap, conservative — better to reject a
 * legitimately-fancy proposal than to surface an unbalanced one to an
 * analyst and erode trust.
 *
 * Returns null when valid; an error string otherwise.
 */
export function validateProposedDax(
  proposed: string,
  qlik: string,
): string | null {
  const dax = proposed.trim();
  if (!dax) return "empty";
  if (dax.length > 4000) return "too_long";
  // Bracket / paren balance.
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  let inString = false;
  for (const c of dax) {
    if (c === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (c === "(") parens++;
    else if (c === ")") parens--;
    else if (c === "[") brackets++;
    else if (c === "]") brackets--;
    else if (c === "{") braces++;
    else if (c === "}") braces--;
    if (parens < 0 || brackets < 0 || braces < 0) return "unbalanced";
  }
  if (parens !== 0 || brackets !== 0 || braces !== 0) return "unbalanced";
  if (inString) return "unterminated_string";
  // Reject the trivial "model echoed Qlik back" failure mode.
  if (dax === qlik.trim()) return "echoed_qlik";
  // Require at least one DAX function or operator that wouldn't appear
  // in a Qlik expression by itself. Generous regex: any uppercase word
  // followed by `(` (DAX functions) OR a `:=` measure assignment OR a
  // bracketed [Table] reference. This catches the pathological case
  // where the model returns just a literal or just a column name.
  if (
    !/[A-Z][A-Z0-9_.]*\s*\(/.test(dax) &&
    !/'[^']+'\[[^\]]+\]/.test(dax) &&
    !/\[[^\]]+\]/.test(dax)
  ) {
    return "no_dax_constructs";
  }
  return null;
}

/**
 * Build the system + user prompts. Exported for test coverage of the
 * prompt shape (we want to know if it ever silently changes).
 */
export function buildPrompts(
  ctx: FixerContext,
  batch: FixerCandidate[],
): { system: string; user: string } {
  const fieldList = ctx.fields
    .slice(0, 80)
    .map((f) => `  - [${f.name}] (${f.type})`)
    .join("\n");
  const peerList = ctx.peerMeasures
    .slice(0, 20)
    .map((m) => `  - ${m.name} := ${m.dax}`)
    .join("\n");
  const exprList = batch
    .map(
      (c, i) => `${i + 1}. name: ${c.name}\n   qlik: ${c.qlik.replace(/\n/g, " ")}`,
    )
    .join("\n\n");
  const system = `You are a senior Power BI consultant translating Qlik Sense expressions into DAX measures for a healthcare analytics migration. You will be given:
  * The source table name and field schema
  * Peer measures already translated (for naming consistency)
  * A list of Qlik expressions the deterministic translator could not handle

For EACH expression you must reply with a strict JSON object on its own line (one per expression in the same order). Schema:
{
  "name": "<the same name we sent you>",
  "dax": "<the proposed DAX measure body — NO 'name :=' prefix, just the expression>",
  "confidence": "high" | "medium" | "low",
  "reasoning": "<one short sentence: how you handled it / what assumptions you made>"
}

Hard rules:
  * Reference fields with full table qualification: '${ctx.tableName ?? "Table"}'[FieldName]
  * Use SUMX/CALCULATE/FILTER for Set Analysis. Use SAMEPERIODLASTYEAR/DATEADD for time intelligence.
  * If the Qlik expression is genuinely irreducible (e.g. needs visualization context the data model doesn't carry), set confidence=low and explain in reasoning.
  * Output ONLY the JSON lines. No markdown, no commentary, no code fences.`;
  const user = `Source table: ${ctx.tableName ?? "Unknown"}
Job: ${ctx.jobName}

Available fields:
${fieldList || "  (no field schema available)"}

Peer measures (for naming consistency):
${peerList || "  (no peer measures yet)"}

Translate these Qlik expressions to DAX:

${exprList}`;
  return { system, user };
}

/**
 * Parse the AI's "one JSON object per line" response into proposals.
 * Forgiving: skips blank lines, ```fences, leading "1." numbering.
 * If the model returned a single JSON array we accept that too.
 */
export function parseAiResponse(
  raw: string,
  batch: FixerCandidate[],
): FixerProposal[] {
  const text = raw.trim();
  const items: any[] = [];
  // Try array form first.
  const arrayMatch = text.match(/^\s*\[[\s\S]*\]\s*$/);
  if (arrayMatch) {
    try {
      const arr = JSON.parse(text);
      if (Array.isArray(arr)) items.push(...arr);
    } catch {
      // fall through to per-line
    }
  }
  if (items.length === 0) {
    for (const lineRaw of text.split(/\r?\n/)) {
      const line = lineRaw
        .replace(/^```(?:json)?/i, "")
        .replace(/```$/, "")
        .replace(/^\s*\d+[.)]\s*/, "")
        .trim();
      if (!line || !line.startsWith("{")) continue;
      try {
        items.push(JSON.parse(line));
      } catch {
        // ignore malformed line
      }
    }
  }
  const byName = new Map<string, FixerCandidate>();
  for (const c of batch) byName.set(c.name, c);

  const proposals: FixerProposal[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const name = String(item.name ?? "").trim();
    const dax = String(item.dax ?? "").trim();
    const candidate = byName.get(name);
    if (!candidate || !dax) continue;
    const confRaw = String(item.confidence ?? "medium").toLowerCase();
    const confidence: AiSuggestionConfidence =
      confRaw === "high" || confRaw === "low" ? confRaw : "medium";
    const reasoning = String(item.reasoning ?? "").trim();
    const validationError = validateProposedDax(dax, candidate.qlik) ?? undefined;
    proposals.push({
      name,
      qlik: candidate.qlik,
      proposedDax: dax,
      confidence,
      reasoning,
      ...(validationError ? { validationError } : {}),
    });
  }
  return proposals;
}

/**
 * Pick the flagged expressions for a job. An expression is "flagged"
 * if its persisted `translationStatus` is `needs_review` /
 * `manual_required` / `not_translatable`, OR if its `daxExpression`
 * is empty/null. Empty DAX is the placeholder shape the worker uses
 * when low-confidence translations get blanked.
 */
export function selectFlaggedExpressions(
  expressions: Expression[],
  cap: number,
): { flagged: FixerCandidate[]; truncated: boolean } {
  const flagged = expressions
    .filter(
      (e) =>
        !e.daxExpression ||
        e.daxExpression.trim() === "" ||
        e.translationStatus === "needs_review" ||
        e.translationStatus === "manual_required" ||
        e.translationStatus === "not_translatable",
    )
    .map<FixerCandidate>((e) => ({ name: e.name, qlik: e.qlikExpression }));
  const truncated = flagged.length > cap;
  return { flagged: flagged.slice(0, cap), truncated };
}

/** Build the per-job context (table name, field schema, peer measures). */
export function buildContext(
  job: ConversionJob,
  mappings: DataMapping[],
  expressions: Expression[],
): FixerContext {
  const report = (job.conversionReport ?? null) as ConversionReport | null;
  const tableName = report?.qvdMetadata?.tableName ?? null;
  const fields = mappings.map((m) => ({ name: m.sourceField, type: m.sourceType }));
  const peerMeasures = expressions
    .filter(
      (e) =>
        e.daxExpression &&
        e.daxExpression.trim() !== "" &&
        (e.translationStatus === "translated" || e.complexity === "high"),
    )
    .slice(0, 20)
    .map((e) => ({ name: e.name, dax: e.daxExpression as string }));
  return {
    jobId: job.id,
    jobName: job.name,
    tableName,
    fields,
    peerMeasures,
  };
}

/**
 * Main entrypoint. Caller (worker) wraps in try/catch.
 *
 * `deps` is injected for tests so we don't have to mock the singleton
 * `storage` or fire a real OpenAI request.
 */
export async function generateSuggestionsForJob(
  jobId: string,
  deps?: {
    storage?: typeof storage;
    isAiConfigured?: () => boolean;
    callOpenAi?: (
      system: string,
      user: string,
      model: string,
      jobId?: string,
    ) => Promise<string>;
    maxPerJob?: number;
    batchSize?: number;
    model?: string;
    persistCandidates?: (
      candidates: InsertAiDaxSuggestion[],
    ) => Promise<AiDaxSuggestion[]>;
  },
): Promise<GenerateResult> {
  const s = deps?.storage ?? storage;
  const cfgCheck = deps?.isAiConfigured ?? isAiConfigured;
  const callAi = deps?.callOpenAi ?? defaultCallOpenAi;
  const maxPerJob = deps?.maxPerJob ?? readMaxPerJob();
  const batchSize = deps?.batchSize ?? readBatchSize();
  const model = deps?.model ?? AI_FIXER_DEFAULT_MODEL;

  if (!cfgCheck()) {
    return {
      proposed: [],
      skippedExisting: 0,
      flaggedConsidered: 0,
      rejectedByValidation: 0,
      truncated: false,
      reason: "ai_not_configured",
    };
  }

  const job = await s.getConversionJob(jobId);
  if (!job) {
    return {
      proposed: [],
      skippedExisting: 0,
      flaggedConsidered: 0,
      rejectedByValidation: 0,
      truncated: false,
      reason: "no_job",
    };
  }

  const expressions = await s.getExpressionsByJob(jobId);
  const { flagged, truncated } = selectFlaggedExpressions(expressions, maxPerJob);
  if (flagged.length === 0) {
    return {
      proposed: [],
      skippedExisting: 0,
      flaggedConsidered: 0,
      rejectedByValidation: 0,
      truncated: false,
      reason: "no_flagged",
    };
  }

  const mappings = await s.getDataMappings(jobId);
  const ctx = buildContext(job, mappings, expressions);

  const candidates: InsertAiDaxSuggestion[] = [];
  let rejectedByValidation = 0;
  for (let i = 0; i < flagged.length; i += batchSize) {
    const batch = flagged.slice(i, i + batchSize);
    const { system, user } = buildPrompts(ctx, batch);
    let raw: string;
    try {
      raw = await callAi(system, user, model, jobId);
    } catch (err) {
      // OpenAI failed (rate limit, network, model deprecated). Per the
      // best-effort contract the caller's try/catch will swallow this;
      // surface it as a thrown so the worker logs the underlying error
      // instead of silently producing zero proposals.
      throw new Error(
        `OpenAI call failed for batch ${i / batchSize + 1}: ${(err as Error).message}`,
      );
    }
    const proposals = parseAiResponse(raw, batch);
    for (const p of proposals) {
      if (p.validationError) {
        rejectedByValidation++;
        continue;
      }
      candidates.push({
        jobId,
        expressionName: p.name,
        qlikExpression: p.qlik,
        proposedDax: p.proposedDax,
        confidence: p.confidence,
        reasoning: p.reasoning || null,
        contextSnapshot: {
          table: ctx.tableName,
          fieldCount: ctx.fields.length,
          peerCount: ctx.peerMeasures.length,
          // Persist the actual schema + peer-measure names the model
          // saw so analysts reviewing the suggestion can audit what
          // shaped the proposal (cap to keep audit-row size bounded).
          fields: ctx.fields.slice(0, 50),
          peerMeasures: ctx.peerMeasures
            .slice(0, 20)
            .map((p) => ({ name: p.name })),
        },
        model,
      });
    }
  }

  const inserted = deps?.persistCandidates
    ? await deps.persistCandidates(candidates)
    : await s.bulkInsertAiDaxSuggestions(candidates);
  return {
    proposed: inserted,
    skippedExisting: candidates.length - inserted.length,
    flaggedConsidered: flagged.length,
    rejectedByValidation,
    truncated,
  };
}

function readBatchTimeoutMs(): number {
  const raw = Number(process.env.AI_FIXER_BATCH_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw <= 0) return 30_000;
  return Math.min(Math.max(raw, 5_000), 120_000);
}

async function defaultCallOpenAi(
  system: string,
  user: string,
  model: string,
  jobId?: string,
): Promise<string> {
  const timeoutMs = readBatchTimeoutMs();
  // Task #75 — route through the PHI chokepoint. On policy=block
  // this throws PhiBlockedError; the worker's try/catch surfaces it
  // as a job-level error with the matched class names in the
  // terminal_reason payload (no PHI substrings).
  // Task #136 (review-fix) — resolve the job's department for per-org
  // AI attribution. Best-effort: a missing job id (or DB hiccup)
  // falls back to "unassigned" via the metering normalizer; AI work
  // must NEVER be blocked just because we can't read the job row.
  let orgId: string | null = null;
  if (jobId) {
    try {
      const { storage } = await import("../storage");
      orgId = (await storage.getConversionJob(jobId))?.department ?? null;
    } catch {
      orgId = null;
    }
  }
  return await runChatCompletion(
    {
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      max_completion_tokens: 2048,
      temperature: 0.2,
    },
    { caller: "aiExpressionFixer", jobId: jobId ?? null, orgId },
    { timeout: timeoutMs, maxRetries: 1 },
  );
}

/**
 * Bulk-import for the QVD source registry.
 *
 * Two-phase: parse + dry-run produces a `{create, update, skip}` plan
 * that the route returns to the admin for review, then a `?confirm=true`
 * call re-runs the same logic and commits inside one DB transaction
 * (handled by `bulkUpsertQvdRegistry` in the storage layer).
 *
 * The CSV parser is a tiny RFC 4180 implementation (quoted fields,
 * doubled-quote escapes, CRLF/LF tolerant). We don't pull in an external
 * parser because the format is simple, the input is operator-supplied,
 * and we control the header set.
 *
 * Header columns (case-insensitive, exactly these names):
 *   filename_pattern,upstream_kind,server,database,schema,table,
 *   query,dsn,file_path,tns_name,notes
 */
import {
  qvdRegistryInsertSchema,
  validateUpstreamConfig,
  type QvdUpstreamConfig,
  type QvdUpstreamKind,
} from "./qvdRegistry";
import type { QvdRegistryEntry, InsertQvdRegistryEntry } from "@shared/schema";
import { csvField } from "@shared/csv";

export const CSV_HEADERS = [
  "filename_pattern",
  "upstream_kind",
  "server",
  "database",
  "schema",
  "table",
  "query",
  "dsn",
  "file_path",
  "tns_name",
  "notes",
] as const;

export type CsvHeader = (typeof CSV_HEADERS)[number];

/** RFC 4180 CSV parser — handles quoted fields, escaped quotes, CRLF/LF. */
export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  // Strip leading BOM if present.
  if (input.charCodeAt(0) === 0xfeff) input = input.slice(1);

  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (inQuotes) {
      if (c === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += c;
      }
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      continue;
    }
    if (c === ",") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (c === "\r") continue;
    if (c === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    cell += c;
  }
  // Trailing cell / row (no final newline).
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  // Drop fully-empty trailing rows produced by trailing whitespace.
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c.trim() === "")) {
    rows.pop();
  }
  return rows;
}

export function templateCsv(): string {
  return (
    CSV_HEADERS.join(",") +
    "\n" +
    [
      "Sales_*.qvd",
      "sql_server",
      "warehouse.example.com",
      "EDW",
      "dbo",
      "fact_sales",
      "",
      "",
      "",
      "",
      "Auto-bind all Sales_*.qvd to the warehouse fact table",
    ]
      .map(csvField)
      .join(",") +
    "\n"
  );
}

export type ImportPlanRow = {
  /** 1-based row number in the source CSV (header is row 1). */
  rowNumber: number;
  payload: InsertQvdRegistryEntry;
  /** Existing entry id when this is an update. */
  existingId?: string;
};

export type ImportPlanSkip = {
  rowNumber: number;
  pattern: string | null;
  reason: string;
};

export type ImportPlan = {
  create: ImportPlanRow[];
  update: ImportPlanRow[];
  skip: ImportPlanSkip[];
};

/**
 * Build a dry-run plan from a parsed CSV body. Matches existing entries
 * by case-insensitive `filename_pattern`. Re-runnable: callers pass the
 * same bytes for dry-run and commit.
 */
export function buildImportPlan(
  csvText: string,
  existing: QvdRegistryEntry[],
): ImportPlan {
  const plan: ImportPlan = { create: [], update: [], skip: [] };
  const rows = parseCsv(csvText);
  if (rows.length === 0) {
    plan.skip.push({ rowNumber: 0, pattern: null, reason: "CSV is empty" });
    return plan;
  }
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const headerSet = new Set(header);
  for (const required of ["filename_pattern", "upstream_kind"]) {
    if (!headerSet.has(required)) {
      plan.skip.push({
        rowNumber: 1,
        pattern: null,
        reason: `Missing required column '${required}'. Expected headers: ${CSV_HEADERS.join(", ")}`,
      });
      return plan;
    }
  }
  const colIndex = new Map<string, number>();
  for (const h of CSV_HEADERS) {
    const idx = header.indexOf(h);
    if (idx >= 0) colIndex.set(h, idx);
  }

  // Pattern → existing entry, case-insensitive. Task #417: restricted to
  // UNPINNED entries — CSV rows carry no pin columns, so letting them
  // "update" a dir/fingerprint-pinned mapping would silently overwrite an
  // origin-specific decision an admin made to resolve a name collision.
  // A row whose pattern matches only pinned entries becomes a CREATE of a
  // new unpinned mapping (the composite unique index allows coexistence).
  const byPattern = new Map<string, QvdRegistryEntry>();
  for (const e of existing) {
    if (e.sourceDirPath || e.contentSha256) continue;
    byPattern.set(e.filenamePattern.toLowerCase(), e);
  }

  // Track pattern duplicates within the file itself.
  const seenInFile = new Map<string, number>();

  for (let r = 1; r < rows.length; r++) {
    const rowNumber = r + 1; // 1-based, header is row 1
    const raw = rows[r];
    if (raw.every((c) => c.trim() === "")) continue;

    const get = (h: CsvHeader): string => {
      const i = colIndex.get(h);
      if (i === undefined || i >= raw.length) return "";
      return (raw[i] ?? "").trim();
    };

    const filenamePattern = get("filename_pattern");
    if (!filenamePattern) {
      plan.skip.push({
        rowNumber,
        pattern: null,
        reason: "filename_pattern is required",
      });
      continue;
    }

    const upstreamKind = get("upstream_kind") as QvdUpstreamKind;
    const cfg: QvdUpstreamConfig = {};
    // `rest` rows are DELIBERATELY not importable here (Task #468): the CSV
    // format has no url/header-names columns, so a rest row fails below in
    // validateUpstreamConfig with an actionable "rest requires 'url'" skip
    // reason. Create rest mappings in the UI or via the API, where the URL
    // shape and names-only header rules are enforced properly.
    // (string-valued keys only — collection/boolean REST options have no CSV
    // columns, so excluding them keeps the indexed write type-safe.)
    const fields: Array<[
      CsvHeader,
      Exclude<keyof QvdUpstreamConfig, "headerNames" | "addMissingAsNull">
    ]> = [
      ["server", "server"],
      ["database", "database"],
      ["schema", "schema"],
      ["table", "table"],
      ["query", "query"],
      ["dsn", "dsn"],
      ["file_path", "filePath"],
      ["tns_name", "tnsName"],
    ];
    for (const [csvKey, cfgKey] of fields) {
      const v = get(csvKey);
      if (v) cfg[cfgKey] = v;
    }
    const notesRaw = get("notes");

    const candidate = {
      filenamePattern,
      upstreamKind,
      upstreamConfig: cfg,
      notes: notesRaw ? notesRaw : null,
    };

    const parsed = qvdRegistryInsertSchema.safeParse(candidate);
    if (!parsed.success) {
      plan.skip.push({
        rowNumber,
        pattern: filenamePattern,
        reason: parsed.error.issues[0]?.message ?? "invalid row",
      });
      continue;
    }
    const cfgCheck = validateUpstreamConfig(
      parsed.data.upstreamKind,
      parsed.data.upstreamConfig,
    );
    if (!cfgCheck.ok) {
      plan.skip.push({ rowNumber, pattern: filenamePattern, reason: cfgCheck.error });
      continue;
    }

    const key = parsed.data.filenamePattern.toLowerCase();
    const dupRow = seenInFile.get(key);
    if (dupRow !== undefined) {
      plan.skip.push({
        rowNumber,
        pattern: filenamePattern,
        reason: `Duplicate of row ${dupRow} — same pattern appears earlier in the file`,
      });
      continue;
    }
    seenInFile.set(key, rowNumber);

    const existingEntry = byPattern.get(key);
    if (existingEntry) {
      plan.update.push({
        rowNumber,
        payload: parsed.data,
        existingId: existingEntry.id,
      });
    } else {
      plan.create.push({ rowNumber, payload: parsed.data });
    }
  }
  return plan;
}

/**
 * PBIX schema-drift monitor (Task #253).
 *
 * =====================================================================
 * SCOPE CAVEAT — read before trusting this.
 * =====================================================================
 * This monitor detects **self-regression**: an unintended change to the
 * structure that *our own* legacy writer (`writers/legacyWriter.ts`)
 * emits. It does NOT — and cannot — detect real Microsoft PBIX-format
 * drift, because there is no authoritative machine-readable PBIX schema
 * to diff against; the format is only documented informally. The golden
 * descriptor below is a snapshot of what the legacy writer emits today,
 * pinned so a future refactor that silently drops a required part,
 * renames a `DataModelSchema` key, or bumps the `Version` string trips a
 * CI failure and forces the author to consciously update the descriptor
 * (and, ideally, re-verify against Power BI Desktop).
 *
 * It is NOT on the conversion hot path. It is exercised by
 * `schemaDrift.test.ts` and wired into `scripts/preflight.ts` as the
 * `pbix-schema-drift` check, both of which build a tiny fixture PBIX via
 * the legacy writer and assert zero drift.
 */
import JSZip from "jszip";
import { PBIX_VERSION, MIN_COMPAT_LEVEL } from "./writers/legacyWriter";
import type { IrPbix } from "./ir";

/**
 * The OPC parts every legacy-writer PBIX must contain. Order-independent;
 * a missing part is drift.
 */
export const GOLDEN_PBIX_PARTS = [
  "[Content_Types].xml",
  "DataModelSchema",
  "DiagramLayout",
  "Report/Layout",
  "Settings",
  "Metadata",
  "Version",
] as const;

/**
 * Top-level `DataModelSchema` keys and the `model` sub-shape the writer
 * always emits. `relationships` / `expressions` are intentionally
 * OMITTED here because the writer only emits them when non-empty — they
 * are optional and not part of the required manifest.
 */
export const GOLDEN_DMS_MANIFEST = {
  topLevelKeys: ["name", "compatibilityLevel", "model"] as const,
  modelKeys: ["culture", "tables"] as const,
  tableKeys: ["name", "columns", "partitions"] as const,
} as const;

export interface SchemaDriftResult {
  ok: boolean;
  /** Human-readable drift descriptions; empty ⇒ no drift. */
  drift: string[];
}

/**
 * A minimal, always-valid IR the drift monitor + preflight can feed to
 * the legacy writer to produce a fixture PBIX. Kept here (not in a test
 * file) so preflight — which is not a test — can reuse it.
 */
export function buildDriftProbeIr(): IrPbix {
  return {
    name: "SchemaDriftProbe",
    compatibilityLevel: MIN_COMPAT_LEVEL,
    version: PBIX_VERSION,
    model: {
      culture: "en-US",
      tables: [
        {
          name: "Fact",
          columns: [{ name: "Value", dataType: "int64", sourceColumn: "Value" }],
          partitions: [
            {
              name: "Fact-Partition",
              mode: "import",
              mExpression: 'let Source = #table({"Value"}, {{1}}) in Source',
            },
          ],
        },
      ],
    },
    report: {
      pages: [
        {
          name: "Page1",
          displayName: "Page 1",
          ordinal: 0,
          visualContainers: [],
          config: "{}",
        },
      ],
      config: "{}",
    },
  };
}

/**
 * Inspect a PBIX buffer emitted by the legacy writer and report any
 * drift from the golden descriptor. Never throws for a malformed buffer —
 * an unreadable zip is itself reported as drift.
 */
export async function detectPbixSchemaDrift(buf: Buffer): Promise<SchemaDriftResult> {
  const drift: string[] = [];

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch (err) {
    return { ok: false, drift: [`buffer is not a readable zip: ${(err as Error).message}`] };
  }

  // 1. Required parts present.
  for (const part of GOLDEN_PBIX_PARTS) {
    if (!zip.file(part)) drift.push(`missing required part: ${part}`);
  }

  // 2. Version part matches the pinned string.
  const versionFile = zip.file("Version");
  if (versionFile) {
    const version = (await versionFile.async("string")).trim();
    if (version !== PBIX_VERSION) {
      drift.push(`Version part is "${version}", expected pinned "${PBIX_VERSION}"`);
    }
  }

  // 3. DataModelSchema shape.
  const dmsFile = zip.file("DataModelSchema");
  if (dmsFile) {
    const raw = await dmsFile.async("string");
    let dms: Record<string, unknown>;
    try {
      dms = JSON.parse(raw) as Record<string, unknown>;
    } catch (err) {
      drift.push(`DataModelSchema is not valid JSON: ${(err as Error).message}`);
      return { ok: drift.length === 0, drift };
    }

    for (const key of GOLDEN_DMS_MANIFEST.topLevelKeys) {
      if (!(key in dms)) drift.push(`DataModelSchema missing top-level key: ${key}`);
    }

    const compat = dms.compatibilityLevel;
    if (typeof compat !== "number" || compat < MIN_COMPAT_LEVEL) {
      drift.push(
        `DataModelSchema.compatibilityLevel is ${String(compat)}, must be a number >= ${MIN_COMPAT_LEVEL}`,
      );
    }

    const model = dms.model as Record<string, unknown> | undefined;
    if (!model || typeof model !== "object") {
      drift.push("DataModelSchema.model is missing or not an object");
    } else {
      for (const key of GOLDEN_DMS_MANIFEST.modelKeys) {
        if (!(key in model)) drift.push(`DataModelSchema.model missing key: ${key}`);
      }
      const tables = model.tables;
      if (!Array.isArray(tables) || tables.length === 0) {
        drift.push("DataModelSchema.model.tables is missing, not an array, or empty");
      } else {
        tables.forEach((t, i) => {
          const tbl = t as Record<string, unknown>;
          for (const key of GOLDEN_DMS_MANIFEST.tableKeys) {
            if (!(key in tbl)) drift.push(`DataModelSchema.model.tables[${i}] missing key: ${key}`);
          }
        });
      }
    }
  }

  return { ok: drift.length === 0, drift };
}

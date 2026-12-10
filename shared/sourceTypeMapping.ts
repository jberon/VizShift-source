export type SourceTypeStatus = "known" | "inferred" | "unknown";

export type SourceTypeReason =
  | "text_only_content_tags"
  | "explicit_known_non_text_display_type"
  | "explicit_text_display_type"
  | "temporal_content_tags"
  | "numeric_content_tags"
  | "unrecognized_source_type"
  | "explicit_unknown_without_inferential_tags"
  | "missing_source_type_without_inferential_tags";

/**
 * The honest, persisted result of interpreting source type metadata.
 * `physicalPowerBIType` is always usable by the emitter; it must not be
 * mistaken for proof that an unknown source type was actually text.
 */
export interface SourceTypeMappingResult {
  rawSourceType: string | null;
  canonicalType: string;
  physicalPowerBIType: string;
  status: SourceTypeStatus;
  reason: SourceTypeReason;
}

export interface SourceTypeDiagnosticEntry {
  field: string;
  rawSourceType: string | null;
  reason: SourceTypeReason;
  physicalFallback: string;
  requiresManualReview: true;
}

export interface SourceTypeDiagnostics {
  unknownCount: number;
  entries: SourceTypeDiagnosticEntry[];
  truncated: boolean;
}

export interface ReportedDataTypeMapping {
  sourceField: string;
  sourceType: string;
  targetField: string;
  targetType: string;
  sourceTypeMapping: SourceTypeMappingResult;
}

export const MAX_SOURCE_TYPE_DIAGNOSTICS = 100;
export const MAX_SOURCE_TYPE_DIAGNOSTIC_TEXT = 256;

const KNOWN_TYPES: Record<string, { canonical: string; powerBI: string }> = {
  TEXT: { canonical: "TEXT", powerBI: "Text" },
  ASCII: { canonical: "TEXT", powerBI: "Text" },
  HIDDEN: { canonical: "TEXT", powerBI: "Text" },
  INTEGER: { canonical: "INTEGER", powerBI: "Int64" },
  REAL: { canonical: "DOUBLE", powerBI: "Double" },
  DOUBLE: { canonical: "DOUBLE", powerBI: "Double" },
  // The legacy parser canonicalized FIX to DOUBLE before the worker mapped it.
  FIX: { canonical: "DOUBLE", powerBI: "Double" },
  MONEY: { canonical: "MONEY", powerBI: "Decimal" },
  DATE: { canonical: "DATE", powerBI: "DateTime" },
  TIME: { canonical: "TIME", powerBI: "DateTime" },
  TIMESTAMP: { canonical: "TIMESTAMP", powerBI: "DateTime" },
  INTERVAL: { canonical: "INTERVAL", powerBI: "Duration" },
};

const UNKNOWN_FALLBACK = {
  canonicalType: "TEXT",
  physicalPowerBIType: "Text",
} as const;

/**
 * Interpret QVD NumberFormat.Type plus engine content tags without conflating
 * the conservative physical fallback with confidence in the source metadata.
 */
export function mapQvdSourceType(
  sourceType?: string | null,
  fieldTags: readonly string[] = [],
): SourceTypeMappingResult {
  const rawSourceType = sourceType ?? null;
  const normalized = sourceType?.trim().toUpperCase() ?? "";
  const tags = fieldTags.map((tag) => tag.toLowerCase());
  const numericTagged = tags.includes("$numeric") || tags.includes("$integer");
  const textTagged = tags.includes("$text");
  const explicit = KNOWN_TYPES[normalized];

  // A vendor value is not a General format. Never infer through it.
  if (normalized && normalized !== "UNKNOWN" && !explicit) {
    return {
      rawSourceType,
      ...UNKNOWN_FALLBACK,
      status: "unknown",
      reason: "unrecognized_source_type",
    };
  }

  // Qlik content truth outranks presentation.
  if (textTagged && !numericTagged) {
    return {
      rawSourceType,
      ...UNKNOWN_FALLBACK,
      status: "known",
      reason: "text_only_content_tags",
    };
  }

  if (explicit && explicit.canonical !== "TEXT") {
    return {
      rawSourceType,
      canonicalType: explicit.canonical,
      physicalPowerBIType: explicit.powerBI,
      status: "known",
      reason: "explicit_known_non_text_display_type",
    };
  }
  const temporal = [
    ["$timestamp", "TIMESTAMP", "DateTime"],
    ["$interval", "INTERVAL", "Duration"],
    ["$time", "TIME", "DateTime"],
    ["$date", "DATE", "DateTime"],
  ] as const;
  for (const [tag, canonicalType, physicalPowerBIType] of temporal) {
    if (tags.includes(tag)) {
      return {
        rawSourceType,
        canonicalType,
        physicalPowerBIType,
        status: "inferred",
        reason: "temporal_content_tags",
      };
    }
  }
  if (numericTagged) {
    const integer = tags.includes("$integer");
    return {
      rawSourceType,
      canonicalType: integer ? "INTEGER" : "DOUBLE",
      physicalPowerBIType: integer ? "Int64" : "Double",
      status: "inferred",
      reason: "numeric_content_tags",
    };
  }
  // Known text-like display types are considered only after content tags.
  if (explicit) {
    return {
      rawSourceType,
      canonicalType: explicit.canonical,
      physicalPowerBIType: explicit.powerBI,
      status: "known",
      reason: "explicit_text_display_type",
    };
  }

  return {
    rawSourceType,
    ...UNKNOWN_FALLBACK,
    status: "unknown",
    reason: normalized === "UNKNOWN"
      ? "explicit_unknown_without_inferential_tags"
      : "missing_source_type_without_inferential_tags",
  };
}

/** Build the bounded, report-safe manual-review sidecar for unknown fields. */
export function buildSourceTypeDiagnostics(
  fields: ReadonlyArray<{ field: string; mapping: SourceTypeMappingResult }>,
  limit = MAX_SOURCE_TYPE_DIAGNOSTICS,
): SourceTypeDiagnostics {
  const unknown = fields.filter(({ mapping }) => mapping.status === "unknown");
  const boundedLimit = Math.max(0, Math.min(MAX_SOURCE_TYPE_DIAGNOSTICS, Math.floor(limit)));
  const selected = unknown.slice(0, boundedLimit);
  return {
    unknownCount: unknown.length,
    entries: selected.map(({ field, mapping }) => ({
      field: field.slice(0, MAX_SOURCE_TYPE_DIAGNOSTIC_TEXT),
      rawSourceType: mapping.rawSourceType?.slice(0, MAX_SOURCE_TYPE_DIAGNOSTIC_TEXT) ?? null,
      reason: mapping.reason,
      physicalFallback: mapping.physicalPowerBIType,
      requiresManualReview: true,
    })),
    truncated:
      unknown.length > boundedLimit ||
      selected.some(({ field, mapping }) =>
        field.length > MAX_SOURCE_TYPE_DIAGNOSTIC_TEXT ||
        (mapping.rawSourceType?.length ?? 0) > MAX_SOURCE_TYPE_DIAGNOSTIC_TEXT
      ),
  };
}

/**
 * Build the persisted report projection in one place. The legacy `sourceType`
 * remains canonical while raw provenance stays in the structured mapping.
 */
export function buildSourceTypeReportArtifacts(
  fields: ReadonlyArray<{
    sourceField: string;
    targetField: string;
    mapping: SourceTypeMappingResult;
  }>,
): {
  dataTypeMapping: ReportedDataTypeMapping[];
  sourceTypeDiagnostics: SourceTypeDiagnostics;
  unknownWarningCount: number;
} {
  const dataTypeMapping = fields.map(({ sourceField, targetField, mapping }) => ({
    sourceField,
    sourceType: mapping.canonicalType,
    targetField,
    targetType: mapping.physicalPowerBIType,
    sourceTypeMapping: mapping,
  }));
  const sourceTypeDiagnostics = buildSourceTypeDiagnostics(
    fields.map(({ sourceField, mapping }) => ({ field: sourceField, mapping })),
  );
  return {
    dataTypeMapping,
    sourceTypeDiagnostics,
    unknownWarningCount: sourceTypeDiagnostics.unknownCount,
  };
}
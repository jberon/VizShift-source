/**
 * Task #78 — OpenLineage facet model + pure RunEvent builder.
 *
 * Spec reference: https://openlineage.io/spec/2-0-2/OpenLineage.json
 *
 * VizShift emits one COMPLETE (or FAIL) RunEvent per conversion. We
 * intentionally skip START events for v1 — the catalogs we target
 * (Purview / Collibra / Marquez) all happily upsert from a single
 * terminal event, and one round-trip per conversion keeps the worker's
 * critical path free of catalog latency.
 *
 * Facets we emit (job-level only — field-level lineage is out of scope
 * for v1, see task brief):
 *   - inputs[].schema          — QVD / upstream-table field list
 *   - inputs[].sql             — upstream M / SQL query (when known)
 *   - job.documentation        — link back to the conversion report
 *   - run.nominalTime          — start + end of the conversion
 */

export type LineageEventType = "START" | "COMPLETE" | "ABORT" | "FAIL";

export interface DatasetField {
  name: string;
  type: string;
}

export interface DatasetInput {
  /** OpenLineage namespace, e.g. `sqlserver://host:1433/CRM`. */
  namespace: string;
  /** Dataset name, e.g. `dbo.FACT_BILLING`. */
  name: string;
  /** Optional schema facet payload. */
  fields?: DatasetField[];
  /** Optional upstream M / SQL query (sqlFacet). */
  sql?: string;
}

export interface DatasetOutput {
  namespace: string;
  name: string;
}

export interface RunEvent {
  eventType: LineageEventType;
  eventTime: string;
  producer: string;
  schemaURL: string;
  run: { runId: string; facets?: Record<string, unknown> };
  job: { namespace: string; name: string; facets?: Record<string, unknown> };
  inputs: Array<{
    namespace: string;
    name: string;
    facets?: Record<string, unknown>;
  }>;
  outputs: Array<{
    namespace: string;
    name: string;
    facets?: Record<string, unknown>;
  }>;
}

export const LINEAGE_PRODUCER =
  "https://github.com/vizshift/vizshift";
export const LINEAGE_SCHEMA_URL =
  "https://openlineage.io/spec/1-0-5/OpenLineage.json";

export interface BuildRunEventInput {
  runId: string;
  jobNamespace: string;
  conversionJobId: string;
  conversionJobName: string;
  conversionReportUrl?: string;
  status: "completed" | "failed";
  startedAt: string;
  completedAt: string;
  inputs: DatasetInput[];
  output: DatasetOutput;
}

export function buildRunEvent(input: BuildRunEventInput): RunEvent {
  const facetMeta = {
    _producer: LINEAGE_PRODUCER,
    _schemaURL: LINEAGE_SCHEMA_URL,
  };
  return {
    eventType: input.status === "completed" ? "COMPLETE" : "FAIL",
    eventTime: input.completedAt,
    producer: LINEAGE_PRODUCER,
    schemaURL: LINEAGE_SCHEMA_URL,
    run: {
      runId: input.runId,
      facets: {
        nominalTime: {
          ...facetMeta,
          nominalStartTime: input.startedAt,
          nominalEndTime: input.completedAt,
        },
      },
    },
    job: {
      namespace: input.jobNamespace,
      name: input.conversionJobName,
      facets: input.conversionReportUrl
        ? {
            documentation: {
              ...facetMeta,
              description: `VizShift conversion job ${input.conversionJobId}`,
              contentType: "text/html",
              url: input.conversionReportUrl,
            },
          }
        : {},
    },
    inputs: input.inputs.map((i) => ({
      namespace: i.namespace,
      name: i.name,
      facets: {
        ...(i.fields && i.fields.length > 0
          ? {
              schema: {
                ...facetMeta,
                fields: i.fields.map((f) => ({
                  name: f.name,
                  type: f.type,
                })),
              },
            }
          : {}),
        ...(i.sql
          ? {
              sql: {
                ...facetMeta,
                query: i.sql,
              },
            }
          : {}),
      },
    })),
    outputs: [
      {
        namespace: input.output.namespace,
        name: input.output.name,
      },
    ],
  };
}

/**
 * Convert an internal `DataSourcesTable` row into the OpenLineage
 * namespace string the catalogs use to reconcile against existing
 * dataset entries. Documented in `docs/lineage.md` so the customer
 * governance can pre-register the same namespaces in their catalog.
 */
/**
 * Detect when two distinct logical inputs collapse onto the same
 * OpenLineage `(namespace, name)` coordinate. The catalogs (Purview,
 * Collibra, Marquez) all key entity identity on this pair, so a
 * collision means we'd silently merge two different upstream datasets
 * into one catalog entity (and lose lineage fidelity). The orchestrator
 * audits this as `lineage_dispatch_failed.details.namespace_conflicts`
 * but still emits — the catalog will see the union of fields, which is
 * a recoverable degradation.
 */
export function detectNamespaceConflicts(
  inputs: ReadonlyArray<{ namespace: string; name: string }>,
): Array<{ namespace: string; name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const i of inputs) {
    const key = `${i.namespace}\u0000${i.name}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const conflicts: Array<{ namespace: string; name: string; count: number }> = [];
  counts.forEach((count, key) => {
    if (count > 1) {
      const [namespace, name] = key.split("\u0000");
      conflicts.push({ namespace, name, count });
    }
  });
  return conflicts;
}

export function dataSourceToNamespace(
  type: string,
  host: string | null,
  database: string | null,
): string {
  const scheme =
    type === "sql_server"
      ? "sqlserver"
      : type === "postgresql"
        ? "postgresql"
        : type === "oracle"
          ? "oracle"
          : type === "mysql"
            ? "mysql"
            : type === "qvd_file"
              ? "qvd"
              : type === "rest_api"
                ? "https"
                : type === "excel"
                  ? "file"
                  : type === "sharepoint"
                    ? "sharepoint"
                    : "other";
  const h = host ?? "unknown";
  const db = database ? `/${database}` : "";
  return `${scheme}://${h}${db}`;
}

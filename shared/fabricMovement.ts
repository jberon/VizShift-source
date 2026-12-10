/**
 * Task #469 — VizShift-driven data movement via Microsoft Fabric Copy jobs.
 *
 * This module is the single source of truth for (a) which registry upstream
 * kinds Microsoft's own Copy job tooling can move, and (b) the per-mapping
 * movement-definition artifact VizShift exports for data engineers.
 *
 * Honesty rules (non-negotiable, mirrors the registry/report posture):
 *
 *  - Verdicts cite Microsoft's published Copy-job connector list; we never
 *    claim a connector exists that we did not find documented.
 *  - The exported `copyJobContent` is EXACTLY the minimal shape Microsoft
 *    documents as a valid Copy job definition (`{ properties: { jobMode },
 *    activities: [] }`). Microsoft does NOT publicly document per-connector
 *    source/destination payload schemas for copyjob-content.json, so we do
 *    not fabricate `type` strings — an invented schema could create broken
 *    items that LOOK configured. Source binding is a one-time step in the
 *    Fabric UI; VizShift reads the definition back afterwards via the
 *    documented getDefinition API and stores only what that read PROVES —
 *    still-minimal (nothing bound) or changed (not attributable to a
 *    SOURCE binding specifically, since the schemas are undocumented).
 *    The run result (job-instance id + Completed) is the proof data moved.
 *  - Definitions carry source IDENTITY only (server/db/schema/table/url/…).
 *    Credentials live in customer-owned Fabric connections; header VALUES
 *    for REST feeds are never stored anywhere in VizShift (Task #468) and
 *    therefore can never appear here.
 *
 * Doc basis (all verified 2026-08-23 on Microsoft Learn):
 *  - fabric/data-factory/copy-job-rest-api-capabilities (CRUD + run + SPN)
 *  - rest/api/fabric/articles/item-management/definitions/copyjob-definition
 *    (parts: copyjob-content.json InlineBase64; jobMode Batch|CDC; minimal
 *    valid example; externalReferences.connection = connection GUID)
 *  - rest/api/fabric/core/job-scheduler/* (run on demand → 202 + Location;
 *    status enum NotStarted|InProgress|Completed|Failed|Cancelled|Deduped;
 *    job instances carry startTimeUtc/endTimeUtc/rootActivityId)
 *  - fabric/data-factory/copy-job-connectors (source support incl. SQL
 *    Server on-prem, Oracle, PostgreSQL, MySQL, ODBC, REST, HTTP, files;
 *    on-premises sources reached through an on-premises data gateway)
 *  - rest/api/fabric/lakehouse/items/get-lakehouse (Task #491 — the
 *    response's properties.sqlEndpointProperties carries the SQL analytics
 *    endpoint host in `connectionString` plus `provisioningStatus`; the
 *    SQL database name is the lakehouse displayName)
 */

import type { QvdRegistryEntry, QvdUpstreamConfig } from "./schema";
import { kindDeploymentInfo } from "./deploymentManifest";

// ─── SQL endpoint host trust boundary ───────────────────────────────────

/**
 * DNS suffixes a lakehouse SQL analytics endpoint may legitimately carry
 * (Microsoft's own domains — current Fabric plus the older dedicated
 * generation). The verify path refuses to mint a SQL-audience token or
 * open a TDS session toward any other host: the connection string arrives
 * inside an API response body, and an unexpected value must fail closed
 * instead of aiming an authenticated connection at it.
 */
export const FABRIC_SQL_ENDPOINT_HOST_SUFFIXES = [
  ".datawarehouse.fabric.microsoft.com",
  ".datawarehouse.pbidedicated.windows.net",
] as const;

/**
 * Why a host is NOT a trustworthy Fabric SQL endpoint (null = trusted).
 * Structural checks first (bare hostname only — no scheme, port, path,
 * userinfo, or whitespace), then the Microsoft-domain allowlist.
 */
export function untrustedFabricSqlHostReason(host: string): string | null {
  if (!host) return "the endpoint host is empty";
  if (host.length > 253) return "the endpoint host exceeds DNS length limits";
  if (/[\s\u0000-\u001f\u007f]/.test(host)) {
    return "the endpoint host contains whitespace or control characters";
  }
  if (!/^[A-Za-z0-9.-]+$/.test(host)) {
    return "the endpoint host must be a bare hostname — no scheme, port, path, or credentials";
  }
  const lower = host.toLowerCase();
  const onAllowlist = FABRIC_SQL_ENDPOINT_HOST_SUFFIXES.some(
    (suffix) => lower.endsWith(suffix) && lower.length > suffix.length,
  );
  if (!onAllowlist) {
    return `the endpoint host is not on Microsoft's Fabric SQL endpoint domains (${FABRIC_SQL_ENDPOINT_HOST_SUFFIXES.join(", ")})`;
  }
  return null;
}

// ─── Doc basis ──────────────────────────────────────────────────────────

export const FABRIC_MOVEMENT_DOC_VERIFIED_ON = "2026-08-23";

export const FABRIC_MOVEMENT_DOC_PAGES = [
  "https://learn.microsoft.com/en-us/fabric/data-factory/copy-job-rest-api-capabilities",
  "https://learn.microsoft.com/en-us/rest/api/fabric/articles/item-management/definitions/copyjob-definition",
  "https://learn.microsoft.com/en-us/rest/api/fabric/core/job-scheduler/run-on-demand-item-job",
  "https://learn.microsoft.com/en-us/rest/api/fabric/core/job-scheduler/get-item-job-instance",
  "https://learn.microsoft.com/en-us/fabric/data-factory/copy-job-connectors",
  "https://learn.microsoft.com/en-us/rest/api/fabric/lakehouse/items/get-lakehouse",
] as const;

/** Documented Fabric REST endpoints the live mode drives (templates). */
export const FABRIC_MOVEMENT_APIS = {
  createItem: "POST https://api.fabric.microsoft.com/v1/workspaces/{workspaceId}/copyJobs",
  runOnDemand:
    "POST https://api.fabric.microsoft.com/v1/workspaces/{workspaceId}/items/{itemId}/jobs/instances?jobType=Execute",
  getJobInstance:
    "GET https://api.fabric.microsoft.com/v1/workspaces/{workspaceId}/items/{itemId}/jobs/instances/{jobInstanceId}",
  getDefinition:
    "POST https://api.fabric.microsoft.com/v1/workspaces/{workspaceId}/copyJobs/{itemId}/getDefinition",
  getLakehouse:
    "GET https://api.fabric.microsoft.com/v1/workspaces/{workspaceId}/lakehouses/{lakehouseId}",
} as const;

// ─── Support verdicts ───────────────────────────────────────────────────

export type MovementSupportStatus = "supported" | "not_applicable" | "unsupported";

/**
 * Whether the Fabric connection for this source must ride an on-premises
 * data gateway. We cannot see the customer's network, so DB/file kinds get
 * the conditional answer instead of a guess.
 */
export type MovementGatewayNeed = "required_if_onprem" | "not_required";

export interface MovementSupportVerdict {
  status: MovementSupportStatus;
  /** Copy-job connector family to pick in Fabric (documented name). */
  fabricConnector?: string;
  gateway: MovementGatewayNeed;
  /** Honest caveats — every entry is a fact, not a hedge. */
  notes: string[];
}

const CONNECTION_NOTE =
  "Source credentials live in a Fabric connection the customer creates (Manage connections and gateways) — VizShift never stores or transmits them.";

const GATEWAY_NOTE =
  "If this source is on-premises (behind the hospital firewall), the Fabric connection must be bound to an on-premises data gateway.";

/**
 * Per-kind movement verdict against Microsoft's documented Copy-job
 * connector list. `cfg` sharpens notes (e.g. REST header names) but never
 * flips support: support is a property of the KIND, config gaps are notes.
 */
export function movementSupportFor(
  kind: string,
  cfg: QvdUpstreamConfig | undefined,
): MovementSupportVerdict {
  switch (kind) {
    case "sql_server":
      return {
        status: "supported",
        fabricConnector: "SQL Server",
        gateway: "required_if_onprem",
        notes: [CONNECTION_NOTE, GATEWAY_NOTE],
      };
    case "postgres":
      return {
        status: "supported",
        fabricConnector: "PostgreSQL",
        gateway: "required_if_onprem",
        notes: [CONNECTION_NOTE, GATEWAY_NOTE],
      };
    case "mysql":
      return {
        status: "supported",
        fabricConnector: "MySQL",
        gateway: "required_if_onprem",
        notes: [CONNECTION_NOTE, GATEWAY_NOTE],
      };
    case "oracle":
      return {
        status: "supported",
        fabricConnector: "Oracle",
        gateway: "required_if_onprem",
        notes: [
          CONNECTION_NOTE,
          GATEWAY_NOTE,
          "Check Microsoft's Oracle connector prerequisites (client libraries) on the gateway machine before the first run.",
        ],
      };
    case "odbc":
      return {
        status: "supported",
        fabricConnector: "ODBC",
        gateway: "required_if_onprem",
        notes: [
          CONNECTION_NOTE,
          GATEWAY_NOTE,
          "The same ODBC driver and DSN must exist on the gateway machine — the gateway executes the ODBC calls.",
        ],
      };
    case "parquet":
      return {
        status: "supported",
        fabricConnector: "Folder / file-based (Parquet)",
        gateway: "required_if_onprem",
        notes: [CONNECTION_NOTE, GATEWAY_NOTE],
      };
    case "csv":
      return {
        status: "supported",
        fabricConnector: "Folder / file-based (Delimited text)",
        gateway: "required_if_onprem",
        notes: [CONNECTION_NOTE, GATEWAY_NOTE],
      };
    case "rest": {
      const headerNames = (cfg?.headerNames ?? []).filter((h) => h && h.trim());
      const notes = [
        CONNECTION_NOTE,
        "Public endpoints need no gateway; intranet endpoints do.",
        "Pagination and response shaping are configured on the Fabric side — the Copy job does not inherit VizShift's converted paging loop.",
      ];
      if (headerNames.length > 0) {
        notes.push(
          `This feed sends custom header(s) ${headerNames.join(", ")} — recreate them on the Fabric connection. VizShift records header names only; the values were never stored.`,
        );
      }
      return {
        status: "supported",
        fabricConnector: "REST",
        gateway: "required_if_onprem",
        notes,
      };
    }
    case "fabric_warehouse":
      return {
        status: "not_applicable",
        gateway: "not_required",
        notes: [
          "This source already lives in Microsoft Fabric — there is nothing to move. Converted reports bind to it directly.",
        ],
      };
    default:
      return {
        status: "unsupported",
        gateway: "required_if_onprem",
        notes: [
          `VizShift has not verified a Copy-job connector for kind "${kind}" against Microsoft's published connector list — treat movement for this mapping as manual until that check happens.`,
        ],
      };
  }
}

// ─── Movement definition artifact ───────────────────────────────────────

/**
 * Landing facts the caller resolves from the cloud-landing spec (Task
 * #465). Kept structural so this shared module never imports server code.
 * `note` is always present and always honest about the basis (or absence)
 * of every claim.
 */
export interface MovementLandingFacts {
  /** Suggested Lakehouse/Warehouse table ("schema.table") when a naming basis exists. */
  lakehouseTable?: string;
  /** Naming basis vocabulary from the landing spec (source_table / file_basename / …). */
  basis?: string;
  note: string;
  /** Column list from a converted QVD header (metadata only) when available. */
  columns?: { name: string; powerBiType: string }[];
  recordCount?: number;
  /** Latest converted copy's recorded timestamp (QVD header build time, or
   * conversion time for headerless files) — the freshness assessor's
   * source-side anchor (Task #500). Either stored form; epoch-normalize
   * before comparing. */
  sourceCopyTimestamp?: string;
  refreshNote?: string;
}

// ─── Arrival verification (Task #491) ──────────────────────────────────

export type MovementVerificationVerdict = "verified" | "mismatch" | "unverifiable";

/**
 * Fixed vocabulary for why a Completed run could NOT be verified. Every
 * code names a specific missing fact or refusal — "unverifiable" is never
 * a bare shrug. Labels live here (single source) so the admin page, the
 * export bundle, and tests all say the same thing.
 */
export const MOVEMENT_UNVERIFIABLE_REASONS = [
  "no_lakehouse_configured",
  "no_destination_suggestion",
  "no_expected_count",
  "sql_endpoint_unavailable",
  "sql_signin_failed",
  "table_not_found",
  "query_failed",
] as const;
export type MovementUnverifiableReason = (typeof MOVEMENT_UNVERIFIABLE_REASONS)[number];

// ─── Landed column comparison (Task #506) ──────────────────────────────

/**
 * Converted Power BI types (the `mapQlikTypeToPowerBI` vocabulary persisted
 * in a standalone QVD conversion's dataTypeMapping) → the SQL analytics
 * endpoint DATA_TYPE names VizShift accepts as compatible landings.
 * A landed type outside its family is a provable mismatch; a converted
 * type absent from this map has NO reliable expectation and is honestly
 * reported as "name-matched only", never guessed either way.
 * ("Duration" — Qlik INTERVAL — is intentionally absent: Copy pipelines
 * have no documented single landing type for it.)
 */
export const MOVEMENT_COMPATIBLE_SQL_TYPES: Record<string, readonly string[]> = {
  Int64: ["bigint", "int", "smallint", "tinyint"],
  Double: ["float", "real"],
  Decimal: ["decimal", "numeric"],
  DateTime: ["datetime2", "datetime", "smalldatetime", "date"],
  Text: ["varchar", "nvarchar", "char", "nchar"],
};

/**
 * Fixed vocabulary for why landed columns were NOT compared. Like the
 * unverifiable reasons, every code names the specific missing fact or
 * refusal — and a not-checked column comparison NEVER degrades what the
 * row count proved, and never silently reads as a pass.
 */
export const MOVEMENT_COLUMNS_NOT_CHECKED_REASONS = [
  "no_column_facts",
  "columns_query_failed",
  "duplicate_column_names",
] as const;
export type MovementColumnsNotCheckedReason =
  (typeof MOVEMENT_COLUMNS_NOT_CHECKED_REASONS)[number];

export const MOVEMENT_COLUMNS_NOT_CHECKED_LABELS: Record<
  MovementColumnsNotCheckedReason,
  string
> = {
  no_column_facts:
    "The converted copy recorded no column list for this mapping, so there is nothing to compare the landed table's columns against.",
  columns_query_failed:
    "The landed table's column list could not be read from the SQL analytics endpoint, so columns were not compared. This does not change what the row count proved.",
  duplicate_column_names:
    "The converted copy's header or the landed table lists column names that differ only by case or spacing, so a name-based comparison would be ambiguous. Columns were not compared; this does not change what the row count proved.",
};

export interface MovementColumnTypeIssue {
  name: string;
  /** Converted Power BI type from the QVD copy's header mapping. */
  expectedType: string;
  /** The SQL types VizShift would have accepted for that converted type. */
  acceptedSqlTypes: string[];
  /** INFORMATION_SCHEMA DATA_TYPE actually reported for the landed column. */
  landedType: string;
}

export interface MovementColumnNotComparable {
  name: string;
  expectedType: string;
  landedType: string;
}

/**
 * Outcome of comparing the landed table's columns (INFORMATION_SCHEMA on
 * the SQL analytics endpoint) against the converted QVD copy's header
 * mapping. Honesty invariants:
 *  - `match` requires every header column present by name with a landed
 *    type inside its accepted family; extra landed columns and
 *    name-matched-only columns are reported, not hidden — and reported
 *    columns never silently flip a match to a mismatch or vice versa.
 *  - `not_checked` carries a named reason and never affects the verdict
 *    the row count earned.
 *  - `reasonDetail` may carry raw driver text → admin surface ONLY
 *    (stripped by verificationForExport, same boundary as the count's).
 */
export interface MovementColumnCheck {
  status: "match" | "mismatch" | "not_checked";
  /** Where the expected columns came from. */
  expectedBasis?: "qvd_header";
  /** Where the landed columns came from. */
  landedBasis?: "information_schema";
  /** Header columns expected on the landed table. */
  expectedColumns?: number;
  /** Header columns found on the landed table by (case-insensitive) name. */
  comparedColumns?: number;
  /** Header columns absent from the landed table. */
  missingColumns?: string[];
  /** Landed columns that are not in the header (reported, never judged). */
  extraColumns?: string[];
  typeMismatches?: MovementColumnTypeIssue[];
  /** Name-matched columns whose converted type has no reliable SQL expectation. */
  notComparable?: MovementColumnNotComparable[];
  reason?: MovementColumnsNotCheckedReason;
  /** Raw driver/API error — admin surface only, stripped from exports. */
  reasonDetail?: string;
}

const lcKey = (s: string) => s.trim().toLowerCase();

/**
 * Pure comparison of expected (converted QVD header) columns against
 * landed (INFORMATION_SCHEMA) columns. Name matching is case-insensitive
 * via JS lowercasing — a pragmatic stand-in for the endpoint's collation
 * that is safe only because ambiguity fails closed: if EITHER side holds
 * names that collide once normalized, the comparison refuses (named
 * not-checked reason) instead of fabricating a pairing. Outputs are
 * name-sorted for determinism.
 */
export function compareLandedColumns(
  expected: { name: string; powerBiType: string }[],
  landed: { name: string; sqlType: string }[],
): MovementColumnCheck {
  const hasNormalizedDupes = (names: string[]): boolean => {
    const seen = new Set<string>();
    for (const raw of names) {
      const key = lcKey(raw);
      if (seen.has(key)) return true;
      seen.add(key);
    }
    return false;
  };
  if (
    hasNormalizedDupes(expected.map((c) => c.name)) ||
    hasNormalizedDupes(landed.map((c) => c.name))
  ) {
    // Two names that differ only by case/spacing would both claim the
    // same match — comparing anyway would fabricate coverage.
    return { status: "not_checked", reason: "duplicate_column_names" };
  }
  const landedByName: Record<string, { name: string; sqlType: string }> = {};
  landed.forEach((c) => {
    landedByName[lcKey(c.name)] = c;
  });
  const expectedKeys = new Set(expected.map((c) => lcKey(c.name)));

  const missingColumns: string[] = [];
  const typeMismatches: MovementColumnTypeIssue[] = [];
  const notComparable: MovementColumnNotComparable[] = [];
  let comparedColumns = 0;

  expected.forEach((col) => {
    const hit = landedByName[lcKey(col.name)];
    if (!hit) {
      missingColumns.push(col.name);
      return;
    }
    comparedColumns++;
    const family = MOVEMENT_COMPATIBLE_SQL_TYPES[col.powerBiType];
    if (!family) {
      notComparable.push({
        name: col.name,
        expectedType: col.powerBiType,
        landedType: hit.sqlType,
      });
      return;
    }
    if (!family.includes(lcKey(hit.sqlType))) {
      typeMismatches.push({
        name: col.name,
        expectedType: col.powerBiType,
        acceptedSqlTypes: [...family],
        landedType: hit.sqlType,
      });
    }
  });

  const extraColumns = landed
    .filter((c) => !expectedKeys.has(lcKey(c.name)))
    .map((c) => c.name);

  const byName = (a: string, b: string) => a.localeCompare(b);
  missingColumns.sort(byName);
  extraColumns.sort(byName);
  typeMismatches.sort((a, b) => byName(a.name, b.name));
  notComparable.sort((a, b) => byName(a.name, b.name));

  return {
    status: missingColumns.length > 0 || typeMismatches.length > 0 ? "mismatch" : "match",
    expectedBasis: "qvd_header",
    landedBasis: "information_schema",
    expectedColumns: expected.length,
    comparedColumns,
    ...(missingColumns.length > 0 ? { missingColumns } : {}),
    ...(extraColumns.length > 0 ? { extraColumns } : {}),
    ...(typeMismatches.length > 0 ? { typeMismatches } : {}),
    ...(notComparable.length > 0 ? { notComparable } : {}),
  };
}

/** Cap rendered name lists so a wide table cannot explode a sentence. */
function listNames(names: string[], cap = 8): string {
  if (names.length <= cap) return names.join(", ");
  return `${names.slice(0, cap).join(", ")}, and ${names.length - cap} more`;
}

/** One honest sentence for a column-check outcome — used verbatim everywhere. */
export function describeColumnCheck(check: MovementColumnCheck): string {
  if (check.status === "not_checked") {
    return `Columns not compared: ${
      check.reason
        ? MOVEMENT_COLUMNS_NOT_CHECKED_LABELS[check.reason]
        : "no reason recorded."
    }`;
  }
  const clauses: string[] = [];
  if (check.status === "match") {
    const n = check.comparedColumns ?? 0;
    const nameOnly = check.notComparable?.length ?? 0;
    const typed = n - nameOnly;
    // Compatibility is only claimed for columns whose types were actually
    // checked — name-matched-only columns never inflate the claim.
    clauses.push(
      nameOnly === 0
        ? n === 1
          ? "Columns checked: the 1 column from the converted QVD copy's header is present on the landed table with a compatible SQL type."
          : `Columns checked: all ${n} columns from the converted QVD copy's header are present on the landed table with compatible SQL types.`
        : `Columns checked: ${n === 1 ? "the 1 column" : `all ${n} columns`} from the converted QVD copy's header ${n === 1 ? "is" : "are"} present on the landed table by name; SQL types were confirmed compatible for ${typed} of ${n}.`,
    );
  } else {
    clauses.push(
      "Column differences found — the landed table does not match the converted QVD copy's header.",
    );
    if (check.missingColumns && check.missingColumns.length > 0) {
      clauses.push(`Missing from the landed table: ${listNames(check.missingColumns)}.`);
    }
    if (check.typeMismatches && check.typeMismatches.length > 0) {
      clauses.push(
        `Landed with an incompatible type: ${listNames(
          check.typeMismatches.map(
            (t) =>
              `${t.name} (expected ${t.expectedType}-compatible — ${t.acceptedSqlTypes.join("/")} — landed as ${t.landedType})`,
          ),
        )}.`,
      );
    }
  }
  if (check.extraColumns && check.extraColumns.length > 0) {
    const n = check.extraColumns.length;
    clauses.push(
      `The landed table also carries ${n} column${n === 1 ? "" : "s"} not in that header: ${listNames(check.extraColumns)}.`,
    );
  }
  if (check.notComparable && check.notComparable.length > 0) {
    const n = check.notComparable.length;
    clauses.push(
      `${n} column${n === 1 ? " was" : "s were"} name-matched only — VizShift has no reliable SQL-type expectation for ${
        n === 1 ? "its" : "their"
      } converted type: ${listNames(
        check.notComparable.map((c) => `${c.name} (${c.expectedType} landed as ${c.landedType})`),
      )}.`,
    );
  }
  if (check.status === "mismatch") {
    clauses.push(
      "Check the Copy job's destination binding and column mappings in Fabric.",
    );
  }
  return clauses.join(" ");
}

/**
 * Exact-multiple detection for the append hypothesis: returns N (≥2) when
 * the counted rows are exactly N× a positive expected count, else null.
 * Derived on demand from the two persisted counts — never stored, so it
 * can never drift from them.
 */
export function countMultipleOf(
  rec: Pick<MovementVerificationRecord, "countedRows" | "expectedRows">,
): number | null {
  const counted = rec.countedRows;
  const expected = rec.expectedRows;
  if (typeof counted !== "number" || typeof expected !== "number" || expected <= 0) return null;
  if (counted === expected || counted % expected !== 0) return null;
  const multiple = counted / expected;
  return multiple >= 2 ? multiple : null;
}

/**
 * The append hypothesis, worded as a hypothesis: VizShift cannot read the
 * Copy job's bound write mode, so an exact multiple is "consistent with"
 * an append destination — never asserted as observed fact.
 */
export function describeCountMultiple(multiple: number): string {
  return `The counted rows are exactly ${multiple}× the expected count. That is consistent with a Copy job destination configured to append rather than overwrite — VizShift cannot read the bound write mode, so this is a hypothesis, not an observed fact. If the destination appends, every run adds another full copy of the rows; check the Copy activity's table action in Fabric and clear or overwrite the table before the next run.`;
}

/**
 * Pre-run caution for re-move flows (rendered verbatim in the client
 * before a stale re-move fires). States what VizShift cannot see and what
 * it will verify afterwards — a caution, not a claim about this estate.
 */
/**
 * Task #507 — per-item bulk outcome when Microsoft throttled every
 * attempt the pass had time for. Deliberately NOT a failure sentence:
 * nothing was started or created, the item did nothing wrong, and it
 * stays eligible. Server sets it as the row's reason; the client
 * renders it verbatim.
 */
export const MOVEMENT_THROTTLED_RESULT_SENTENCE =
  "Microsoft asked us to slow down (throttling) and kept throttling every retry this pass had time for. Nothing was started or created for this mapping — this is not a failure. It stays eligible; use Continue to try it again.";

export const MOVEMENT_RERUN_APPEND_CAUTION =
  "The Copy job's write mode (append vs. overwrite) is configured on its destination in Fabric — VizShift cannot read it. If a destination is set to append, re-running adds a second full copy of every row instead of replacing the data. VizShift verifies row counts after each landing and will flag a count that is an exact multiple of the expected rows, but it cannot prevent duplication itself. If unsure, check the Copy activity's table action in Fabric first.";

export const MOVEMENT_UNVERIFIABLE_REASON_LABELS: Record<MovementUnverifiableReason, string> = {
  no_lakehouse_configured:
    "No destination Lakehouse ID is saved in the movement configuration — VizShift cannot resolve a SQL endpoint to count against.",
  no_destination_suggestion:
    "The landing spec has no honest table-name suggestion for this mapping, so VizShift does not know which destination table to count.",
  no_expected_count:
    "No expected row count exists for this mapping — the converted QVD copy's header did not yield one, so a destination count would have nothing to compare against.",
  sql_endpoint_unavailable:
    "The lakehouse's SQL analytics endpoint could not be resolved from Microsoft's API.",
  sql_signin_failed:
    "The SQL analytics endpoint refused the stored movement sign-in.",
  table_not_found:
    "The suggested destination table does not exist on the SQL endpoint. The Copy job's real destination is bound in Fabric and may use a different name — VizShift counts only the landing spec's suggested table.",
  query_failed: "The row-count query against the SQL analytics endpoint failed.",
};

/**
 * Persisted with the movement item state, keyed to the exact Completed
 * job instance it describes. Honesty invariants:
 *  - `countedRows` is a real COUNT_BIG(*) the SQL endpoint returned —
 *    never synthesized.
 *  - `expectedRows` comes ONLY from a converted QVD copy's header
 *    (`expectedBasis: "qvd_header"`) — it describes that copy, not the
 *    live estate, and every rendered verdict must carry that caveat.
 *  - `destinationTable` is the landing spec's SUGGESTED name
 *    (`destinationBasis: "landing_suggestion"`) — the Copy job's bound
 *    destination is not readable (schemas undocumented), so a "verified"
 *    verdict means "the suggested table holds exactly the expected rows",
 *    not "the Copy job provably wrote them".
 *  - `reasonDetail` may carry raw driver/API error text and therefore
 *    stays on the admin surface ONLY — `verificationForExport` strips it.
 */
export interface MovementVerificationRecord {
  verdict: MovementVerificationVerdict;
  /** The Completed run this verdict belongs to. */
  jobInstanceId: string;
  checkedAt: string;
  /** "schema.table" actually counted on the SQL analytics endpoint. */
  destinationTable?: string;
  destinationBasis?: "landing_suggestion";
  countedRows?: number;
  expectedRows?: number;
  expectedBasis?: "qvd_header";
  reason?: MovementUnverifiableReason;
  /** Raw driver/API error — admin surface only, stripped from exports. */
  reasonDetail?: string;
  /** Task #506 — landed column comparison, recorded alongside the count.
   * `mismatch` here makes the whole verdict `mismatch` even when counts
   * matched; `not_checked` never does (named reason instead of a pass). */
  columnCheck?: MovementColumnCheck;
}

/** One honest sentence per verdict — used verbatim in the export bundle. */
export function describeVerification(rec: MovementVerificationRecord): string {
  if (rec.verdict === "verified") {
    const base = `Row count verified: ${rec.destinationTable} held ${rec.countedRows} rows at ${rec.checkedAt}, matching the converted QVD copy's header count. This is a row-count parity check against that converted copy — not a cell-level audit — and the Qlik estate may have refreshed since the copy was made.`;
    return rec.columnCheck ? `${base} ${describeColumnCheck(rec.columnCheck)}` : base;
  }
  if (rec.verdict === "mismatch") {
    const countsEqual =
      typeof rec.countedRows === "number" && rec.countedRows === rec.expectedRows;
    const parts: string[] = [
      countsEqual
        ? `Row count matched — ${rec.destinationTable} held ${rec.countedRows} rows at ${rec.checkedAt}, equal to the converted QVD copy's header count — but the landed columns differ from that header.`
        : `Row-count mismatch: ${rec.destinationTable} held ${rec.countedRows} rows at ${rec.checkedAt}, but the converted QVD copy's header recorded ${rec.expectedRows}. The expected number describes that converted copy (the estate may have refreshed since), and the counted table is the landing spec's suggested name — the Copy job's bound destination may differ.`,
    ];
    const multiple = countMultipleOf(rec);
    if (multiple !== null) parts.push(describeCountMultiple(multiple));
    if (rec.columnCheck) parts.push(describeColumnCheck(rec.columnCheck));
    return parts.join(" ");
  }
  return `Not verifiable: ${
    rec.reason ? MOVEMENT_UNVERIFIABLE_REASON_LABELS[rec.reason] : "no reason recorded"
  }`;
}

/** Export-safe verification: reasonDetail (raw driver text) is stripped —
 * both the count's and the nested column check's. */
export type MovementVerificationExport = Omit<
  MovementVerificationRecord,
  "reasonDetail" | "columnCheck"
> & {
  columnCheck?: Omit<MovementColumnCheck, "reasonDetail">;
  reasonLabel?: string;
  note: string;
};

export function verificationForExport(
  rec: MovementVerificationRecord,
): MovementVerificationExport {
  const { reasonDetail: _adminOnly, columnCheck, ...rest } = rec;
  let exportColumnCheck: Omit<MovementColumnCheck, "reasonDetail"> | undefined;
  if (columnCheck) {
    const { reasonDetail: _columnAdminOnly, ...checkRest } = columnCheck;
    exportColumnCheck = checkRest;
  }
  return {
    ...rest,
    ...(exportColumnCheck ? { columnCheck: exportColumnCheck } : {}),
    ...(rec.reason ? { reasonLabel: MOVEMENT_UNVERIFIABLE_REASON_LABELS[rec.reason] } : {}),
    note: describeVerification(rec),
  };
}

// ─── PHI-aware movement gate ────────────────────────────────────────────

/**
 * Surfaces the movement PHI check examines. All three are metadata
 * VizShift already stores — the check NEVER reads or samples the data
 * content itself, and every rendered verdict must say so
 * (`MOVEMENT_PHI_LIMITS_NOTE`).
 *
 *  - `field_names`      — column names from the converted QVD copy's header.
 *  - `load_script`      — the producer job's Qlik load script, when one is
 *                         stored (INLINE blocks are where literal PHI hides).
 *  - `source_metadata`  — filename pattern, upstream identity (server / db /
 *                         table / query / url / header NAMES), and the
 *                         suggested landing table name.
 */
export const MOVEMENT_PHI_SURFACES = ["field_names", "load_script", "source_metadata"] as const;
export type MovementPhiSurface = (typeof MOVEMENT_PHI_SURFACES)[number];

export const MOVEMENT_PHI_SURFACE_LABELS: Record<MovementPhiSurface, string> = {
  field_names: "Field names",
  load_script: "Load script",
  source_metadata: "Source metadata",
};

/**
 * The one honest sentence every PHI-gate surface must carry. The
 * classifier is pattern-based over stored metadata — a "clear" result
 * means no patterns matched these surfaces, never "the data is PHI-free".
 */
export const MOVEMENT_PHI_LIMITS_NOTE =
  "This check matches patterns against field names, load-script text, and source metadata that VizShift already stores — it does not read or sample the data content itself. A clear result means no patterns matched those surfaces, not that the data is free of PHI.";

/** One finding: a PHI class matched on one surface, with a match count.
 * Counts only — matched text is never carried (it would itself be PHI). */
export interface MovementPhiTrigger {
  surface: MovementPhiSurface;
  /** PHI class id (detector classes plus `phi_indicative_field_name`). */
  class: string;
  classLabel: string;
  count: number;
}

export type MovementPhiStatus = "clear" | "flagged" | "error";

export interface MovementPhiSurfaceReport {
  surface: MovementPhiSurface;
  surfaceLabel: string;
  /** False when the surface had nothing to examine (e.g. no stored producer script). */
  examined: boolean;
  /** Honest one-liner when not examined ("No producer load script is stored…"). */
  note?: string;
}

/**
 * Result of classifying one mapping's movement surfaces. `signature` is a
 * sha256 over the exact inputs examined + the findings — acknowledgments
 * bind to it, so any change to the mapping's fields, producer script, or
 * source metadata invalidates a stored acknowledgment.
 */
export interface MovementPhiClassification {
  status: MovementPhiStatus;
  triggers: MovementPhiTrigger[];
  signature: string;
  evaluatedAt: string;
  surfaces: MovementPhiSurfaceReport[];
  /** status === "error" only — why the check could not complete. */
  error?: string;
}

export type MovementPhiPolicyMode = "warn_and_acknowledge" | "block";
export type MovementPhiAckRole = "admin" | "analyst";

/** Movement-gate policy: what happens when a mapping is flagged. The
 * DETECTORS (classes, MRN patterns, name allowlist) are shared with the
 * outbound AI policy — this only decides the movement consequence. */
export interface MovementPhiPolicy {
  mode: MovementPhiPolicyMode;
  /** Lowest role whose acknowledgment satisfies the gate. */
  ackMinRole: MovementPhiAckRole;
}

export const MOVEMENT_PHI_MODE_LABELS: Record<MovementPhiPolicyMode, string> = {
  warn_and_acknowledge: "Warn and require acknowledgment",
  block: "Block movement of flagged mappings",
};

export type MovementPhiGateVerdict = "allow" | "require_ack" | "block" | "error";

export interface MovementPhiAckInfo {
  signature: string;
  acknowledgedBy: string | null;
  acknowledgedAt: string;
  note?: string;
  /** True when the acknowledgment covers the CURRENT findings (signature match). */
  current: boolean;
}

/** The full per-mapping gate decision the server sends to the client —
 * the client renders it and never re-derives the verdict. */
export interface MovementPhiGateInfo {
  gate: MovementPhiGateVerdict;
  /** Present whenever gate !== "allow" — the honest refusal sentence. */
  reason?: string;
  mode: MovementPhiPolicyMode;
  classification: MovementPhiClassification;
  acknowledgment: MovementPhiAckInfo | null;
  limitsNote: string;
}

/**
 * PHI facts frozen onto the movement item state when an action (create /
 * run) passed the gate — "what the gate knew when it let this through".
 * The live snapshot always recomputes; this block is the durable record.
 */
export interface MovementPhiStateFacts {
  signature: string;
  status: "clear" | "flagged";
  triggers: MovementPhiTrigger[];
  evaluatedAt: string;
  mode: MovementPhiPolicyMode;
  acknowledgedBy?: string | null;
  acknowledgedAt?: string;
}

/** Source identity carried into the artifact — never credentials. */
export interface MovementSourceIdentity {
  kind: string;
  kindLabel: string;
  server?: string;
  database?: string;
  schema?: string;
  table?: string;
  query?: string;
  dsn?: string;
  filePath?: string;
  tnsName?: string;
  serviceName?: string;
  url?: string;
  method?: string;
  /** REST header NAMES only (Task #468) — values are never stored in VizShift. */
  headerNames?: string[];
}

/**
 * The minimal Copy job content Microsoft documents as valid. This is the
 * ONLY content VizShift emits or creates items with — see module header.
 */
export interface MinimalCopyJobContent {
  properties: { jobMode: "Batch" };
  activities: never[];
}

export const MINIMAL_COPY_JOB_CONTENT: MinimalCopyJobContent = {
  properties: { jobMode: "Batch" },
  activities: [],
};

export interface MovementDefinition {
  schemaVersion: 1;
  mapping: {
    id: string;
    filenamePattern: string;
    sourceDirPath: string | null;
  };
  support: MovementSupportVerdict;
  source: MovementSourceIdentity;
  landing: MovementLandingFacts;
  /**
   * Fabric hand-off block. Present only when support.status === "supported";
   * a not_applicable / unsupported mapping gets `null` here and a row in the
   * bundle's `unsupported` list instead of a pretend recipe.
   */
  fabric: {
    itemType: "CopyJob";
    /** Suggested item display name (what live mode uses verbatim). */
    displayName: string;
    connectorHint: string;
    copyJobContent: MinimalCopyJobContent;
    manualSteps: string[];
    apis: typeof FABRIC_MOVEMENT_APIS;
  } | null;
  /**
   * Task #491 — arrival-verification verdict for this mapping's last
   * Completed run, when one has been recorded. Additive and optional
   * (schemaVersion stays 1); raw driver error text is already stripped.
   */
  verification?: MovementVerificationExport;
}

export interface MovementBundle {
  schemaVersion: 1;
  generatedAt: string;
  docBasis: {
    verifiedOn: string;
    pages: readonly string[];
  };
  totals: {
    mappings: number;
    supported: number;
    notApplicable: number;
    unsupported: number;
  };
  definitions: MovementDefinition[];
  /** Honest roll-up of everything the export can NOT hand to Fabric. */
  unsupported: {
    mappingId: string;
    filenamePattern: string;
    kind: string;
    status: Exclude<MovementSupportStatus, "supported">;
    reason: string;
  }[];
}

const DISPLAY_NAME_MAX = 200;

/** Suggested/live Copy job item name for a mapping — deterministic. */
export function movementDisplayName(filenamePattern: string, mappingId: string): string {
  // Deterministic AND unique per mapping: Fabric item creates have no
  // idempotency key, so a create whose outcome was lost (dropped response,
  // pod crash past its claim lease) is recovered by looking the item up
  // under this exact name and ADOPTING it — never by creating a second
  // one. The short mapping-id suffix keeps two mappings with the same
  // filename pattern from cross-adopting each other's items.
  const suffix = ` [vs-${mappingId.slice(0, 8)}]`;
  const base = `VizShift movement — ${filenamePattern}`;
  const max = DISPLAY_NAME_MAX - suffix.length;
  const head = base.length > max ? `${base.slice(0, max - 1)}…` : base;
  return `${head}${suffix}`;
}

export function movementKindLabel(kind: string): string {
  return kindDeploymentInfo(kind)?.label ?? kind;
}

function sourceIdentityFor(entry: QvdRegistryEntry): MovementSourceIdentity {
  const cfg = entry.upstreamConfig ?? {};
  const identity: MovementSourceIdentity = {
    kind: entry.upstreamKind,
    kindLabel: movementKindLabel(entry.upstreamKind),
  };
  // Copy only identity fields that are actually present — the artifact
  // should read as facts, not a form with blanks.
  if (cfg.server) identity.server = cfg.server;
  if (cfg.database) identity.database = cfg.database;
  if (cfg.schema) identity.schema = cfg.schema;
  if (cfg.table) identity.table = cfg.table;
  if (cfg.query) identity.query = cfg.query;
  if (cfg.dsn) identity.dsn = cfg.dsn;
  if (cfg.filePath) identity.filePath = cfg.filePath;
  if (cfg.tnsName) identity.tnsName = cfg.tnsName;
  if (cfg.serviceName) identity.serviceName = cfg.serviceName;
  if (cfg.url) identity.url = cfg.url;
  if (cfg.method) identity.method = cfg.method;
  const headerNames = (cfg.headerNames ?? []).filter((h) => h && h.trim());
  if (headerNames.length > 0) identity.headerNames = headerNames;
  return identity;
}

function describeSourceForStep(identity: MovementSourceIdentity): string {
  if (identity.table) {
    const qualified = identity.schema ? `${identity.schema}.${identity.table}` : identity.table;
    const where = [identity.database, identity.server].filter(Boolean).join(" on ");
    return where ? `${qualified} (${where})` : qualified;
  }
  if (identity.query) return "the recorded source query (included in this artifact)";
  if (identity.filePath) return identity.filePath;
  if (identity.url) return identity.url;
  if (identity.dsn) return `DSN ${identity.dsn}`;
  if (identity.tnsName) return `TNS ${identity.tnsName}`;
  return "the recorded source identity";
}

const NO_LANDING_NOTE =
  "No landing evidence matched this mapping in the cloud-landing spec — no converted dashboard currently reads it, or its identity fields do not line up with a must-land object. Column list and target naming are therefore not claimed.";

/** Default landing facts when the caller found no matching landing row. */
export const ABSENT_LANDING_FACTS: MovementLandingFacts = { note: NO_LANDING_NOTE };

export function buildMovementDefinition(
  entry: QvdRegistryEntry,
  landing: MovementLandingFacts | null,
  verification?: MovementVerificationRecord | null,
): MovementDefinition {
  const support = movementSupportFor(entry.upstreamKind, entry.upstreamConfig);
  const source = sourceIdentityFor(entry);
  const landingFacts = landing ?? ABSENT_LANDING_FACTS;

  let fabric: MovementDefinition["fabric"] = null;
  if (support.status === "supported") {
    const gatewayClause =
      support.gateway === "required_if_onprem"
        ? " If the source is on-premises, bind the connection to an on-premises data gateway."
        : "";
    const destinationClause = landingFacts.lakehouseTable
      ? `Set the destination table to the suggested name ${landingFacts.lakehouseTable} (basis: ${landingFacts.basis ?? "unknown"}) or your own convention.`
      : "Choose a destination table name — the landing spec has no honest naming basis for this mapping, so VizShift does not suggest one.";
    if (source.query && !source.table) {
      support.notes.push(
        "Query-based source: the Copy job source is bound to a table or query in the Fabric UI — the original Qlik-side query is included in this artifact for reference.",
      );
    }
    fabric = {
      itemType: "CopyJob",
      displayName: movementDisplayName(entry.filenamePattern, entry.id),
      connectorHint: support.fabricConnector ?? "",
      copyJobContent: MINIMAL_COPY_JOB_CONTENT,
      manualSteps: [
        `Create (once) a Fabric connection for the ${support.fabricConnector} connector — credentials live there, never in VizShift.${gatewayClause}`,
        `Create the Copy job item (VizShift's "Create in Fabric" action does this via Microsoft's API, or create it manually), then open it in Fabric and bind the source: ${describeSourceForStep(source)}, using that connection.`,
        destinationClause,
        "Run the job (from VizShift or Fabric) and confirm the run reports Completed — VizShift counts nothing as moved without a run id and a Completed status from Microsoft's API.",
      ],
      apis: FABRIC_MOVEMENT_APIS,
    };
  }

  return {
    schemaVersion: 1,
    mapping: {
      id: entry.id,
      filenamePattern: entry.filenamePattern,
      sourceDirPath: entry.sourceDirPath,
    },
    support,
    source,
    landing: landingFacts,
    fabric,
    ...(verification ? { verification: verificationForExport(verification) } : {}),
  };
}

export function buildMovementBundle(
  entries: QvdRegistryEntry[],
  landingByEntryId: Map<string, MovementLandingFacts>,
  generatedAt: string,
  verificationByEntryId?: Map<string, MovementVerificationRecord>,
): MovementBundle {
  const definitions = entries.map((e) =>
    buildMovementDefinition(
      e,
      landingByEntryId.get(e.id) ?? null,
      verificationByEntryId?.get(e.id) ?? null,
    ),
  );
  const unsupported = definitions
    .filter((d) => d.support.status !== "supported")
    .map((d) => ({
      mappingId: d.mapping.id,
      filenamePattern: d.mapping.filenamePattern,
      kind: d.source.kind,
      status: d.support.status as Exclude<MovementSupportStatus, "supported">,
      reason: d.support.notes[0] ?? d.support.status,
    }));
  return {
    schemaVersion: 1,
    generatedAt,
    docBasis: {
      verifiedOn: FABRIC_MOVEMENT_DOC_VERIFIED_ON,
      pages: FABRIC_MOVEMENT_DOC_PAGES,
    },
    totals: {
      mappings: definitions.length,
      supported: definitions.filter((d) => d.support.status === "supported").length,
      notApplicable: definitions.filter((d) => d.support.status === "not_applicable").length,
      unsupported: definitions.filter((d) => d.support.status === "unsupported").length,
    },
    definitions,
    unsupported,
  };
}

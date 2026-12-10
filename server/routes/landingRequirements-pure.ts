/**
 * Task #439 — Cloud-landing requirements workbook (pure logic).
 *
 * Aggregates every analyzed conversion's discovered data sources into the
 * requirements package the data-migration workstream executes against:
 * which upstream tables/files must land in the cloud, feeding which
 * dashboards, in what order — plus an explicit "open questions" section
 * for everything VizShift cannot honestly claim to know (unmapped QVDs,
 * ambiguous registry ties, manual-review sources, identity gaps, unclear
 * paths).
 *
 * HONESTY CONTRACT:
 *   - Every number is derived from stored conversionReport rows — nothing
 *     is estimated or synthesized.
 *   - Unknowns surface as open questions, never guesses; jobs without an
 *     analyzed report are listed under "not analyzed", never dropped.
 *
 * Task #465 — the workbook is also the data-movement SPEC: every must-land
 * row carries a suggested landing table (labeled suggestion, basis named),
 * a column list (ONLY when read from a converted QVD file's header —
 * absent evidence says "unknown", never guessed), and refresh-cadence
 * evidence (explicit "unknown" when none exists — schedules live in the
 * QMC scheduler, not load scripts). A "bronze landing contract" preamble
 * states what the spec asks for and how reports re-point later.
 *
 * Classification reuse: per-source cloud/on-prem/depends classification
 * comes from `buildDeploymentManifest` so this module can never drift from
 * the deployment checklist's rules. `manifest.sources` maps 1:1 from
 * `report.mFidelity.dataSources` with `displayName = d.name` verbatim, but
 * the manifest SORTS its sources afterwards — so we re-associate each
 * manifest row with its raw row by consuming a name-keyed multiset (exact
 * even with duplicate names) to recover raw facts the manifest abstracts
 * away (e.g. whether a source arrived via a QVD). A manifest row whose
 * name has no unconsumed raw row is a contract drift → hard error rather
 * than mis-attribution.
 */
import {
  buildDeploymentManifest,
  type GatewayRequirement,
  type ManifestSource,
} from "@shared/deploymentManifest";
import type { ConversionJob, ConversionReport } from "@shared/schema";
import { qvdTimestampEpochMs } from "@shared/movementFreshness";
import {
  deriveQvdInventoryStatus,
  describeQvdInventoryCaveats,
  type QvdInventoryStatusCode,
} from "../services/qvdInventoryStatus";
import { csvField } from "@shared/csv";

// ─── Result types (served as JSON; client mirrors what it needs) ────────────

export interface LandingApp {
  id: string;
  name: string;
}

/** One distinct upstream object (table / file) aggregated across apps. */
export interface LandingItem {
  /** Stable grouping key (kind + normalized identity). */
  key: string;
  /** Human-readable object: "dbo.fact_sales", a file path, or a DSN label. */
  object: string;
  kind: string;
  kindLabel: string;
  server?: string;
  database?: string;
  schema?: string;
  table?: string;
  dsn?: string;
  tnsName?: string;
  serviceName?: string;
  filePath?: string;
  /** Distinct dashboards (conversion jobs) that read this object. */
  apps: LandingApp[];
  appCount: number;
  /** True when at least one app reaches this object through a QVD mapping. */
  viaQvd: boolean;
  gateway: GatewayRequirement;
  /**
   * Task #465 — data-movement spec fields. Populated ONLY on must-land
   * rows (`landingOrder`); cloud-reachable rows have nothing to move.
   */
  landingTarget?: LandingTargetSuggestion;
  columnEvidence?: LandingColumnEvidence;
  refreshEvidence?: LandingRefreshEvidence;
}

/** One column of a landed table, read from a converted QVD file's header. */
export interface LandingColumnSpec {
  name: string;
  /** Conversion-side type derived from the QVD header (content tags win). */
  qlikType: string;
  /** The Power BI type the converted model maps this column to. */
  powerBiType: string;
}

/**
 * Task #465 — suggested Fabric Lakehouse landing table. ALWAYS a labeled
 * suggestion with its basis named; when no honest basis exists the row says
 * so instead of inventing a name.
 */
export interface LandingTargetSuggestion {
  /** "schema.table" — absent when basis === "none". */
  suggested?: string;
  /**
   * source_table = source schema AND table both recorded;
   * source_table_default_schema = table recorded, schema absent — "dbo"
   * stands in as the Lakehouse default and the note says so;
   * file_basename = named after the source file;
   * none = no honest naming basis (query-based or unverifiable label).
   */
  basis: "source_table" | "source_table_default_schema" | "file_basename" | "none";
  note: string;
}

/**
 * Task #465 — column list for a must-land object. `from_qvd_header` means a
 * converted copy of the object's QVD supplied its parsed header (metadata
 * only — data pages are never sampled). Anything else is an explicit
 * unknown with the reason; nothing is guessed.
 */
export interface LandingColumnEvidence {
  status: "from_qvd_header" | "unknown";
  columns?: LandingColumnSpec[];
  /** Row count of the converted copy, from the same header. */
  recordCount?: number;
  /** QVD basename whose parsed header supplied the columns. */
  sourceQvd?: string;
  /** Converted copies of this object's QVD disagree on the column list. */
  conflictingCopies?: boolean;
  note: string;
}

/**
 * Task #465 — refresh-cadence evidence. Load scripts do not carry reload
 * schedules (those live in the Qlik QMC scheduler), so the only stored
 * signal is the converted QVD copy's timestamp — surfaced as an
 * approximate freshness hint, never as a schedule. Everything else is an
 * explicit "unknown".
 */
export interface LandingRefreshEvidence {
  status: "qvd_copy_timestamp" | "unknown";
  /** Timestamp recorded for the converted QVD copy (see note for caveats). */
  qvdCopyTimestamp?: string;
  sourceQvd?: string;
  note: string;
}

/** Task #465 — the spec's preamble: what "landed" means for this workbook. */
export interface BronzeContract {
  title: string;
  statements: string[];
}

export type OpenQuestionType =
  | "unmapped_qvd"
  | "ambiguous_qvd"
  | "manual_review"
  | "identity_missing"
  | "path_unclear";

/**
 * One open question, grouped by EVIDENCE IDENTITY — the same object appears
 * in more than one row when different reports stored different facts for it
 * (e.g. the registry changed between conversions, so two apps saw different
 * ambiguous candidate sets, or producer guidance was mined later). Each
 * row's `apps` list names exactly the dashboards whose stored reports carry
 * THAT evidence; nothing is merged first-write-wins.
 */
export interface OpenQuestion {
  type: OpenQuestionType;
  /** QVD basename, table name, or source name — whatever is actually known. */
  object: string;
  /** Sentence composed ONLY from structured stored facts. */
  detail: string;
  /** ambiguous_qvd only: display identity of each tied registry candidate. */
  candidates?: string[];
  apps: LandingApp[];
  appCount: number;
}

export type AppSourceStatus = "must_land" | "already_cloud" | "open_question";

export interface AppSourceRow {
  name: string;
  kindLabel: string;
  status: AppSourceStatus;
  object: string;
  detail: string;
}

/**
 * Task #449 — per-app QVD-inventory confidence. "unconfirmed" means the
 * load script builds QVD paths through variables/loops/includes the static
 * scan cannot evaluate and no reviewer has confirmed the list — the app's
 * discovered sources below are real, but possibly INCOMPLETE.
 */
export interface AppQvdInventory {
  status: QvdInventoryStatusCode;
  /** Present when status === "unconfirmed": composed from caveat counts. */
  detail?: string;
}

export interface LandingRequirementsApp {
  id: string;
  name: string;
  sources: AppSourceRow[];
  qvdInventory: AppQvdInventory;
}

export interface NotAnalyzedApp {
  id: string;
  name: string;
  status: string;
  detail: string;
}

/** Task #449 — analyzed app whose QVD inventory is unconfirmed. */
export interface InventoryUnconfirmedApp {
  id: string;
  name: string;
  detail: string;
}

export interface LandingRequirements {
  generatedAt: string;
  basis: { analyzedApps: number; totalApps: number };
  /** On-prem objects the data team must land — most-blocking first. */
  landingOrder: LandingItem[];
  /** Objects already reachable without a gateway (nothing to move). */
  alreadyCloud: LandingItem[];
  openQuestions: OpenQuestion[];
  apps: LandingRequirementsApp[];
  notAnalyzed: NotAnalyzedApp[];
  /**
   * Task #449 — analyzed apps whose QVD list static analysis cannot fully
   * enumerate (variables/loops/includes) and no reviewer has confirmed.
   * Their discovered sources STAY in landingOrder/alreadyCloud — removing
   * them would hide real requirements; this category says "these apps may
   * need MORE than what is listed", by app name.
   */
  inventoryUnconfirmed: InventoryUnconfirmedApp[];
  /** Task #465 — preamble stating what this spec asks the data team for. */
  bronzeContract: BronzeContract;
}

/**
 * Task #465 — the bronze landing contract, verbatim in JSON, CSV
 * (`bronze_contract` rows), and the XLSX Summary sheet. Every sentence is
 * a claim about how VizShift already works (registry re-pointing,
 * header-only column evidence) — no capability is promised here.
 */
export const BRONZE_CONTRACT: BronzeContract = Object.freeze({
  title: "Bronze landing contract",
  statements: Object.freeze([
    "What this spec asks for: land each object below in the cloud as-is — same columns, same grain, one table per source object. That flat 1:1 landing (the \"bronze\" layer) is everything converted reports need to bind.",
    "Converted reports bind through the QVD Source Registry and report parameters. Once an object lands, re-point its registry mapping and re-download — visuals, measures, and layout do not change.",
    "If the data team later curates silver/gold tables (dedup, conformed dimensions, business rules), re-point the same mapping when they are ready. Nothing in the conversion locks the estate to the bronze shape.",
    "Suggested landing tables are naming suggestions only — the basis for each name is stated beside it, and renaming is free because reports re-point by mapping, not by name.",
    "Column lists are claimed only when VizShift read them from a converted QVD file's header (metadata only — data pages are never sampled). Every other row says unknown rather than guessing.",
    "Refresh cadence is never stored in load scripts — reload schedules live in the Qlik QMC scheduler. Where a converted QVD copy carries a timestamp it is shown as an approximate freshness hint; confirm actual schedules with Qlik ops.",
  ]) as string[],
});

// ─── Builder ────────────────────────────────────────────────────────────────

const DB_KINDS: Record<string, true> = {
  sql_server: true,
  fabric_warehouse: true,
  postgres: true,
  mysql: true,
  oracle: true,
  odbc: true,
};

type MTable = NonNullable<NonNullable<ConversionReport["mFidelity"]>["tables"]>[number];
type MDataSource = NonNullable<
  NonNullable<ConversionReport["mFidelity"]>["dataSources"]
>[number];

function normPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function lc(v: string | undefined): string {
  return (v ?? "").trim().toLowerCase();
}

/** Grouping identity for a landable source. Returns null when the source has
 * no actionable identity (those become open questions, never guesses). */
function identityKey(src: ManifestSource): string | null {
  if (DB_KINDS[src.effectiveKind]) {
    if (src.effectiveKind === "odbc") {
      if (!src.dsn) return null;
      return `odbc|${lc(src.dsn)}|${lc(src.table ?? src.displayName)}`;
    }
    if (src.effectiveKind === "oracle") {
      const anchor = src.tnsName ?? src.server;
      if (!anchor || !src.table) return null;
      return `oracle|${lc(anchor)}|${lc(src.serviceName)}|${lc(src.schema)}|${lc(src.table)}`;
    }
    if (!src.server || !src.database) return null;
    return `${src.effectiveKind}|${lc(src.server)}|${lc(src.database)}|${lc(src.schema)}|${lc(src.table ?? src.displayName)}`;
  }
  // Task #440 — REST endpoints: filePath is a URL, and URLs are
  // case-SENSITIVE past the host (normPath lowercases, which would merge
  // /Data and /data). Trim only; no filePath → identity unknown → open
  // question, same as DB sources with missing identity.
  if (src.effectiveKind === "rest") {
    if (!src.filePath) return null;
    return `rest|${src.filePath.trim()}`;
  }
  if (src.filePath) return `${src.effectiveKind}|${normPath(src.filePath)}`;
  return null;
}

function objectLabel(src: ManifestSource): string {
  if (DB_KINDS[src.effectiveKind]) {
    if (src.table) return src.schema ? `${src.schema}.${src.table}` : src.table;
    if (src.effectiveKind === "odbc" && src.dsn) return `ODBC DSN: ${src.dsn}`;
  }
  if (src.filePath) return src.filePath;
  return src.displayName;
}

function pushApp(apps: LandingApp[], app: LandingApp): void {
  if (!apps.some((a) => a.id === app.id)) apps.push(app);
}

function byImpactObjectKey(a: LandingItem, b: LandingItem): number {
  if (b.appCount !== a.appCount) return b.appCount - a.appCount;
  const o = a.object.localeCompare(b.object);
  if (o !== 0) return o;
  // Labels can legitimately collide (same table name on two servers) — the
  // full identity key keeps the workbook byte-deterministic.
  return a.key.localeCompare(b.key);
}

function byImpactObjectType(a: OpenQuestion, b: OpenQuestion): number {
  if (b.appCount !== a.appCount) return b.appCount - a.appCount;
  const o = a.object.localeCompare(b.object);
  if (o !== 0) return o;
  const t = a.type.localeCompare(b.type);
  if (t !== 0) return t;
  // Same object + type can occur twice with divergent evidence — keep the
  // workbook byte-deterministic.
  return a.detail.localeCompare(b.detail);
}

/** Detail sentence for an unmapped QVD, from stored guidance facts only. */
function unmappedQvdDetail(t: MTable): string {
  let d =
    "No registry mapping — the upstream system is unknown until an admin maps this QVD in the QVD Source Registry.";
  const g = t.guidance;
  if (g?.kind === "produced_by_job" && g.producerJobName) {
    d += ` A converted job ("${g.producerJobName}") STOREs this file — its load script names the true upstream.`;
  } else if (g?.kind === "produced_by_app" && g.producerApp) {
    d += ` The QVD header names its producing app: "${g.producerApp}".`;
  } else if (g?.kind === "suggestion_pending") {
    d += g.suggestionConfidence
      ? ` A ${g.suggestionConfidence}-confidence registry suggestion is pending admin review.`
      : " A registry suggestion is pending admin review.";
  }
  return d;
}

// ─── Task #465 — movement-spec derivation (suggestion + evidence) ───────────

/** One standalone-QVD conversion's column/timestamp facts for one item key. */
interface ColumnEvidenceCandidate {
  columns: LandingColumnSpec[];
  recordCount?: number;
  qvdCopyTimestamp?: string;
  sourceQvd: string;
  appName: string;
  jobId: string;
}

/**
 * T-SQL-identifier-safe name from a raw string: non [A-Za-z0-9_] runs → "_",
 * trimmed, ≤128 chars, digit-led names prefixed. Null when nothing usable
 * remains — the caller must disclose "no basis", never invent.
 */
/**
 * T-SQL/Fabric-safe identifier. Prefixing happens BEFORE the 128-char cap
 * (SQL Server's identifier limit) so a digit-leading 128-char input can
 * never overflow to 130. `changed` reports whether the emitted identifier
 * differs from the raw source string — callers must disclose that.
 */
function sanitizeSqlIdentifier(
  raw: string | undefined,
): { value: string; changed: boolean } | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return null;
  const prefixed = /^[0-9]/.test(cleaned) ? `t_${cleaned}` : cleaned;
  const value = prefixed.slice(0, 128);
  return { value, changed: value !== raw };
}

const ADJUSTED_NOTE =
  "The name was adjusted to a valid Lakehouse identifier (invalid characters replaced or length capped).";

const RENAME_FREELY =
  "A naming suggestion only — rename freely; converted reports re-point through the QVD Source Registry and parameters, not by name.";

/**
 * Deterministic landing-table suggestion; basis always named, never guessed.
 * NO fallback to the source's display name: stored `dataSources.name` is
 * connectionName || file basename || table name (conversion builder), so a
 * bare label is NOT verifiably a table name — those rows get basis "none".
 */
function deriveLandingTarget(it: LandingItem): LandingTargetSuggestion {
  if (it.table) {
    const table = sanitizeSqlIdentifier(it.table);
    if (table) {
      const schema = sanitizeSqlIdentifier(it.schema);
      if (schema) {
        const adjusted = table.changed || schema.changed;
        return {
          suggested: `${schema.value}.${table.value}`,
          basis: "source_table",
          note: [
            adjusted
              ? `Based on the source's own schema and table name. ${ADJUSTED_NOTE}`
              : "Keeps the source's own schema and table name under the bronze contract (land as-is).",
            RENAME_FREELY,
          ].join(" "),
        };
      }
      // A missing schema is absent evidence — "dbo" is the Fabric Lakehouse
      // DEFAULT standing in (the schema Lakehouse tables surface under via
      // the SQL analytics endpoint), and the basis + note say exactly that.
      return {
        suggested: `dbo.${table.value}`,
        basis: "source_table_default_schema",
        note: [
          table.changed
            ? `Based on the source's table name. ${ADJUSTED_NOTE}`
            : "Keeps the source's own table name.",
          'The source schema was not recorded, so the Fabric Lakehouse default schema "dbo" stands in as a placeholder — set the real schema when executing this spec.',
          RENAME_FREELY,
        ].join(" "),
      };
    }
  }
  if (it.dsn && !it.table) {
    return {
      basis: "none",
      note: "No table name in the stored evidence (query-based ODBC source) — name the landing table when executing this spec. Nothing is guessed.",
    };
  }
  if (it.filePath) {
    const base = it.filePath.replace(/\\/g, "/").split("/").pop() ?? "";
    const table = sanitizeSqlIdentifier(base.replace(/\.[A-Za-z0-9]+$/, ""));
    if (table) {
      return {
        suggested: `dbo.${table.value}`,
        basis: "file_basename",
        note: [
          'Named after the source file (one landed table per source file); "dbo" is the Fabric Lakehouse default schema, standing in as a placeholder.',
          ...(table.changed ? [ADJUSTED_NOTE] : []),
          RENAME_FREELY,
        ].join(" "),
      };
    }
  }
  return {
    basis: "none",
    note: "No upstream table name in the stored evidence — the source's display label is not verifiably a table name, so nothing is suggested. Name the landing table when executing this spec.",
  };
}

/** Order-insensitive column-list signature for conflict detection. */
function columnSignature(cols: LandingColumnSpec[]): string {
  return cols
    .map((c) => `${c.name.toLowerCase()}\u0001${c.qlikType}\u0001${c.powerBiType}`)
    .sort()
    .join("\u0002");
}

// Epoch normalization for the two stored copy-timestamp forms lives in
// @shared/movementFreshness (qvdTimestampEpochMs) so the landing spec and
// the landing-freshness assessor order copies identically.

/**
 * Canonical evidence = the candidate whose copy timestamp is latest by
 * EPOCH (mixed QVD/ISO formats compare correctly), job id as the
 * deterministic tie-break. `conflicting` flags any disagreement on the
 * column list itself.
 */
function pickColumnEvidence(
  cands: ColumnEvidenceCandidate[] | undefined,
): { canonical: ColumnEvidenceCandidate; conflicting: boolean } | null {
  if (!cands || cands.length === 0) return null;
  const sorted = cands.slice().sort((a, b) => {
    const ea = qvdTimestampEpochMs(a.qvdCopyTimestamp);
    const eb = qvdTimestampEpochMs(b.qvdCopyTimestamp);
    if (ea !== eb) {
      if (eb === null) return -1; // a has a timestamp, b doesn't → a first
      if (ea === null) return 1;
      return eb - ea; // latest first
    }
    return a.jobId.localeCompare(b.jobId);
  });
  const canonical = sorted[0];
  const sig = columnSignature(canonical.columns);
  const conflicting = sorted.some((c) => columnSignature(c.columns) !== sig);
  return { canonical, conflicting };
}

function deriveColumnEvidence(
  it: LandingItem,
  picked: { canonical: ColumnEvidenceCandidate; conflicting: boolean } | null,
): LandingColumnEvidence {
  if (picked) {
    const { canonical, conflicting } = picked;
    const rows =
      typeof canonical.recordCount === "number"
        ? `${canonical.recordCount} rows`
        : "row count unknown";
    let note = `Columns read from the parsed QVD header of "${canonical.sourceQvd}" (converted as "${canonical.appName}"): ${canonical.columns.length} columns, ${rows} in that copy. Header metadata only — data pages were never sampled, and the live estate may have rebuilt the file since.`;
    if (conflicting) {
      note +=
        " CAUTION: another converted copy of this object's QVD reports a DIFFERENT column list — verify against the producing system before landing.";
    }
    return {
      status: "from_qvd_header",
      columns: canonical.columns,
      ...(typeof canonical.recordCount === "number"
        ? { recordCount: canonical.recordCount }
        : {}),
      sourceQvd: canonical.sourceQvd,
      ...(conflicting ? { conflictingCopies: true } : {}),
      note,
    };
  }
  if (it.viaQvd) {
    return {
      status: "unknown",
      note: "Unknown — dashboards reach this object through a QVD, but no converted copy of that QVD file exists, so its header was never parsed. Convert the QVD file itself to capture the column list; nothing is guessed.",
    };
  }
  return {
    status: "unknown",
    note: "Unknown — this source is read directly from the upstream system and VizShift never connects to live sources. The upstream table itself defines the columns to land (land it as-is under the bronze contract).",
  };
}

const CADENCE_UNKNOWN_NOTE =
  "Unknown — reload cadence lives in the Qlik QMC scheduler, not in anything VizShift parses. Confirm the task schedule with Qlik ops before planning the landed table's refresh.";

function deriveRefreshEvidence(
  picked: { canonical: ColumnEvidenceCandidate; conflicting: boolean } | null,
): LandingRefreshEvidence {
  const ts = picked?.canonical.qvdCopyTimestamp;
  if (picked && ts) {
    return {
      status: "qvd_copy_timestamp",
      qvdCopyTimestamp: ts,
      sourceQvd: picked.canonical.sourceQvd,
      note: `No reload schedule exists in stored evidence — schedules live in the Qlik QMC scheduler; confirm with Qlik ops. Freshness hint only: the converted copy of "${picked.canonical.sourceQvd}" carried timestamp ${ts} (the QVD header's build time when the file recorded one; conversions of headerless files record the conversion time instead — treat as approximate).`,
    };
  }
  return { status: "unknown", note: CADENCE_UNKNOWN_NOTE };
}

export function buildLandingRequirements(
  jobs: ConversionJob[],
  opts?: {
    /**
     * Task #449 — jobId → stored confirmation facts (qvd_inventory_reviews).
     * Absent map = no confirmations; status derivation still runs so
     * variable/loop apps surface as unconfirmed.
     */
    inventoryReviews?: ReadonlyMap<string, { scriptSha256: string }>;
  },
): LandingRequirements {
  const landing: Record<string, LandingItem> = {};
  const cloud: Record<string, LandingItem> = {};
  const questions: Record<string, OpenQuestion> = {};
  const apps: LandingRequirementsApp[] = [];
  const notAnalyzed: NotAnalyzedApp[] = [];
  const inventoryUnconfirmed: InventoryUnconfirmedApp[] = [];
  // Task #465 — item key → column/timestamp evidence from standalone-QVD
  // conversions (the only shape whose dataTypeMapping provably describes
  // ONE table: the QVD header's own fields).
  const columnEvidenceByKey: Record<string, ColumnEvidenceCandidate[]> = {};

  let analyzedApps = 0;

  const addQuestion = (
    type: OpenQuestionType,
    object: string,
    detail: string,
    app: LandingApp,
    candidates?: string[],
  ): void => {
    // Group by evidence identity, not just (type, object): merging on the
    // object alone would keep only the FIRST report's detail/candidates
    // while the app count implied the evidence applied to every dashboard.
    // Candidate order is irrelevant to identity (sorted for the signature),
    // but the displayed array keeps the stored order of its own group.
    const evidenceSig = `${detail}\u0001${(candidates ?? []).slice().sort().join("\u0001")}`;
    const qk = `${type}|${object.toLowerCase()}|${evidenceSig}`;
    const existing = questions[qk];
    if (existing) {
      pushApp(existing.apps, app);
      existing.appCount = existing.apps.length;
    } else {
      questions[qk] = {
        type,
        object,
        detail,
        ...(candidates && candidates.length > 0 ? { candidates } : {}),
        apps: [app],
        appCount: 1,
      };
    }
  };

  for (const job of jobs) {
    const app: LandingApp = { id: job.id, name: job.name };
    const mFidelity = job.conversionReport?.mFidelity;
    if (!mFidelity) {
      notAnalyzed.push({
        id: job.id,
        name: job.name,
        status: job.status ?? "unknown",
        detail: `No load-script analysis available (job status: ${job.status ?? "unknown"}).`,
      });
      continue;
    }
    analyzedApps++;

    const manifest = buildDeploymentManifest(job.conversionReport);
    const raw = mFidelity.dataSources ?? [];
    // The manifest sorts its sources (gateway-required first); rebuild the
    // manifest-row → raw-row association by name, consuming duplicates in
    // original order.
    const rawByName: Record<string, MDataSource[]> = {};
    for (const d of raw) {
      (rawByName[d.name] ??= []).push(d);
    }
    const appRows: AppSourceRow[] = [];

    // Task #465 — column evidence exists ONLY when this job is a standalone
    // .qvd conversion: exactly one analyzed table, stamped
    // provenance="standalone_upload" (absent on legacy reports → no claim),
    // exactly one dataSources row, and a persisted dataTypeMapping. App
    // (.qvw/.qvf) jobs also carry a dataTypeMapping, but theirs mixes every
    // table in the app — attributing it to one source would be fabrication.
    const tablesArr = mFidelity.tables ?? [];
    const soleTable = tablesArr.length === 1 ? tablesArr[0] : undefined;
    const dtm = job.conversionReport?.dataTypeMapping ?? [];
    const qvdMeta = job.conversionReport?.qvdMetadata;
    const standaloneEvidence: ColumnEvidenceCandidate | null =
      soleTable !== undefined &&
      soleTable.provenance === "standalone_upload" &&
      soleTable.sourceKind === "qvd" &&
      raw.length === 1 &&
      dtm.length > 0
        ? {
            columns: dtm.map((m) => ({
              name: m.sourceField,
              qlikType: m.sourceType,
              powerBiType: m.targetType,
            })),
            ...(typeof qvdMeta?.recordCount === "number"
              ? { recordCount: qvdMeta.recordCount }
              : {}),
            ...(qvdMeta?.creationTime ? { qvdCopyTimestamp: qvdMeta.creationTime } : {}),
            sourceQvd: soleTable.qvdBasename ?? soleTable.tableName,
            appName: job.name,
            jobId: job.id,
          }
        : null;

    // QVD-specific open questions come from the per-table rows, which carry
    // the basename + producer/ambiguity guidance the dataSources rows lack.
    // Track which table names actually produced a question so the synthetic
    // "Manual review: <table>" dataSources mirror can be skipped ONLY when
    // its richer table-level twin really exists (never assume).
    const qvdQuestionTables = new Set<string>();
    for (const t of mFidelity.tables ?? []) {
      if (t.reason === "qvd_registry_ambiguous") {
        qvdQuestionTables.add(t.tableName);
        const object = t.qvdBasename ?? t.tableName;
        const cands = t.guidance?.ambiguousPatterns ?? [];
        addQuestion(
          "ambiguous_qvd",
          object,
          `${cands.length || "Multiple"} registry mappings tie for this QVD and the stored evidence cannot tell them apart — pin a directory or content fingerprint in the QVD Source Registry to disambiguate. The conversion did NOT bind (honest placeholder).`,
          app,
          cands,
        );
        appRows.push({
          name: object,
          kindLabel: "QVD (ambiguous registry match)",
          status: "open_question",
          object,
          detail: cands.length > 0 ? `Tied candidates: ${cands.join("; ")}` : "Tied registry candidates.",
        });
      } else if (t.reason === "qvd_requires_upstream_conversion") {
        qvdQuestionTables.add(t.tableName);
        const object = t.qvdBasename ?? t.tableName;
        addQuestion("unmapped_qvd", object, unmappedQvdDetail(t), app);
        appRows.push({
          name: object,
          kindLabel: "QVD (unmapped)",
          status: "open_question",
          object,
          detail: unmappedQvdDetail(t),
        });
      }
    }

    for (const src of manifest.sources) {
      const rawBucket = rawByName[src.displayName];
      // Contract guard — every manifest row must come from a raw row.
      if (!rawBucket || rawBucket.length === 0) {
        throw new Error(
          "landingRequirements: manifest source has no matching dataSources row — refusing to mis-attribute sources",
        );
      }
      // Same-named rows can carry different facts and the manifest sort can
      // reorder them relative to raw order — prefer the raw row whose
      // effective kind (upstreamKind ?? kind, the manifest's own rule)
      // matches, so kind-derived facts (viaQvd) never cross-attribute.
      let rawIdx = rawBucket.findIndex((d) => (d.upstreamKind ?? d.kind) === src.effectiveKind);
      if (rawIdx < 0) rawIdx = 0;
      const rawSrc: MDataSource = rawBucket.splice(rawIdx, 1)[0];

      if (src.unresolved) {
        // QVD flavors are normally emitted (richer) from the table rows —
        // but only skip when that twin question really exists. A stored
        // report carrying the synthetic dataSources row WITHOUT its table
        // row (drift/legacy shape) must still surface — never drop it.
        if (
          src.reason === "qvd_registry_ambiguous" ||
          src.reason === "qvd_requires_upstream_conversion"
        ) {
          const tableName = src.displayName.replace(/^Manual review: /, "");
          if (qvdQuestionTables.has(tableName)) continue;
          const qType: OpenQuestionType =
            src.reason === "qvd_registry_ambiguous" ? "ambiguous_qvd" : "unmapped_qvd";
          const detail =
            qType === "ambiguous_qvd"
              ? "Multiple registry mappings tie for this QVD — pin a directory or content fingerprint in the QVD Source Registry to disambiguate. (Table-level guidance is missing from this stored report.)"
              : "No registry mapping — the upstream system is unknown until an admin maps this QVD in the QVD Source Registry. (Table-level guidance is missing from this stored report.)";
          addQuestion(qType, tableName, detail, app);
          appRows.push({
            name: src.displayName,
            kindLabel: src.kindLabel,
            status: "open_question",
            object: tableName,
            detail,
          });
          continue;
        }
        const object = src.displayName.replace(/^Manual review: /, "");
        const detail = `Needs manual completion in Power BI before its upstream is known${src.reason ? ` (reason: ${src.reason})` : ""}.`;
        addQuestion("manual_review", object, detail, app);
        appRows.push({
          name: src.displayName,
          kindLabel: src.kindLabel,
          status: "open_question",
          object,
          detail,
        });
        continue;
      }

      const key = identityKey(src);
      if (key === null) {
        // Real source, but its identity was never recorded — an open
        // question, never a guessed landing row.
        const detail =
          src.parameterNames.length > 0
            ? `The exact server/database strings live in report parameters (${src.parameterNames.join(", ")}) — read the values in Power BI Desktop (Manage Parameters) or re-run the conversion to capture identity.`
            : "This report predates source-identity capture — the exact server/database strings weren't recorded. Re-run the conversion to populate them.";
        addQuestion("identity_missing", src.displayName, detail, app);
        appRows.push({
          name: src.displayName,
          kindLabel: src.kindLabel,
          status: "open_question",
          object: src.displayName,
          detail,
        });
        continue;
      }

      if (src.gateway === "depends") {
        // e.g. lib:// paths — the manifest already composed the honest note.
        addQuestion("path_unclear", objectLabel(src), src.gatewayNote, app);
        appRows.push({
          name: src.displayName,
          kindLabel: src.kindLabel,
          status: "open_question",
          object: objectLabel(src),
          detail: src.gatewayNote,
        });
        continue;
      }

      const bucket = src.gateway === "required" ? landing : cloud;
      const existing = bucket[key];
      if (existing) {
        pushApp(existing.apps, app);
        existing.appCount = existing.apps.length;
        existing.viaQvd = existing.viaQvd || rawSrc.kind === "qvd";
      } else {
        bucket[key] = {
          key,
          object: objectLabel(src),
          kind: src.effectiveKind,
          kindLabel: src.kindLabel,
          server: src.server,
          database: src.database,
          schema: src.schema,
          table: src.table,
          dsn: src.dsn,
          tnsName: src.tnsName,
          serviceName: src.serviceName,
          filePath: src.filePath,
          apps: [app],
          appCount: 1,
          viaQvd: rawSrc.kind === "qvd",
          gateway: src.gateway,
        };
      }
      // Task #465 — attach the standalone-QVD evidence to must-land items
      // (cloud-reachable rows have nothing to move, so no spec fields).
      if (standaloneEvidence && src.gateway === "required") {
        (columnEvidenceByKey[key] ??= []).push(standaloneEvidence);
      }
      appRows.push({
        name: src.displayName,
        kindLabel: src.kindLabel,
        status: src.gateway === "required" ? "must_land" : "already_cloud",
        object: objectLabel(src),
        detail: src.gatewayNote,
      });
    }

    // Bidirectional guard: if a future manifest change ever FILTERS rows
    // instead of mapping 1:1, leftover raw rows would be silent drops.
    for (const name of Object.keys(rawByName)) {
      if (rawByName[name].length > 0) {
        throw new Error(
          "landingRequirements: dataSources row(s) missing from the deployment manifest — refusing to silently drop sources",
        );
      }
    }

    // Task #449 — QVD-inventory confidence for this analyzed app. Derived
    // from the stored script + any confirmation row; an unconfirmed app's
    // sources above remain listed (they are real facts), the flag says the
    // list may be INCOMPLETE.
    const inv = deriveQvdInventoryStatus(
      job.conversionReport?.qvdMetadata?.loadScript,
      opts?.inventoryReviews?.get(job.id) ?? null,
    );
    const qvdInventory: AppQvdInventory =
      inv.status === "unconfirmed"
        ? { status: inv.status, detail: describeQvdInventoryCaveats(inv.caveats) }
        : { status: inv.status };
    if (inv.status === "unconfirmed") {
      inventoryUnconfirmed.push({
        id: job.id,
        name: job.name,
        detail: qvdInventory.detail!,
      });
    }

    apps.push({ id: job.id, name: job.name, sources: appRows, qvdInventory });
  }

  inventoryUnconfirmed.sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );

  // Task #465 — decorate must-land rows with the movement-spec fields.
  // Every field is deterministic and disclosure-first: suggestions carry
  // their basis, absent evidence says "unknown" with the reason.
  const landingOrder = Object.values(landing)
    .sort(byImpactObjectKey)
    .map((it) => {
      const picked = pickColumnEvidence(columnEvidenceByKey[it.key]);
      return {
        ...it,
        landingTarget: deriveLandingTarget(it),
        columnEvidence: deriveColumnEvidence(it, picked),
        refreshEvidence: deriveRefreshEvidence(picked),
      };
    });

  return {
    generatedAt: new Date().toISOString(),
    basis: { analyzedApps, totalApps: jobs.length },
    landingOrder,
    alreadyCloud: Object.values(cloud).sort(byImpactObjectKey),
    openQuestions: Object.values(questions).sort(byImpactObjectType),
    apps,
    notAnalyzed,
    inventoryUnconfirmed,
    bronzeContract: BRONZE_CONTRACT,
  };
}

// ─── CSV export ─────────────────────────────────────────────────────────────

const CSV_HEADER = [
  "category",
  "rank",
  "object",
  "kind",
  "server",
  "database",
  "schema",
  "table_or_path",
  "dashboards_affected",
  "dashboards",
  "question_type",
  "detail",
  // Task #465 — movement-spec columns (blank outside must_land rows).
  // basis + note travel WITH the suggestion so the flat file is
  // self-describing: a reader can tell a verified source schema/table from
  // a "dbo" default placeholder, a file-name derivation, or an honest none.
  "suggested_landing_table",
  "landing_target_basis",
  "landing_target_note",
  "columns_from_qvd_header",
  "column_evidence",
  "refresh_evidence",
];

/** "name (QLIKTYPE -> PowerBiType); …" — one cell, shared by CSV and XLSX. */
function columnListCell(it: LandingItem): string {
  return (it.columnEvidence?.columns ?? [])
    .map((c) => `${c.name} (${c.qlikType} -> ${c.powerBiType})`)
    .join("; ");
}

function itemCsvRow(category: string, rank: number | "", it: LandingItem): string {
  return [
    category,
    rank,
    csvField(it.object),
    csvField(it.kindLabel),
    csvField(it.server ?? ""),
    csvField(it.database ?? ""),
    csvField(it.schema ?? ""),
    csvField(it.table ?? it.filePath ?? it.dsn ?? ""),
    it.appCount,
    csvField(it.apps.map((a) => a.name).join("; ")),
    "",
    csvField(it.viaQvd ? "Currently reaches dashboards via a QVD" : ""),
    csvField(it.landingTarget?.suggested ?? ""),
    csvField(it.landingTarget?.basis ?? ""),
    csvField(it.landingTarget?.note ?? ""),
    csvField(columnListCell(it)),
    csvField(it.columnEvidence?.note ?? ""),
    csvField(it.refreshEvidence?.note ?? ""),
  ].join(",");
}

export function landingRequirementsToCsv(lr: LandingRequirements): string {
  const lines = [CSV_HEADER.join(",")];
  // Task #465 — the contract travels INSIDE the flat file (same reasoning
  // as the inventory_unconfirmed rows): its own category, one statement per
  // row, so a spreadsheet reader sees the spec's terms before the data.
  // Unconditional: the contract states what the spec MEANS, so even an
  // all-cloud or empty export must carry its own terms.
  for (const s of lr.bronzeContract.statements) {
    lines.push(
      [
        "bronze_contract",
        "",
        csvField(lr.bronzeContract.title),
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        csvField(s),
        "",
        "",
        "",
        "",
        "",
        "",
      ].join(","),
    );
  }
  lr.landingOrder.forEach((it, i) => lines.push(itemCsvRow("must_land", i + 1, it)));
  for (const it of lr.alreadyCloud) lines.push(itemCsvRow("already_cloud", "", it));
  for (const q of lr.openQuestions) {
    lines.push(
      [
        "open_question",
        "",
        csvField(q.object),
        "",
        "",
        "",
        "",
        "",
        q.appCount,
        csvField(q.apps.map((a) => a.name).join("; ")),
        csvField(q.type),
        csvField(q.candidates?.length ? `${q.detail} Candidates: ${q.candidates.join("; ")}` : q.detail),
        "",
        "",
        "",
        "",
        "",
        "",
      ].join(","),
    );
  }
  // Task #449 — apps whose QVD list is unconfirmed get their own category:
  // their sources above are real but possibly incomplete, and a flat export
  // must carry that caveat inside the file, not just on the web page.
  for (const u of lr.inventoryUnconfirmed) {
    lines.push(
      [
        "inventory_unconfirmed",
        "",
        csvField(u.name),
        "",
        "",
        "",
        "",
        "",
        "",
        csvField(u.name),
        "qvd_inventory_unconfirmed",
        csvField(u.detail),
        "",
        "",
        "",
        "",
        "",
        "",
      ].join(","),
    );
  }
  for (const n of lr.notAnalyzed) {
    lines.push(
      [
        "not_analyzed",
        "",
        csvField(n.name),
        "",
        "",
        "",
        "",
        "",
        "",
        csvField(n.name),
        "",
        csvField(n.detail),
        "",
        "",
        "",
        "",
        "",
        "",
      ].join(","),
    );
  }
  return lines.join("\n") + "\n";
}

// ─── XLSX export ────────────────────────────────────────────────────────────

/** Excel sheet names: ≤31 chars, no []:*?/\ — dedupe with a numeric suffix. */
export function sanitizeSheetName(name: string, taken: Set<string>): string {
  let base = name.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim();
  if (!base) base = "App";
  base = base.slice(0, 31).trim();
  let candidate = base;
  let n = 2;
  while (taken.has(candidate.toLowerCase())) {
    const suffix = ` (${n})`;
    candidate = base.slice(0, 31 - suffix.length).trimEnd() + suffix;
    n++;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Multi-sheet workbook: Summary, Landing order, Already cloud, Open
 * questions, Not analyzed (when present), then one sheet per analyzed app.
 *
 * Injection note: every cell is written as a plain string/number value —
 * exceljs stores strings as inert shared strings (never formulas), so no
 * `'` prefix is needed here (the CSV path still defends itself).
 */
export async function landingRequirementsToXlsx(lr: LandingRequirements): Promise<Buffer> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.created = new Date(lr.generatedAt);

  const addHeader = (ws: import("exceljs").Worksheet, cols: string[]): void => {
    const row = ws.addRow(cols);
    row.font = { bold: true };
  };

  const taken = new Set<string>();

  // Reserve the fixed sheet names first so an app named "Summary" can't
  // collide with them.
  const summaryName = sanitizeSheetName("Summary", taken);
  const landingName = sanitizeSheetName("Landing order", taken);
  const cloudName = sanitizeSheetName("Already cloud", taken);
  const questionsName = sanitizeSheetName("Open questions", taken);
  const notAnalyzedName =
    lr.notAnalyzed.length > 0 ? sanitizeSheetName("Not analyzed", taken) : null;
  const unconfirmedName =
    lr.inventoryUnconfirmed.length > 0
      ? sanitizeSheetName("Unconfirmed QVD lists", taken)
      : null;

  const summary = wb.addWorksheet(summaryName);
  summary.columns = [{ width: 44 }, { width: 18 }];
  summary.addRow(["Cloud landing requirements"]).font = { bold: true, size: 14 };
  summary.addRow([`Generated ${lr.generatedAt}`]);
  summary.addRow([
    `Basis: ${lr.basis.analyzedApps} of ${lr.basis.totalApps} conversion jobs have load-script analysis. Every number below is derived from stored conversion analyses — nothing is estimated.`,
  ]);
  summary.addRow([]);
  // Task #465 — the spec's terms sit on the Summary sheet, above the counts.
  summary.addRow([lr.bronzeContract.title]).font = { bold: true };
  for (const s of lr.bronzeContract.statements) {
    summary.addRow([s]);
  }
  summary.addRow([]);
  summary.addRow(["Objects that must land in the cloud", lr.landingOrder.length]);
  summary.addRow(["Objects already cloud-reachable", lr.alreadyCloud.length]);
  summary.addRow(["Open questions", lr.openQuestions.length]);
  summary.addRow(["Apps analyzed", lr.basis.analyzedApps]);
  summary.addRow(["Apps without analysis", lr.notAnalyzed.length]);
  summary.addRow([
    "Apps with unconfirmed QVD inventory",
    lr.inventoryUnconfirmed.length,
  ]);

  const landing = wb.addWorksheet(landingName);
  landing.columns = [
    { width: 6 },
    { width: 36 },
    { width: 26 },
    { width: 26 },
    { width: 18 },
    { width: 14 },
    { width: 40 },
    { width: 10 },
    { width: 44 },
    { width: 30 },
    { width: 24 },
    { width: 70 },
    { width: 60 },
    { width: 70 },
    { width: 70 },
  ];
  addHeader(landing, [
    "Rank",
    "Object",
    "Kind",
    "Server",
    "Database",
    "Schema",
    "Table / path",
    "Apps",
    "Dashboards affected",
    "Suggested landing table",
    "Naming basis",
    "Naming note",
    "Columns (QVD header)",
    "Column evidence",
    "Refresh evidence",
  ]);
  lr.landingOrder.forEach((it, i) => {
    landing.addRow([
      i + 1,
      it.object + (it.viaQvd ? " (via QVD)" : ""),
      it.kindLabel,
      it.server ?? "",
      it.database ?? "",
      it.schema ?? "",
      it.table ?? it.filePath ?? it.dsn ?? "",
      it.appCount,
      it.apps.map((a) => a.name).join("; "),
      it.landingTarget?.suggested ?? "",
      it.landingTarget?.basis ?? "",
      it.landingTarget?.note ?? "",
      columnListCell(it),
      it.columnEvidence?.note ?? "",
      it.refreshEvidence?.note ?? "",
    ]);
  });

  const cloudWs = wb.addWorksheet(cloudName);
  cloudWs.columns = [{ width: 40 }, { width: 28 }, { width: 10 }, { width: 44 }];
  addHeader(cloudWs, ["Object", "Kind", "Apps", "Dashboards"]);
  for (const it of lr.alreadyCloud) {
    cloudWs.addRow([it.object, it.kindLabel, it.appCount, it.apps.map((a) => a.name).join("; ")]);
  }

  const qWs = wb.addWorksheet(questionsName);
  qWs.columns = [{ width: 34 }, { width: 20 }, { width: 10 }, { width: 40 }, { width: 70 }];
  addHeader(qWs, ["Object", "Question type", "Apps", "Dashboards", "Detail"]);
  for (const q of lr.openQuestions) {
    qWs.addRow([
      q.object,
      q.type,
      q.appCount,
      q.apps.map((a) => a.name).join("; "),
      q.candidates?.length ? `${q.detail} Candidates: ${q.candidates.join("; ")}` : q.detail,
    ]);
  }

  if (notAnalyzedName) {
    const naWs = wb.addWorksheet(notAnalyzedName);
    naWs.columns = [{ width: 40 }, { width: 16 }, { width: 60 }];
    addHeader(naWs, ["App", "Status", "Detail"]);
    for (const n of lr.notAnalyzed) {
      naWs.addRow([n.name, n.status, n.detail]);
    }
  }

  // Task #449 — apps whose QVD list static analysis cannot fully enumerate
  // and no reviewer has confirmed. Their sources appear on their own sheets
  // (real facts) — this sheet says those lists may be incomplete.
  if (unconfirmedName) {
    const uWs = wb.addWorksheet(unconfirmedName);
    uWs.columns = [{ width: 40 }, { width: 100 }];
    addHeader(uWs, ["App", "Why the QVD list is unconfirmed"]);
    for (const u of lr.inventoryUnconfirmed) {
      uWs.addRow([u.name, u.detail]);
    }
  }

  for (const app of lr.apps) {
    const ws = wb.addWorksheet(sanitizeSheetName(app.name, taken));
    ws.columns = [{ width: 34 }, { width: 28 }, { width: 16 }, { width: 36 }, { width: 70 }];
    // Task #449 — per-app banner ABOVE the source table: readers of a single
    // sheet must see the incompleteness caveat without visiting the summary.
    if (app.qvdInventory.status === "unconfirmed") {
      const banner = ws.addRow([
        `QVD inventory unconfirmed — ${app.qvdInventory.detail ?? "the extracted QVD list may be incomplete."}`,
      ]);
      banner.font = { bold: true, color: { argb: "FF9C4500" } };
      ws.addRow([]);
    }
    addHeader(ws, ["Source", "Kind", "Status", "Object", "Detail"]);
    for (const s of app.sources) {
      ws.addRow([s.name, s.kindLabel, s.status, s.object, s.detail]);
    }
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}

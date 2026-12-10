/**
 * Task #498 — "Where your data lives" posture classifier.
 *
 * Buckets every recorded data source of a converted app into an honest
 * data-location posture, built ONLY from persisted conversion facts
 * (`mFidelity.dataSources`, classified through the deployment manifest's
 * gateway rules — one implementation, no drift) plus, for QVD-backed
 * sources, live registry/movement facts the SERVER resolves and passes in
 * (`LiveQvdBindingFacts`). This module stays pure so the client, the
 * per-job route, and the estate roll-up all share one vocabulary.
 *
 * Honesty contract:
 *  - `unknown` is a first-class bucket, never silently promoted. Every
 *    unknown row says WHY it can't be classified.
 *  - No latency/performance numbers are invented anywhere.
 *  - Buckets only ever move a source AWAY from plain "on-premises" when a
 *    verifiable fact supports it (a live cloud registry binding, or a
 *    run-keyed verified arrival in Fabric) — and both of those refined
 *    buckets still count as NOT-cloud until the re-point/re-run happens.
 *  - Zero on-premises sources is stated as a plain positive, not an alarm.
 *
 * Label single-sourcing (repo convention): the bucket→label map lives HERE
 * and only here; clients import it rather than re-inlining copies.
 */
import { buildDeploymentManifest } from "./deploymentManifest";
import type { ConversionReport } from "./schema";

type MFidelity = NonNullable<ConversionReport["mFidelity"]>;
export type RawDataSource = MFidelity["dataSources"][number];

export type DataLocationBucket =
  | "cloud"
  | "on_prem"
  | "moved_awaiting_repoint"
  | "repointed_rerun_needed"
  | "unknown";

export const DATA_LOCATION_BUCKET_LABELS: Record<DataLocationBucket, string> = {
  cloud: "Cloud",
  on_prem: "On-premises",
  moved_awaiting_repoint: "Moved — awaiting re-point",
  repointed_rerun_needed: "Re-pointed — re-run to adopt",
  unknown: "Unknown",
};

export type AppDataPosture =
  | "all_cloud"
  | "partial"
  | "on_prem"
  | "unknown"
  | "no_sources";

export const APP_DATA_POSTURE_LABELS: Record<AppDataPosture, string> = {
  all_cloud: "All cloud",
  partial: "Partly cloud",
  on_prem: "On-premises",
  unknown: "Unknown",
  no_sources: "No sources recorded",
};

/**
 * Live registry/movement facts for ONE qvd-kind source row, resolved
 * server-side (the shared matcher + movement state are server concerns).
 *
 *  - "unlinkable": the row is QVD-backed but no linkable original path was
 *    recorded (registry-bound file upstreams overwrite `filePath`), so
 *    live state honestly can't be shown.
 *  - `movedVerifiedAt` is set ONLY for a run-keyed verified arrival (the
 *    verification's jobInstanceId matches the item's lastRun) — the server
 *    enforces that rule; this module just trusts the field's presence.
 *  - Raw driver/API text (verification reasonDetail etc.) must never reach
 *    these facts — export-boundary rule.
 */
export interface LiveQvdBindingFacts {
  status: "matched" | "ambiguous" | "none" | "unlinkable";
  entryId?: string;
  liveUpstreamKind?: string;
  /** Live binding classifies as cloud (deployment-manifest gateway rules). */
  liveIsCloud?: boolean;
  /** Was this row registry-bound when the conversion was BUILT? */
  boundAtBuild?: boolean;
  /** Live mapping's kind/server/database/dsn differ from the build-time row. */
  changedSinceBuild?: boolean;
  /** ISO time of a run-keyed VERIFIED arrival in Fabric (parity check). */
  movedVerifiedAt?: string;
  /** "schema.table" the verification counted (landing-spec name — safe). */
  movedDestinationTable?: string;
  /** Microsoft-reported status of the last Copy run when NOT verified. */
  lastRunStatus?: string;
}

export interface DataLocationSourceRow {
  displayName: string;
  kindLabel: string;
  effectiveKind: string;
  bucket: DataLocationBucket;
  bucketLabel: string;
  /** One honest sentence explaining the bucket. */
  evidence: string;
  /** Optional secondary disclosure (drift, ambiguity, unverified move). */
  note?: string;
  registryBound: boolean;
  /** True when the parsed source was a QVD file (whatever it's bound to). */
  isQvdBacked: boolean;
  server?: string;
  database?: string;
  filePath?: string;
}

export interface DataLocationSummary {
  counts: Record<DataLocationBucket, number>;
  totalSources: number;
  appPosture: AppDataPosture;
  appPostureLabel: string;
  /** One–two sentences, safe to render verbatim. */
  verdict: string;
}

export interface DataLocationView {
  sources: DataLocationSourceRow[];
  summary: DataLocationSummary;
}

/**
 * Classify one raw dataSources row through the deployment manifest's
 * gateway rules. The manifest builder sorts its output, so we feed it a
 * single-row stub report — index pairing stays trivial and the gateway
 * classification (incl. file-path and REST nuances) has exactly one
 * implementation.
 */
function manifestRowFor(raw: RawDataSource) {
  const stub = { mFidelity: { dataSources: [raw] } } as unknown as ConversionReport;
  return buildDeploymentManifest(stub).sources[0];
}

function identityClause(m: {
  server?: string;
  database?: string;
  dsn?: string;
  filePath?: string;
}): string {
  if (m.server && m.database) return ` to reach ${m.server} / ${m.database}`;
  if (m.server) return ` to reach ${m.server}`;
  if (m.dsn) return ` (ODBC DSN "${m.dsn}")`;
  if (m.filePath) return ` to read ${m.filePath}`;
  return "";
}

function dateOnly(iso: string): string {
  const t = new Date(iso);
  return isNaN(t.getTime()) ? iso : t.toISOString().slice(0, 10);
}

export function classifySourceRow(
  raw: RawDataSource,
  live?: LiveQvdBindingFacts | null,
): DataLocationSourceRow {
  const m = manifestRowFor(raw);
  const isQvdBacked = raw.kind === "qvd";
  const base: Omit<DataLocationSourceRow, "bucket" | "bucketLabel" | "evidence"> = {
    displayName: m.displayName,
    kindLabel: m.kindLabel,
    effectiveKind: m.effectiveKind,
    registryBound: m.registryBound,
    isQvdBacked,
    ...(m.server ? { server: m.server } : {}),
    ...(m.database ? { database: m.database } : {}),
    ...(m.filePath ? { filePath: m.filePath } : {}),
  };

  const finish = (
    bucket: DataLocationBucket,
    evidence: string,
    note?: string,
  ): DataLocationSourceRow => ({
    ...base,
    bucket,
    bucketLabel: DATA_LOCATION_BUCKET_LABELS[bucket],
    evidence,
    ...(note ? { note } : {}),
  });

  // Live-state disclosures shared by several branches below. Only drift
  // notes — bucket promotion happens exclusively in the gateway-required
  // branch, so a drifted mapping can never silently improve the posture.
  const driftNote = (): string | undefined => {
    if (!live) return undefined;
    if (live.status === "ambiguous") {
      return "More than one registry mapping matches this QVD — resolve the ambiguity in the QVD Source Registry to track its cloud path.";
    }
    if (live.status === "unlinkable") {
      return "The original QVD path wasn't recorded in a linkable form, so live registry state can't be shown for this row.";
    }
    if (live.status === "none" && live.boundAtBuild) {
      return "The registry mapping this conversion used can no longer be found — it may have been deleted.";
    }
    if (live.status === "matched") {
      if (live.boundAtBuild && live.changedSinceBuild) {
        return "The registry mapping changed after this conversion was built — re-run the conversion to adopt the current binding.";
      }
      if (!live.boundAtBuild && !live.liveIsCloud) {
        return "A registry mapping now matches this QVD — re-run the conversion to bind it to its real upstream.";
      }
    }
    return undefined;
  };

  // 0) Evidence-backed refinements for QVD-backed rows that are NOT
  //    already cloud as-built (unresolved, lib://-ambiguous, and plain
  //    on-prem rows alike): a live cloud registry binding, or a run-keyed
  //    verified arrival in Fabric, is actionable regardless of how the
  //    build-time row classified. Both buckets still count as NOT-cloud.
  if (
    isQvdBacked &&
    live &&
    live.status === "matched" &&
    m.gateway !== "not_required"
  ) {
    if (live.liveIsCloud) {
      return finish(
        "repointed_rerun_needed",
        "The QVD Source Registry now maps this QVD to Microsoft Fabric, but this conversion predates that binding — re-run the conversion to adopt the cloud source.",
      );
    }
    if (live.movedVerifiedAt) {
      const where = live.movedDestinationTable ? ` (${live.movedDestinationTable})` : "";
      return finish(
        "moved_awaiting_repoint",
        `This QVD's data is in Fabric${where} — row-count parity vs the converted copy checked ${dateOnly(live.movedVerifiedAt)}. Re-point the mapping in the QVD Source Registry, then re-run, to finish the move.`,
      );
    }
  }

  // 1) Manual-completion rows: never presented as located anywhere.
  if (m.unresolved) {
    return finish(
      "unknown",
      "This table still needs manual completion in Power BI — its final data source isn't recorded yet, so its location can't be determined.",
      driftNote(),
    );
  }

  // 2) Gateway "depends": honestly unknown, with the reason.
  if (m.gateway === "depends") {
    const evidence =
      m.effectiveKind === "rest"
        ? m.filePath
          ? `Web API endpoint (${m.filePath}) — whether this is cloud or on-premises depends on where the endpoint is reachable from, which the recorded facts don't establish.`
          : "Web API — the endpoint URL wasn't visible in the Qlik script, so where this data lives can't be determined."
        : "The recorded facts don't establish whether this source lives on-premises or in the cloud.";
    return finish("unknown", evidence, driftNote());
  }

  // 3) Cloud (no gateway).
  if (m.gateway === "not_required") {
    let evidence: string;
    if (m.effectiveKind === "fabric_warehouse") {
      evidence = m.registryBound
        ? "Reads Microsoft Fabric — cloud endpoint, no gateway. Bound via the QVD Source Registry."
        : "Reads Microsoft Fabric — cloud endpoint, no gateway.";
    } else if (m.effectiveKind === "sharepoint") {
      evidence = "Reads SharePoint Online — cloud service, no gateway.";
    } else if (m.effectiveKind === "inline") {
      evidence = "Data is embedded in the report itself — nothing external to read.";
    } else {
      evidence = "Cloud endpoint — no on-premises gateway needed.";
    }
    return finish("cloud", evidence, driftNote());
  }

  // 4) Gateway required — on-premises today (the QVD refinements already
  //    returned above when a live matched mapping supported them).
  const onPremEvidence =
    isQvdBacked && !m.registryBound
      ? "Materialized QVD snapshot — workstation-local until the QVD is bound to its real upstream in the QVD Source Registry."
      : `Needs the on-premises data gateway${identityClause(m)}.`;

  // Unverified movement attempt is a disclosure, not a promotion.
  let note = driftNote();
  if (!note && live && live.status === "matched" && live.lastRunStatus) {
    note = `A data-move run is recorded (status: ${live.lastRunStatus}) but its arrival isn't verified — this source still counts as on-premises.`;
  }
  return finish("on_prem", onPremEvidence, note);
}

const EMPTY_COUNTS: Record<DataLocationBucket, number> = {
  cloud: 0,
  on_prem: 0,
  moved_awaiting_repoint: 0,
  repointed_rerun_needed: 0,
  unknown: 0,
};

export function summarizeDataLocation(rows: DataLocationSourceRow[]): DataLocationSummary {
  const counts: Record<DataLocationBucket, number> = { ...EMPTY_COUNTS };
  rows.forEach((r) => {
    counts[r.bucket] += 1;
  });
  const total = rows.length;
  const onPremish =
    counts.on_prem + counts.moved_awaiting_repoint + counts.repointed_rerun_needed;

  let appPosture: AppDataPosture;
  if (total === 0) appPosture = "no_sources";
  else if (counts.cloud === total) appPosture = "all_cloud";
  else if (counts.cloud > 0) appPosture = "partial";
  else if (onPremish > 0) appPosture = "on_prem";
  else appPosture = "unknown";

  let verdict: string;
  if (appPosture === "no_sources") {
    verdict =
      "No data sources are recorded for this app (older conversions may predate source capture).";
  } else if (appPosture === "all_cloud") {
    verdict =
      total === 1
        ? "Its only data source reads from the cloud — this app needs no on-premises gateway."
        : `All ${total} data sources read from the cloud — this app needs no on-premises gateway.`;
  } else if (appPosture === "unknown") {
    verdict = `Where this app's data lives can't be determined from recorded facts (${total} ${
      total === 1 ? "source" : "sources"
    }) — see each row's note.`;
  } else {
    const clauses: string[] = [];
    if (counts.moved_awaiting_repoint > 0) {
      clauses.push(
        `${counts.moved_awaiting_repoint} already ${
          counts.moved_awaiting_repoint === 1 ? "has" : "have"
        } verified data in Fabric awaiting re-point`,
      );
    }
    if (counts.repointed_rerun_needed > 0) {
      clauses.push(
        `${counts.repointed_rerun_needed} ${
          counts.repointed_rerun_needed === 1 ? "is" : "are"
        } re-pointed to the cloud — re-run to adopt`,
      );
    }
    if (counts.unknown > 0) {
      clauses.push(`${counts.unknown} can't be determined from recorded facts`);
    }
    verdict =
      `${onPremish} of ${total} data sources still read on-premises data and need the gateway` +
      (clauses.length > 0 ? `; ${clauses.join("; ")}` : "") +
      ".";
  }

  return {
    counts,
    totalSources: total,
    appPosture,
    appPostureLabel: APP_DATA_POSTURE_LABELS[appPosture],
    verdict,
  };
}

/** Classify a whole persisted report (live facts index-aligned with dataSources). */
export function classifyDataLocation(
  report: ConversionReport | null | undefined,
  liveByIndex?: Array<LiveQvdBindingFacts | null | undefined>,
): DataLocationView {
  const raw: RawDataSource[] = report?.mFidelity?.dataSources ?? [];
  const sources = raw.map((row, i) => classifySourceRow(row, liveByIndex?.[i]));
  return { sources, summary: summarizeDataLocation(sources) };
}

// ─── Estate roll-up ──────────────────────────────────────────────────────

export interface DataLocationAppRollup {
  jobId: string;
  jobName: string;
  posture: AppDataPosture;
  postureLabel: string;
  totalSources: number;
  counts: Record<DataLocationBucket, number>;
}

/** Short chip labels (count badges); full labels above for row badges. */
export const DATA_LOCATION_BUCKET_SHORT_LABELS: Record<DataLocationBucket, string> = {
  cloud: "cloud",
  on_prem: "on-prem",
  moved_awaiting_repoint: "moved",
  repointed_rerun_needed: "re-pointed",
  unknown: "unknown",
};

/** Captions for the estate roll-up tiles — single-sourced like all labels. */
export const DATA_LOCATION_ESTATE_TILE_LABELS = {
  allCloud: "All cloud",
  partial: "Partly cloud",
  onPrem: "On-premises",
  unknown: "Unknown / no sources",
} as const;

export interface DataLocationEstate {
  generatedAt: string;
  /** Completed apps counted (only they have persisted reports). */
  apps: number;
  appCounts: {
    allCloud: number;
    partial: number;
    onPrem: number;
    unknown: number;
    noSources: number;
  };
  sourceCounts: Record<DataLocationBucket, number>;
  /** One sentence for the headline card, safe to render verbatim. */
  headline: string;
  rows: DataLocationAppRollup[];
}

export function summarizeDataLocationEstate(
  rows: DataLocationAppRollup[],
  generatedAt: string,
): DataLocationEstate {
  const appCounts = { allCloud: 0, partial: 0, onPrem: 0, unknown: 0, noSources: 0 };
  const sourceCounts: Record<DataLocationBucket, number> = { ...EMPTY_COUNTS };
  rows.forEach((r) => {
    if (r.posture === "all_cloud") appCounts.allCloud += 1;
    else if (r.posture === "partial") appCounts.partial += 1;
    else if (r.posture === "on_prem") appCounts.onPrem += 1;
    else if (r.posture === "no_sources") appCounts.noSources += 1;
    else appCounts.unknown += 1;
    (Object.keys(sourceCounts) as DataLocationBucket[]).forEach((b) => {
      sourceCounts[b] += r.counts[b] ?? 0;
    });
  });

  const apps = rows.length;
  let headline: string;
  if (apps === 0) {
    headline = "No completed conversions yet — the data-location picture appears once apps convert.";
  } else if (appCounts.allCloud === apps) {
    headline = `All ${apps} converted ${apps === 1 ? "app reads" : "apps read"} only cloud data — no on-premises gateway needed anywhere.`;
  } else {
    const progress: string[] = [];
    if (sourceCounts.moved_awaiting_repoint > 0) {
      progress.push(`${sourceCounts.moved_awaiting_repoint} verified in Fabric awaiting re-point`);
    }
    if (sourceCounts.repointed_rerun_needed > 0) {
      progress.push(`${sourceCounts.repointed_rerun_needed} re-pointed awaiting re-run`);
    }
    headline =
      `${appCounts.allCloud} of ${apps} converted apps read only cloud data` +
      (progress.length > 0 ? ` (in flight: ${progress.join(", ")})` : "") +
      ".";
  }

  return { generatedAt, apps, appCounts, sourceCounts, headline, rows };
}

/**
 * Task #498 — unit tests for the pure "Where your data lives" classifier.
 *
 * Honesty edges pinned here:
 *  - unknown is never silently promoted (depends/unresolved stay unknown
 *    without live evidence), and cloud is never claimed from live facts
 *    alone — the two refinement buckets still count as NOT-cloud.
 *  - An as-built cloud row can never be "promoted" into re-run advice.
 *  - Unverified movement runs, ambiguous matches, vanished mappings, and
 *    unlinkable rows surface as disclosures, not bucket changes.
 */
import { describe, it, expect } from "vitest";
import {
  classifySourceRow,
  classifyDataLocation,
  summarizeDataLocation,
  summarizeDataLocationEstate,
  DATA_LOCATION_BUCKET_LABELS,
  type RawDataSource,
  type DataLocationSourceRow,
  type DataLocationAppRollup,
} from "./dataLocationPosture";

const fabricBound: RawDataSource = {
  name: "Sales.qvd",
  type: "database",
  kind: "qvd",
  upstreamKind: "fabric_warehouse",
  server: "wh1.datawarehouse.fabric.microsoft.com",
  database: "EstateWH",
  registryBound: true,
  filePath: "\\\\nas01\\extracts\\Sales.qvd",
};

const inlineRow: RawDataSource = { name: "Calendar", type: "table", kind: "inline" };

const sqlServerRow: RawDataSource = {
  name: "Orders",
  type: "database",
  kind: "sql_server",
  server: "sql01.corp.example.com",
  database: "ERP",
};

const unresolvedRest: RawDataSource = {
  name: "CRM feed",
  type: "web",
  kind: "rest",
  requiresManualCompletion: true,
  reason: "rest_authenticated",
};

const restWithUrl: RawDataSource = {
  name: "Tickets API",
  type: "web",
  kind: "rest",
  filePath: "https://api.example.org/v1/tickets",
};

const qvdUnboundUnc: RawDataSource = {
  name: "Facts.qvd",
  type: "file",
  kind: "qvd",
  filePath: "\\\\nas01\\extracts\\Facts.qvd",
};

const qvdUnboundLib: RawDataSource = {
  name: "Facts.qvd",
  type: "file",
  kind: "qvd",
  filePath: "lib://Extracts/Facts.qvd",
};

const qvdBoundSql: RawDataSource = {
  name: "Facts.qvd",
  type: "file",
  kind: "qvd",
  upstreamKind: "sql_server",
  server: "sql01",
  database: "DW",
  registryBound: true,
  filePath: "\\\\nas01\\extracts\\Facts.qvd",
};

describe("classifySourceRow — as-built buckets", () => {
  it("registry-bound Fabric row is cloud, crediting the binding", () => {
    const r = classifySourceRow(fabricBound);
    expect(r.bucket).toBe("cloud");
    expect(r.evidence).toContain("Microsoft Fabric");
    expect(r.evidence).toContain("QVD Source Registry");
    expect(r.isQvdBacked).toBe(true);
  });

  it("inline data is cloud (nothing external to read)", () => {
    const r = classifySourceRow(inlineRow);
    expect(r.bucket).toBe("cloud");
    expect(r.evidence).toContain("embedded in the report");
  });

  it("SQL Server row is on-prem and names the exact server/database", () => {
    const r = classifySourceRow(sqlServerRow);
    expect(r.bucket).toBe("on_prem");
    expect(r.evidence).toContain("sql01.corp.example.com / ERP");
    expect(r.evidence).toContain("gateway");
  });

  it("manual-completion rows are unknown, saying why", () => {
    const r = classifySourceRow(unresolvedRest);
    expect(r.bucket).toBe("unknown");
    expect(r.evidence).toContain("manual completion");
  });

  it("REST with a URL is unknown — location depends on reachability", () => {
    const r = classifySourceRow(restWithUrl);
    expect(r.bucket).toBe("unknown");
    expect(r.evidence).toContain("api.example.org");
    expect(r.evidence).toContain("recorded facts don't establish");
  });

  it("unbound QVD on a UNC path is an on-prem snapshot with registry guidance", () => {
    const r = classifySourceRow(qvdUnboundUnc);
    expect(r.bucket).toBe("on_prem");
    expect(r.evidence).toContain("Materialized QVD snapshot");
    expect(r.evidence).toContain("QVD Source Registry");
  });

  it("unbound QVD on a lib:// path is unknown (mount not resolvable)", () => {
    const r = classifySourceRow(qvdUnboundLib);
    expect(r.bucket).toBe("unknown");
  });

  it("registry-bound sql-upstream QVD is on-prem via the upstream identity", () => {
    const r = classifySourceRow(qvdBoundSql);
    expect(r.bucket).toBe("on_prem");
    expect(r.evidence).toContain("sql01 / DW");
  });
});

describe("classifySourceRow — live refinements (never silently cloud)", () => {
  it("live cloud mapping → re-pointed, re-run to adopt", () => {
    const r = classifySourceRow(qvdBoundSql, {
      status: "matched",
      liveIsCloud: true,
      boundAtBuild: true,
    });
    expect(r.bucket).toBe("repointed_rerun_needed");
    expect(r.evidence).toContain("re-run the conversion");
  });

  it("live cloud mapping upgrades even an unknown lib:// row", () => {
    const r = classifySourceRow(qvdUnboundLib, {
      status: "matched",
      liveIsCloud: true,
      boundAtBuild: false,
    });
    expect(r.bucket).toBe("repointed_rerun_needed");
  });

  it("verified arrival → moved-awaiting-repoint with the parity caveat", () => {
    const r = classifySourceRow(qvdBoundSql, {
      status: "matched",
      liveIsCloud: false,
      boundAtBuild: true,
      movedVerifiedAt: "2026-08-20T12:00:00Z",
      movedDestinationTable: "dbo.Facts",
    });
    expect(r.bucket).toBe("moved_awaiting_repoint");
    expect(r.evidence).toContain("row-count parity");
    expect(r.evidence).toContain("2026-08-20");
    expect(r.evidence).toContain("dbo.Facts");
  });

  it("an unverified Copy run stays on-prem, disclosed", () => {
    const r = classifySourceRow(qvdBoundSql, {
      status: "matched",
      liveIsCloud: false,
      boundAtBuild: true,
      lastRunStatus: "Completed",
    });
    expect(r.bucket).toBe("on_prem");
    expect(r.note).toContain("isn't verified");
    expect(r.note).toContain("Completed");
  });

  it("ambiguous live match keeps the as-built bucket and discloses it", () => {
    const r = classifySourceRow(qvdUnboundUnc, { status: "ambiguous", boundAtBuild: false });
    expect(r.bucket).toBe("on_prem");
    expect(r.note).toContain("More than one registry mapping");
  });

  it("a vanished mapping (bound at build, none now) is disclosed", () => {
    const r = classifySourceRow(qvdBoundSql, { status: "none", boundAtBuild: true });
    expect(r.bucket).toBe("on_prem");
    expect(r.note).toContain("no longer be found");
  });

  it("a drifted mapping is a note, never a bucket change", () => {
    const r = classifySourceRow(qvdBoundSql, {
      status: "matched",
      liveIsCloud: false,
      boundAtBuild: true,
      changedSinceBuild: true,
    });
    expect(r.bucket).toBe("on_prem");
    expect(r.note).toContain("changed after this conversion");
  });

  it("a newly matching mapping on an unbound row suggests re-run to bind", () => {
    const r = classifySourceRow(qvdUnboundUnc, {
      status: "matched",
      liveIsCloud: false,
      boundAtBuild: false,
    });
    expect(r.bucket).toBe("on_prem");
    expect(r.note).toContain("now matches this QVD");
  });

  it("unlinkable rows disclose that live state can't be shown", () => {
    const r = classifySourceRow(qvdBoundSql, { status: "unlinkable", boundAtBuild: true });
    expect(r.bucket).toBe("on_prem");
    expect(r.note).toContain("linkable form");
  });

  it("an as-built cloud row is never demoted into re-run advice", () => {
    const r = classifySourceRow(fabricBound, {
      status: "matched",
      liveIsCloud: true,
      boundAtBuild: true,
    });
    expect(r.bucket).toBe("cloud");
    expect(r.evidence).not.toContain("re-run");
  });

  it("an as-built cloud row with drifted live mapping keeps cloud + drift note", () => {
    const r = classifySourceRow(fabricBound, {
      status: "matched",
      liveIsCloud: false,
      boundAtBuild: true,
      changedSinceBuild: true,
    });
    expect(r.bucket).toBe("cloud");
    expect(r.note).toContain("changed after this conversion");
  });
});

function rowOf(bucket: DataLocationSourceRow["bucket"]): DataLocationSourceRow {
  return {
    displayName: "X",
    kindLabel: "K",
    effectiveKind: "sql_server",
    bucket,
    bucketLabel: DATA_LOCATION_BUCKET_LABELS[bucket],
    evidence: "e",
    registryBound: false,
    isQvdBacked: false,
  };
}

describe("summarizeDataLocation", () => {
  it("zero sources is stated plainly", () => {
    const s = summarizeDataLocation([]);
    expect(s.appPosture).toBe("no_sources");
    expect(s.verdict).toContain("No data sources are recorded");
  });

  it("all-cloud reads as a plain positive statement", () => {
    const s = summarizeDataLocation([rowOf("cloud"), rowOf("cloud")]);
    expect(s.appPosture).toBe("all_cloud");
    expect(s.verdict).toContain("no on-premises gateway");
  });

  it("single cloud source gets singular wording", () => {
    const s = summarizeDataLocation([rowOf("cloud")]);
    expect(s.verdict).toContain("Its only data source");
  });

  it("unknown-only never claims a location", () => {
    const s = summarizeDataLocation([rowOf("unknown")]);
    expect(s.appPosture).toBe("unknown");
    expect(s.verdict).toContain("can't be determined");
  });

  it("mixed estates count on-prem-ish sources and celebrate progress", () => {
    const s = summarizeDataLocation([
      rowOf("cloud"),
      rowOf("on_prem"),
      rowOf("moved_awaiting_repoint"),
      rowOf("unknown"),
    ]);
    expect(s.appPosture).toBe("partial");
    expect(s.verdict).toContain("2 of 4");
    expect(s.verdict).toContain("verified data in Fabric");
    expect(s.verdict).toContain("can't be determined");
  });

  it("no cloud at all is an on-prem posture", () => {
    const s = summarizeDataLocation([rowOf("on_prem")]);
    expect(s.appPosture).toBe("on_prem");
  });
});

describe("classifyDataLocation", () => {
  it("tolerates a missing report", () => {
    const v = classifyDataLocation(null);
    expect(v.sources).toEqual([]);
    expect(v.summary.appPosture).toBe("no_sources");
  });
});

describe("summarizeDataLocationEstate", () => {
  const app = (
    posture: DataLocationAppRollup["posture"],
    counts?: Partial<Record<string, number>>,
  ): DataLocationAppRollup => ({
    jobId: "j",
    jobName: "J",
    posture,
    postureLabel: posture,
    totalSources: 1,
    counts: {
      cloud: 0,
      on_prem: 0,
      moved_awaiting_repoint: 0,
      repointed_rerun_needed: 0,
      unknown: 0,
      ...(counts as Record<string, number>),
    },
  });

  it("counts apps per posture and sums source buckets", () => {
    const e = summarizeDataLocationEstate(
      [
        app("all_cloud", { cloud: 2 }),
        app("partial", { cloud: 1, on_prem: 1, moved_awaiting_repoint: 1 }),
        app("on_prem", { on_prem: 2 }),
        app("no_sources"),
      ],
      "2026-08-23T00:00:00Z",
    );
    expect(e.apps).toBe(4);
    expect(e.appCounts).toEqual({ allCloud: 1, partial: 1, onPrem: 1, unknown: 0, noSources: 1 });
    expect(e.sourceCounts.cloud).toBe(3);
    expect(e.sourceCounts.moved_awaiting_repoint).toBe(1);
    expect(e.headline).toContain("1 of 4");
    expect(e.headline).toContain("verified in Fabric awaiting re-point");
  });

  it("an all-cloud estate reads as a plain positive", () => {
    const e = summarizeDataLocationEstate([app("all_cloud", { cloud: 1 })], "t");
    expect(e.headline).toContain("no on-premises gateway needed anywhere");
  });

  it("an empty estate says so without inventing numbers", () => {
    const e = summarizeDataLocationEstate([], "t");
    expect(e.apps).toBe(0);
    expect(e.headline).toContain("No completed conversions yet");
  });
});

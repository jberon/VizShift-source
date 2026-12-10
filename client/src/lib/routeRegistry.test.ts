import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import {
  CORE_NAV,
  CORE_NAV_ITEMS,
  REFERENCE_GUIDES,
  SPECIAL_PATHS,
  SPECIAL_PATTERNS,
  REDIRECTS,
  EXPERIMENTAL_PATHS,
  normalizePath,
  isGatedExperimental,
  isAdminOnlyPath,
  visibleNavGroups,
} from "./routeRegistry";
import { isRoadmapPreview } from "./roadmapPages";
import {
  CANONICAL_MIGRATION_STAGES,
  CANONICAL_MIGRATION_PHASES,
  MIGRATION_STAGE_COUNT,
  MIGRATION_STAGE_IDS,
  phaseForStage,
} from "./migrationStages";

/**
 * Task #252 nav-integrity guard. This is the deterministic backbone of the
 * "no dead / gated / coming-soon links in the default navigation" guarantee:
 * it does not render anything, it proves the *registry* is internally
 * consistent and that every default-nav destination resolves to a real
 * mounted route in App.tsx (never an ExperimentalGate, a redirect source, or
 * a roadmap-preview shell). Companion render smoke test lives in
 * `client/src/pages/navCrawl.test.tsx`.
 */

const appSource = fs.readFileSync(
  path.resolve(__dirname, "../App.tsx"),
  "utf-8",
);
const mccSource = fs.readFileSync(
  path.resolve(__dirname, "../pages/MigrationCommandCenter.tsx"),
  "utf-8",
);

/** Every `<Route path="X" ...>` declared in App.tsx. */
const ROUTED_PATHS: ReadonlySet<string> = new Set(
  Array.from(appSource.matchAll(/path="([^"]+)"/g)).map((m) =>
    normalizePath(m[1]),
  ),
);

/** A route path is "wired" if App.tsx routes it (exact match or `:param`). */
function isRouted(url: string): boolean {
  const p = normalizePath(url);
  if (ROUTED_PATHS.has(p)) return true;
  // Tolerate param routes (e.g. /fidelity/:jobId) — match on the static head.
  for (const routed of ROUTED_PATHS) {
    if (!routed.includes(":")) continue;
    const head = routed.split("/:")[0];
    if (p === head || p.startsWith(head + "/")) return true;
  }
  return false;
}

const REDIRECT_FROMS = new Set(REDIRECTS.map((r) => normalizePath(r.from)));

describe("routeRegistry — CORE_NAV integrity", () => {
  it("exposes a curated, deduplicated set of core nav items", () => {
    expect(CORE_NAV_ITEMS.length).toBeGreaterThanOrEqual(15);
    // 25 = +1 for Pilot Coverage (Task #499).
    expect(CORE_NAV_ITEMS.length).toBeLessThanOrEqual(25);
    const urls = CORE_NAV_ITEMS.map((i) => normalizePath(i.url));
    expect(new Set(urls).size).toBe(urls.length);
    // Every group carries a label and at least one item.
    for (const group of CORE_NAV) {
      expect(group.label.length).toBeGreaterThan(0);
      expect(group.items.length).toBeGreaterThan(0);
    }
  });

  it("routes every core nav destination to a real mounted page", () => {
    for (const item of CORE_NAV_ITEMS) {
      expect(isRouted(item.url), `no App.tsx route for ${item.url}`).toBe(true);
    }
  });

  it("never points core nav at a gated experimental screen", () => {
    for (const item of CORE_NAV_ITEMS) {
      expect(
        isGatedExperimental(item.url),
        `${item.url} is gated experimental`,
      ).toBe(false);
    }
  });

  it("never points core nav at a roadmap-preview shell", () => {
    for (const item of CORE_NAV_ITEMS) {
      expect(
        isRoadmapPreview(item.url),
        `${item.url} is a roadmap preview`,
      ).toBe(false);
    }
  });

  it("never points core nav at a legacy redirect source", () => {
    for (const item of CORE_NAV_ITEMS) {
      expect(
        REDIRECT_FROMS.has(normalizePath(item.url)),
        `${item.url} is a redirect source`,
      ).toBe(false);
    }
  });
});

describe("routeRegistry — admin-only nav gating (Task #517)", () => {
  it("flags exactly the four admin destinations in CORE_NAV as adminOnly", () => {
    const flagged = CORE_NAV_ITEMS.filter((i) => i.adminOnly)
      .map((i) => i.url)
      .sort();
    expect(flagged).toEqual([
      "/admin/data-connections",
      "/admin/data-movement",
      "/admin/phi-policy",
      "/admin/users",
    ]);
  });

  it("keeps every CORE_NAV adminOnly flag in lock-step with its /admin/* url", () => {
    // A future admin destination added to CORE_NAV without the flag would be
    // shown to non-admins while its route renders the access wall — this
    // fails loudly until flag and url agree.
    for (const item of CORE_NAV_ITEMS) {
      expect(
        !!item.adminOnly,
        `${item.url} adminOnly flag out of lock-step with its path`,
      ).toBe(isAdminOnlyPath(item.url));
    }
  });

  it("classifies /admin/* paths as admin-only regardless of case, query, or trailing slash", () => {
    expect(isAdminOnlyPath("/admin/users")).toBe(true);
    expect(isAdminOnlyPath("/Admin/Users")).toBe(true);
    expect(isAdminOnlyPath("/admin/data-movement?freshness=stale")).toBe(true);
    expect(isAdminOnlyPath("/admin/qvd-registry/")).toBe(true);
    // The bare /admin prefix has no page, but it still fails toward
    // enforcement rather than leaking through on a technicality.
    expect(isAdminOnlyPath("/admin")).toBe(true);
  });

  it("never classifies non-admin paths or outbound admin redirects as admin-only", () => {
    expect(isAdminOnlyPath("/go-live")).toBe(false);
    expect(isAdminOnlyPath("/command-center")).toBe(false);
    expect(isAdminOnlyPath("/settings")).toBe(false);
    // Prefix matching must not over-match sibling paths.
    expect(isAdminOnlyPath("/administrator-guide")).toBe(false);
    // /admin/readiness redirects OUT to /go-live and must keep doing so for
    // every role instead of hitting the access wall.
    expect(isAdminOnlyPath("/admin/readiness")).toBe(false);
  });

  it("hides only the adminOnly entries for non-admins and leaves admin nav untouched", () => {
    // Admin sessions must see exactly what they saw before the gate existed.
    expect(visibleNavGroups(true)).toEqual(CORE_NAV);

    const nonAdminUrls = visibleNavGroups(false).flatMap((g) =>
      g.items.map((i) => i.url),
    );
    for (const flagged of CORE_NAV_ITEMS.filter((i) => i.adminOnly)) {
      expect(nonAdminUrls).not.toContain(flagged.url);
    }
    // Go-Live Cockpit is in the Admin group but NOT admin-only (Task #517
    // scope) — it must survive the filter, as must everything else.
    expect(nonAdminUrls).toContain("/go-live");
    expect(nonAdminUrls.length).toBe(CORE_NAV_ITEMS.length - 4);
    // No group may render as an empty header.
    for (const group of visibleNavGroups(false)) {
      expect(group.items.length).toBeGreaterThan(0);
    }
  });
});

describe("routeRegistry — reference guides", () => {
  it("routes every reference guide and keeps it un-gated", () => {
    for (const guide of REFERENCE_GUIDES) {
      expect(isRouted(guide.url), `no route for ${guide.url}`).toBe(true);
      expect(isGatedExperimental(guide.url)).toBe(false);
      expect(isRoadmapPreview(guide.url)).toBe(false);
    }
  });

  it("keeps reference guides out of the sidebar (core nav)", () => {
    const coreUrls = new Set(CORE_NAV_ITEMS.map((i) => normalizePath(i.url)));
    for (const guide of REFERENCE_GUIDES) {
      expect(coreUrls.has(normalizePath(guide.url))).toBe(false);
    }
  });
});

describe("routeRegistry — redirects", () => {
  it("routes every redirect source and resolves every destination", () => {
    for (const { from, to } of REDIRECTS) {
      expect(isRouted(from), `no redirect route for ${from}`).toBe(true);
      const dest = normalizePath(to);
      const resolves =
        isRouted(dest) || SPECIAL_PATHS.has(dest) || ROUTED_PATHS.has(dest);
      expect(resolves, `redirect ${from} -> ${to} does not resolve`).toBe(true);
    }
  });

  it("never redirects into a gated experimental destination", () => {
    for (const { to } of REDIRECTS) {
      expect(isGatedExperimental(to), `redirect target ${to} is gated`).toBe(
        false,
      );
    }
  });
});

describe("routeRegistry — experimental manifest", () => {
  it("routes every experimental path (gated, not deleted)", () => {
    for (const p of EXPERIMENTAL_PATHS) {
      expect(isRouted(p), `no route for experimental ${p}`).toBe(true);
      expect(isGatedExperimental(p)).toBe(true);
    }
  });

  it("does not overlap core nav or redirect sources", () => {
    const coreUrls = new Set(CORE_NAV_ITEMS.map((i) => normalizePath(i.url)));
    for (const p of EXPERIMENTAL_PATHS) {
      expect(coreUrls.has(normalizePath(p)), `${p} is also core nav`).toBe(
        false,
      );
      expect(REDIRECT_FROMS.has(normalizePath(p)), `${p} is also a redirect`).toBe(
        false,
      );
    }
  });
});

describe("routeRegistry — App.tsx completeness (inverse guard)", () => {
  const coreUrls = new Set(CORE_NAV_ITEMS.map((i) => normalizePath(i.url)));
  const guideUrls = new Set(REFERENCE_GUIDES.map((g) => normalizePath(g.url)));
  const redirectTos = new Set(REDIRECTS.map((r) => normalizePath(r.to)));

  /**
   * A route mounted in App.tsx is "accounted for" if the registry classifies it
   * in some bucket (core nav, reference guide, special/framework path, a
   * consolidated redirect source or destination, or the gated experimental
   * manifest), OR it is one of the two documented exemptions: a `:param` route
   * template, or an admin/settings sub-page (functional infrastructure that is
   * intentionally never gated — see `isGatedExperimental`).
   */
  function isAccountedFor(routed: string): boolean {
    const p = normalizePath(routed);
    return (
      coreUrls.has(p) ||
      guideUrls.has(p) ||
      SPECIAL_PATHS.has(p) ||
      SPECIAL_PATTERNS.some((re) => re.test(p)) ||
      REDIRECT_FROMS.has(p) ||
      redirectTos.has(p) ||
      EXPERIMENTAL_PATHS.has(p) ||
      p.includes(":") ||
      p.startsWith("/admin") ||
      p.startsWith("/settings")
    );
  }

  it("classifies every route mounted in App.tsx (drift guard for forgotten routes)", () => {
    // Complements the registry->App.tsx checks above with the inverse: a new
    // top-level route added to App.tsx but forgotten from the registry would be
    // silently un-gated and invisible to every other test. This fails loudly
    // until it is placed in a bucket (or confirmed to match an exemption).
    const unaccounted = [...ROUTED_PATHS].filter((p) => !isAccountedFor(p));
    expect(
      unaccounted,
      `App.tsx mounts routes absent from routeRegistry — add each to CORE_NAV / REFERENCE_GUIDES / EXPERIMENTAL_PATHS / REDIRECTS (or confirm the admin/settings/:param exemption): ${unaccounted.join(", ")}`,
    ).toEqual([]);
  });
});

describe("migration journey — canonical 7-stage walkthrough", () => {
  it("has exactly seven stages, in a stable order, with unique ids", () => {
    expect(MIGRATION_STAGE_COUNT).toBe(7);
    expect(CANONICAL_MIGRATION_STAGES.length).toBe(7);
    expect(MIGRATION_STAGE_IDS.length).toBe(7);
    expect(new Set(MIGRATION_STAGE_IDS).size).toBe(7);
    expect(MIGRATION_STAGE_IDS).toEqual([
      "discovery",
      "assessment",
      "planning",
      "conversion",
      "validation",
      "deployment",
      "adoption",
    ]);
  });

  it("groups the seven stages into three phases that partition the canonical list exactly once, in order", () => {
    expect(CANONICAL_MIGRATION_PHASES.map((p) => p.id)).toEqual([
      "understand",
      "convert",
      "prove",
    ]);
    // Concatenating each phase's stages must reproduce the canonical stage
    // order with no gaps and no duplicates — every stage in exactly one phase.
    const flattened = CANONICAL_MIGRATION_PHASES.flatMap((p) => p.stageIds);
    expect(flattened).toEqual(MIGRATION_STAGE_IDS);
    for (const stageId of MIGRATION_STAGE_IDS) {
      expect(phaseForStage(stageId).stageIds).toContain(stageId);
    }
  });

  it("drives the Command Center stepper off the canonical stages (lock-step)", () => {
    for (const stage of CANONICAL_MIGRATION_STAGES) {
      expect(
        mccSource.includes(`"${stage.id}"`) ||
          mccSource.includes(`'${stage.id}'`) ||
          mccSource.includes("CANONICAL_MIGRATION_STAGES"),
        `Command Center does not reference stage ${stage.id}`,
      ).toBe(true);
    }
  });

  it("deep-links every stage tool to a real core-nav destination", () => {
    const coreUrls = new Set(CORE_NAV_ITEMS.map((i) => normalizePath(i.url)));
    const toolUrls = Array.from(
      mccSource.matchAll(/name:\s*"[^"]+",\s*url:\s*"([^"]+)"/g),
    ).map((m) => m[1]);
    // The seven stages ship at least a dozen tool deep-links between them.
    expect(toolUrls.length).toBeGreaterThanOrEqual(12);
    for (const url of toolUrls) {
      const bare = normalizePath(url);
      expect(
        coreUrls.has(bare),
        `stage tool ${url} does not resolve to a core-nav path`,
      ).toBe(true);
    }
  });
});

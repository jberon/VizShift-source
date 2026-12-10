import { describe, it, expect } from "vitest";
import {
  translateSectionAccess,
  translateMany,
  summarizeTranslations,
  escapeDaxString,
  detectedToRelationshipEdges,
  DEFAULT_AD_DOMAIN_CONFIG,
} from "./sectionAccessTranslator";
import type { SectionAccessRule } from "@shared/schema";

function rule(overrides: Partial<SectionAccessRule>): SectionAccessRule {
  return {
    id: "sa-1",
    jobId: "job-1",
    accessType: "user",
    accessField: "USERID",
    accessValue: null,
    reductionFields: null,
    omitFields: null,
    originalScript: null,
    isActive: 1,
    notes: null,
    createdAt: new Date("2026-05-09T00:00:00Z"),
    ...overrides,
  };
}

describe("escapeDaxString", () => {
  it("doubles embedded quotes", () => {
    expect(escapeDaxString('he said "hi"')).toBe('he said ""hi""');
  });
  it("passes backslashes through verbatim (NT logins)", () => {
    expect(escapeDaxString("CORP\\jdoe")).toBe("CORP\\jdoe");
  });
});

describe("translateSectionAccess — USER branch", () => {
  it("emits USERPRINCIPALNAME() = literal for a single user", () => {
    const r = translateSectionAccess(
      rule({ accessType: "user", accessValue: "jdoe@your-company.example" }),
    );
    expect(r.branch).toBe("user");
    expect(r.conversionStatus).toBe("converted");
    expect(r.daxFilter).toBe('USERPRINCIPALNAME() = "jdoe@your-company.example"');
    expect(r.tableName).toBe("SecurityTable");
  });

  it("emits IN { ... } for a comma-separated user list", () => {
    const r = translateSectionAccess(
      rule({ accessType: "user", accessValue: "a@x.com, b@x.com" }),
    );
    expect(r.daxFilter).toBe(
      'USERPRINCIPALNAME() IN { "a@x.com", "b@x.com" }',
    );
  });

  it("fails closed when accessValue is null", () => {
    const r = translateSectionAccess(rule({ accessType: "user", accessValue: null }));
    expect(r.daxFilter).toBe("FALSE()");
    expect(r.conversionStatus).toBe("needs_review");
    expect(r.warnings.length).toBeGreaterThan(0);
  });
});

describe("translateSectionAccess — GROUP branch", () => {
  it("emits a CONTAINS lookup against the groups table", () => {
    const r = translateSectionAccess(
      rule({ accessType: "group", accessValue: "FINANCE" }),
    );
    expect(r.branch).toBe("group");
    expect(r.daxFilter).toContain("'UserGroups'");
    expect(r.daxFilter).toContain("FINANCE");
  });
});

describe("translateSectionAccess — NTNAME branch", () => {
  it("auto-prefixes a bare login with the default AD domain", () => {
    const r = translateSectionAccess(
      rule({ accessType: "ntname", accessValue: "jdoe" }),
    );
    expect(r.branch).toBe("ntname");
    expect(r.daxFilter).toContain('LOWER("CORP\\jdoe")');
  });

  it("rewrites an aliased domain prefix", () => {
    const r = translateSectionAccess(
      rule({ accessType: "ntname", accessValue: "HQ\\jdoe" }),
      { ...DEFAULT_AD_DOMAIN_CONFIG, aliasMap: { HQ: "CORP" } },
    );
    expect(r.daxFilter).toContain("CORP\\jdoe");
    expect(r.daxFilter).not.toContain("HQ\\jdoe");
  });

  it("emits a UPN OR-branch when upnSuffix is configured", () => {
    const r = translateSectionAccess(
      rule({ accessType: "ntname", accessValue: "jdoe" }),
    );
    expect(r.daxFilter).toContain("USERPRINCIPALNAME()");
    expect(r.daxFilter).toContain("jdoe@your-company.example");
  });

  it("skips the UPN branch when upnSuffix is null", () => {
    const r = translateSectionAccess(
      rule({ accessType: "ntname", accessValue: "jdoe" }),
      { defaultDomain: "CORP", aliasMap: {}, upnSuffix: null },
    );
    expect(r.daxFilter).toContain("LOWER([NTName])");
    expect(r.daxFilter).not.toContain("USERPRINCIPALNAME()");
  });
});

describe("translateSectionAccess — multi-field REDUCTION", () => {
  it("emits one branch per reduction field joined with &&", () => {
    const r = translateSectionAccess(
      rule({
        accessType: "reduction",
        reductionFields: ["REGION", "DEPARTMENT"],
        accessValue: null,
      }),
      DEFAULT_AD_DOMAIN_CONFIG,
      { factTable: "Sales" },
    );
    expect(r.branch).toBe("reduction");
    expect(r.tableName).toBe("Sales");
    expect(r.daxFilter).toContain("REGION");
    expect(r.daxFilter).toContain("DEPARTMENT");
    expect(r.daxFilter).toContain("&&");
  });

  it("pins a constant when accessValue is set", () => {
    const r = translateSectionAccess(
      rule({
        accessType: "reduction",
        reductionFields: ["REGION"],
        accessValue: "WEST",
      }),
      DEFAULT_AD_DOMAIN_CONFIG,
      { factTable: "Sales" },
    );
    expect(r.daxFilter).toContain('"WEST"');
  });
});

describe("translateSectionAccess — OMIT", () => {
  it("emits a manual_required role with omittedColumns", () => {
    const r = translateSectionAccess(
      rule({ accessType: "omit", omitFields: ["SSN", "DOB"] }),
      DEFAULT_AD_DOMAIN_CONFIG,
      { factTable: "Patients" },
    );
    expect(r.branch).toBe("omit");
    expect(r.conversionStatus).toBe("manual_required");
    expect(r.omittedColumns).toEqual([
      { table: "Patients", column: "SSN" },
      { table: "Patients", column: "DOB" },
    ]);
    expect(r.warnings.length).toBeGreaterThan(0);
  });
});

describe("translateMany — ADMIN routing", () => {
  it("routes accessField=ADMIN to translateAdmin (no DAX)", () => {
    const [r] = translateMany(
      [rule({ accessType: "user", accessField: "ADMIN", accessValue: "wmgr" })],
    );
    expect(r.branch).toBe("admin");
    expect(r.warnings.some((w) => /workspace|admin/i.test(w))).toBe(true);
  });

  it("routes USER through translateUser", () => {
    const [r] = translateMany(
      [rule({ accessType: "user", accessField: "USERID", accessValue: "jdoe@x.com" })],
    );
    expect(r.branch).toBe("user");
  });
});

describe("inheritance — relationships walking", () => {
  it("retargets a reduction filter to the dimension table when an edge exists", () => {
    const r = translateSectionAccess(
      rule({
        accessType: "reduction",
        reductionFields: ["REGION"],
        accessValue: null,
      }),
      DEFAULT_AD_DOMAIN_CONFIG,
      {
        factTable: "Sales",
        relationships: [
          { factTable: "Sales", dimensionTable: "DimGeography", field: "REGION" },
        ],
      },
    );
    expect(r.daxFilter).toContain("DimGeography");
  });
});

describe("Task #245 — fact-anchored reduction propagation warning", () => {
  const PROPAGATION_RE = /will NOT propagate/;

  it("warns when a fact-anchored filter is in a multi-table model", () => {
    // REGION has no dimension edge, so the filter anchors on the fact 'Sales';
    // 'Sales' still participates in a relationship (via ORDER_DATE→DimDate), so
    // the fact-anchored filter can leave DimDate's one-side rows unfiltered.
    const r = translateSectionAccess(
      rule({ accessType: "reduction", reductionFields: ["REGION"], accessValue: null }),
      DEFAULT_AD_DOMAIN_CONFIG,
      {
        factTable: "Sales",
        relationships: [
          { factTable: "Sales", dimensionTable: "DimDate", field: "ORDER_DATE" },
        ],
      },
    );
    expect(r.conversionStatus).toBe("converted");
    expect(r.warnings.some((w) => PROPAGATION_RE.test(w))).toBe(true);
    expect(r.warnings.some((w) => w.includes("'Sales'"))).toBe(true);
  });

  it("warns for a MIXED-field rule (some dim-resolved, some fact-anchored)", () => {
    // REGION resolves to DimGeography; COST_CENTER stays fact-anchored. The
    // warning must still fire even though inheritanceTargets is non-empty.
    const r = translateSectionAccess(
      rule({
        accessType: "reduction",
        reductionFields: ["REGION", "COST_CENTER"],
        accessValue: null,
      }),
      DEFAULT_AD_DOMAIN_CONFIG,
      {
        factTable: "Sales",
        relationships: [
          { factTable: "Sales", dimensionTable: "DimGeography", field: "REGION" },
        ],
      },
    );
    expect(r.daxFilter).toContain("DimGeography");
    expect(r.daxFilter).toContain("'Sales'[COST_CENTER]");
    expect(r.warnings.some((w) => PROPAGATION_RE.test(w))).toBe(true);
  });

  it("stays quiet for a single-table model (fact has no relationships)", () => {
    const r = translateSectionAccess(
      rule({ accessType: "reduction", reductionFields: ["REGION"], accessValue: null }),
      DEFAULT_AD_DOMAIN_CONFIG,
      { factTable: "Sales" },
    );
    expect(r.warnings.some((w) => PROPAGATION_RE.test(w))).toBe(false);
  });

  it("stays quiet when every field resolves to a dimension", () => {
    const r = translateSectionAccess(
      rule({ accessType: "reduction", reductionFields: ["REGION"], accessValue: null }),
      DEFAULT_AD_DOMAIN_CONFIG,
      {
        factTable: "Sales",
        relationships: [
          { factTable: "Sales", dimensionTable: "DimGeography", field: "REGION" },
        ],
      },
    );
    expect(r.warnings.some((w) => PROPAGATION_RE.test(w))).toBe(false);
  });
});

describe("unsupported pattern detection", () => {
  it("flags Aggr() with reason aggr_dynamic and FALSE() filter", () => {
    const r = translateSectionAccess(
      rule({
        accessType: "reduction",
        reductionFields: ["REGION"],
        accessValue: "Aggr(Sum(Sales), REGION)",
      }),
    );
    expect(r.conversionStatus).toBe("incompatible");
    expect(r.daxFilter).toBe("FALSE()");
    expect(r.warnings.some((w) => /\[unsupported_pattern:aggr_dynamic\]/.test(w))).toBe(true);
    expect(r.warnings.some((w) => /Aggr\(\)/.test(w))).toBe(true);
  });

  it("flags set-analysis with reason if_set_analysis", () => {
    const r = translateSectionAccess(
      rule({ accessType: "user", accessValue: "{<REGION={'WEST'}>}" }),
    );
    expect(r.conversionStatus).toBe("incompatible");
    expect(r.warnings.some((w) => /if_set_analysis/.test(w))).toBe(true);
  });

  it("flags Peek() in originalScript even when accessValue is clean", () => {
    const r = translateSectionAccess(
      rule({
        accessType: "user",
        accessValue: "jdoe@x.com",
        originalScript: "USERID = Peek('CurrentUser')",
      }),
    );
    expect(r.conversionStatus).toBe("incompatible");
    expect(r.warnings.some((w) => /peek_lookup/.test(w))).toBe(true);
  });

  it("does not false-positive on benign accessValue", () => {
    const r = translateSectionAccess(
      rule({ accessType: "user", accessValue: "aggregator@x.com" }),
    );
    expect(r.conversionStatus).toBe("converted");
  });
});

describe("composition — identity + REDUCTION + OMIT on the same rule", () => {
  it("ANDs a reduction predicate onto a USER primary", () => {
    const r = translateSectionAccess(
      rule({
        accessType: "user",
        accessField: "USERID",
        accessValue: "jdoe@x.com",
        reductionFields: ["REGION"],
      }),
      DEFAULT_AD_DOMAIN_CONFIG,
      { factTable: "Sales" },
    );
    expect(r.branch).toBe("user");
    expect(r.daxFilter).toContain("USERPRINCIPALNAME() =");
    expect(r.daxFilter).toContain("&&");
    expect(r.daxFilter).toContain("REGION");
    expect(r.warnings.some((w) => /Composed with REDUCTION/i.test(w))).toBe(true);
  });

  it("ANDs reduction onto a GROUP primary and uses dim-table inheritance", () => {
    const r = translateSectionAccess(
      rule({
        accessType: "group",
        accessValue: "FINANCE",
        reductionFields: ["REGION"],
      }),
      DEFAULT_AD_DOMAIN_CONFIG,
      {
        factTable: "Sales",
        relationships: [
          { factTable: "Sales", dimensionTable: "DimGeography", field: "REGION" },
        ],
      },
    );
    expect(r.branch).toBe("group");
    expect(r.daxFilter).toContain("CONTAINS");
    expect(r.daxFilter).toContain("DimGeography");
    expect(r.daxFilter).toContain("&&");
  });

  it("annotates omittedColumns + downgrades status when USER carries OMIT metadata", () => {
    const r = translateSectionAccess(
      rule({
        accessType: "user",
        accessValue: "jdoe@x.com",
        omitFields: ["SSN", "DOB"],
      }),
      DEFAULT_AD_DOMAIN_CONFIG,
      { factTable: "Patients" },
    );
    expect(r.branch).toBe("user");
    expect(r.daxFilter).toContain("USERPRINCIPALNAME()");
    expect(r.omittedColumns).toEqual([
      { table: "Patients", column: "SSN" },
      { table: "Patients", column: "DOB" },
    ]);
    expect(r.conversionStatus).toBe("manual_required");
    expect(r.warnings.some((w) => /Composed with OMIT/i.test(w))).toBe(true);
  });

  it("composes REDUCTION + OMIT onto an ADMIN primary", () => {
    const r = translateSectionAccess(
      rule({
        accessType: "user",
        accessField: "ADMIN",
        accessValue: "root",
        reductionFields: ["REGION"],
        omitFields: ["SSN"],
      }),
      DEFAULT_AD_DOMAIN_CONFIG,
      { factTable: "Sales" },
    );
    expect(r.branch).toBe("admin");
    // ADMIN starts at TRUE() — when reduction composes in, the
    // TRUE() shortcut is replaced rather than ANDed with itself.
    expect(r.daxFilter).toContain("REGION");
    expect(r.daxFilter).not.toMatch(/TRUE\(\)\s*\)/);
    expect(r.omittedColumns).toEqual([{ table: "Sales", column: "SSN" }]);
  });

  it("does not double-apply reduction when accessType IS reduction", () => {
    const r = translateSectionAccess(
      rule({
        accessType: "reduction",
        reductionFields: ["REGION"],
      }),
      DEFAULT_AD_DOMAIN_CONFIG,
      { factTable: "Sales" },
    );
    // Should not contain a "Composed with REDUCTION" warning since
    // reduction was the primary, not a composition.
    expect(r.warnings.some((w) => /Composed with REDUCTION/i.test(w))).toBe(false);
  });
});

describe("buildSourceComment — originalScript embedding", () => {
  it("includes the originalScript snippet in the role comment", () => {
    const r = translateSectionAccess(
      rule({
        accessType: "user",
        accessValue: "jdoe@x.com",
        originalScript: "ACCESS, USERID\nUSER, JDOE@X.COM",
      }),
    );
    expect(r.sourceComment).toContain("-- source:");
    expect(r.sourceComment).toContain("USER, JDOE@X.COM");
  });

  it("omits the source block when originalScript is null", () => {
    const r = translateSectionAccess(
      rule({ accessType: "user", accessValue: "jdoe@x.com", originalScript: null }),
    );
    expect(r.sourceComment).not.toContain("-- source:");
  });
});

describe("detectedToRelationshipEdges", () => {
  it("emits a single fact→dim edge for manyToOne", () => {
    const edges = detectedToRelationshipEdges([
      {
        fromTable: "Sales",
        fromColumn: "RegionId",
        toTable: "DimGeography",
        toColumn: "RegionId",
        cardinality: "manyToOne",
      },
    ]);
    expect(edges).toEqual([
      { factTable: "Sales", dimensionTable: "DimGeography", field: "RegionId" },
    ]);
  });

  it("emits both directions for oneToOne", () => {
    const edges = detectedToRelationshipEdges([
      {
        fromTable: "A",
        fromColumn: "K",
        toTable: "B",
        toColumn: "K",
        cardinality: "oneToOne",
      },
    ]);
    expect(edges).toHaveLength(2);
  });

  it("inverts oneToMany so the many side is the fact", () => {
    const edges = detectedToRelationshipEdges([
      {
        fromTable: "DimGeography",
        fromColumn: "RegionId",
        toTable: "Sales",
        toColumn: "RegionId",
        cardinality: "oneToMany",
      },
    ]);
    expect(edges).toEqual([
      { factTable: "Sales", dimensionTable: "DimGeography", field: "RegionId" },
    ]);
  });
});

describe("summarizeTranslations", () => {
  it("buckets per-branch and per-status counts + carries AD config metadata", () => {
    const results = translateMany(
      [
        rule({ accessType: "user", accessValue: "a@x" }),
        rule({ accessType: "group", accessValue: "FINANCE" }),
        rule({ accessType: "omit", omitFields: ["SSN"] }),
        rule({ accessType: "user", accessField: "ADMIN", accessValue: "root" }),
      ],
      { defaultDomain: "CORP", aliasMap: { HQ: "CORP" }, upnSuffix: "your-company.example" },
    );
    const summary = summarizeTranslations(results, {
      defaultDomain: "CORP",
      aliasMap: { HQ: "CORP" },
      upnSuffix: "your-company.example",
    });
    expect(summary.total).toBe(4);
    expect(summary.perBranch.user).toBe(1);
    expect(summary.perBranch.group).toBe(1);
    expect(summary.perBranch.omit).toBe(1);
    expect(summary.perBranch.admin).toBe(1);
    expect(summary.adDomain.defaultDomain).toBe("CORP");
    expect(summary.adDomain.upnSuffix).toBe("your-company.example");
    expect(summary.adDomain.aliases).toBe(1);
  });
});

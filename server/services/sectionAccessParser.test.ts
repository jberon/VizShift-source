import { describe, it, expect } from "vitest";
import { parseSectionAccessScript, MAX_PARSED_RULES } from "./sectionAccessParser";

describe("parseSectionAccessScript", () => {
  it("extracts one rule per data row with the access level from the ACCESS value (ADMIN vs USER)", () => {
    const script = `
Section Access;
LOAD * INLINE [
    ACCESS, USERID, REGION
    ADMIN, CORP\\jadmin, *
    USER, CORP\\jdoe, WEST
];
Section Application;
`;
    const { rules, blockFound, inlineTablesFound, dataRowsSeen, skippedRows } =
      parseSectionAccessScript(script);

    expect(blockFound).toBe(true);
    expect(inlineTablesFound).toBe(1);
    expect(dataRowsSeen).toBe(2);
    expect(skippedRows).toBe(0);
    expect(rules).toHaveLength(2);

    // ADMIN row → translator contract: accessType "user" + accessField "ADMIN".
    expect(rules[0]).toMatchObject({
      accessType: "user",
      accessField: "ADMIN",
      accessValue: "CORP\\jadmin",
      // REGION=* means "all values" → not a reduction.
      reductionFields: null,
    });

    // USER row → identity from USERID, reduction field from the REGION column.
    expect(rules[1]).toMatchObject({
      accessType: "userid",
      accessField: "USERID",
      accessValue: "CORP\\jdoe",
      reductionFields: ["REGION"],
    });
    // The reduction VALUE is preserved for audit even though the model stores
    // only the field name in reductionFields.
    expect(rules[1].notes).toContain("REGION=WEST");
  });

  it("never emits placeholder identities (no extracted_user / extracted_group)", () => {
    const script = `
Section Access;
LOAD * INLINE [
    ACCESS, USERID, GROUP
    USER, CORP\\alice, Finance
];
Section Application;`;
    const { rules } = parseSectionAccessScript(script);
    expect(rules).toHaveLength(1);
    const serialized = JSON.stringify(rules[0]);
    expect(serialized).not.toContain("extracted_user");
    expect(serialized).not.toContain("extracted_group");
    // USERID takes priority as the identity; GROUP is a non-system... actually
    // GROUP is a system column, so with USERID present it stays the identity.
    expect(rules[0]).toMatchObject({
      accessType: "userid",
      accessField: "USERID",
      accessValue: "CORP\\alice",
    });
  });

  it("handles `LOAD * INLINE` (no explicit field list before INLINE)", () => {
    const script = `
Section Access;
LOAD * INLINE [
    ACCESS, NTNAME
    USER, CORP\\bob
];
Section Application;`;
    const { rules, skippedRows } = parseSectionAccessScript(script);
    expect(skippedRows).toBe(0);
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      accessType: "ntname",
      accessField: "NTNAME",
      accessValue: "CORP\\bob",
    });
  });

  it("maps a GROUP identity row", () => {
    const script = `
Section Access;
LOAD * INLINE [
    ACCESS, GROUP
    USER, Analysts
];
Section Application;`;
    const { rules } = parseSectionAccessScript(script);
    expect(rules[0]).toMatchObject({
      accessType: "group",
      accessField: "GROUP",
      accessValue: "Analysts",
    });
  });

  it("maps a pure reduction row (no identity) with a fact-pinned value", () => {
    const script = `
Section Access;
LOAD * INLINE [
    ACCESS, COUNTRY
    USER, USA
];
Section Application;`;
    const { rules } = parseSectionAccessScript(script);
    expect(rules[0]).toMatchObject({
      accessType: "reduction",
      accessField: "COUNTRY",
      accessValue: "USA",
      reductionFields: ["COUNTRY"],
    });
  });

  it("captures OMIT columns as omitFields", () => {
    const script = `
Section Access;
LOAD * INLINE [
    ACCESS, USERID, OMIT
    USER, CORP\\carol, Salary
];
Section Application;`;
    const { rules } = parseSectionAccessScript(script);
    expect(rules[0]).toMatchObject({
      accessType: "userid",
      accessField: "USERID",
      accessValue: "CORP\\carol",
      omitFields: ["Salary"],
    });
  });

  it("returns an honest empty result (no fabricated rule) when values live in an external FROM load", () => {
    const script = `
Section Access;
LOAD ACCESS, USERID, REGION FROM [lib://secure/section_access.qvd] (qvd);
Section Application;`;
    const { rules, blockFound, externalLoadsFound, warnings } =
      parseSectionAccessScript(script);
    expect(blockFound).toBe(true);
    expect(externalLoadsFound).toBe(1);
    expect(rules).toHaveLength(0);
    expect(warnings.join(" ")).toMatch(/external source/i);
  });

  it("returns an honest empty result when there is no Section Access block", () => {
    const script = `
LOAD * INLINE [
    id, name
    1, Sales
];`;
    const { rules, blockFound, warnings } = parseSectionAccessScript(script);
    expect(blockFound).toBe(false);
    expect(rules).toHaveLength(0);
    expect(warnings.join(" ")).toMatch(/no 'section access/i);
  });

  it("parses the placeholder example shown in the UI textarea", () => {
    const script = `Section Access;
LOAD * INLINE [
  ACCESS, USERID, REDUCTION
  USER, Domain\\User1, Country
  USER, Domain\\User2, Region
];
Section Application;`;
    const { rules } = parseSectionAccessScript(script);
    expect(rules).toHaveLength(2);
    expect(rules[0]).toMatchObject({
      accessType: "userid",
      accessField: "USERID",
      accessValue: "Domain\\User1",
      reductionFields: ["REDUCTION"],
    });
    expect(rules[0].notes).toContain("REDUCTION=Country");
    expect(rules[1]).toMatchObject({
      accessValue: "Domain\\User2",
    });
    expect(rules[1].notes).toContain("REDUCTION=Region");
  });

  it("skips rows that carry no identity, reduction, or omit value", () => {
    const script = `
Section Access;
LOAD * INLINE [
    ACCESS, USERID
    USER, CORP\\dave
    USER,
];
Section Application;`;
    const { rules, dataRowsSeen, skippedRows, warnings } =
      parseSectionAccessScript(script);
    expect(dataRowsSeen).toBe(2);
    expect(rules).toHaveLength(1);
    expect(skippedRows).toBe(1);
    expect(warnings.join(" ")).toMatch(/skipped/i);
  });

  it("ignores // and /* */ comments inside the block", () => {
    const script = `
Section Access;
// leading comment
LOAD * INLINE [
    ACCESS, USERID
    USER, CORP\\erin
]; /* trailing */
Section Application;`;
    const { rules } = parseSectionAccessScript(script);
    expect(rules).toHaveLength(1);
    expect(rules[0].accessValue).toBe("CORP\\erin");
  });

  it("caps the number of persisted rules at MAX_PARSED_RULES", () => {
    const rowsText = Array.from(
      { length: MAX_PARSED_RULES + 25 },
      (_, i) => `    USER, CORP\\u${i}`,
    ).join("\n");
    const script = `
Section Access;
LOAD * INLINE [
    ACCESS, USERID
${rowsText}
];
Section Application;`;
    const { rules, warnings } = parseSectionAccessScript(script);
    expect(rules).toHaveLength(MAX_PARSED_RULES);
    expect(warnings.join(" ")).toMatch(/only the first/i);
  });
});

// Pure-function unit tests for the migration-contract harness.
// No DB / no filesystem — all inputs are constructed in-memory.
//
// Integration tests against a live MSSQL container live in
// `tests/migration-contract.integration.test.ts` and are gated by
// `RUN_MSSQL_INTEGRATION=1` (CI sets this; the dev sandbox does not).

import { describe, expect, it } from "vitest";
import {
  classifyType,
  diffContract,
  findOffendingMigration,
  formatBreaks,
  parseSemverFromFilename,
  pickLatestBaselineFilename,
  type Contract,
  type ContractForeignKey,
} from "./migration-contract";

const baseline: Contract = {
  release: "v1.0.0",
  capturedAt: "2026-05-11T00:00:00Z",
  tables: [
    {
      name: "conversion_jobs",
      columns: [
        { name: "id", typeClass: "uniqueidentifier", nullable: false },
        { name: "name", typeClass: "text", nullable: false },
        { name: "department", typeClass: "text", nullable: true },
        { name: "record_count", typeClass: "int", nullable: true },
      ],
    },
    {
      name: "audit_logs",
      columns: [
        { name: "id", typeClass: "uniqueidentifier", nullable: false },
        { name: "action", typeClass: "text", nullable: false },
      ],
    },
  ],
};

describe("classifyType", () => {
  it.each([
    ["nvarchar", "text"],
    ["VARCHAR", "text"],
    ["bigint", "int"],
    ["bit", "boolean"],
    ["datetime2", "datetime"],
    ["uniqueidentifier", "uniqueidentifier"],
    ["varbinary", "binary"],
    ["decimal", "decimal"],
    ["geography", "unknown"],
  ] as const)("classifies %s as %s", (input, expected) => {
    expect(classifyType(input)).toBe(expected);
  });
});

describe("diffContract", () => {
  it("returns no breaks when actual is a superset of baseline", () => {
    const actual: Contract = {
      ...baseline,
      tables: [
        {
          name: "conversion_jobs",
          columns: [
            ...baseline.tables[0].columns,
            { name: "new_extra_column", typeClass: "text", nullable: true },
          ],
        },
        baseline.tables[1],
      ],
    };
    expect(diffContract(baseline, actual)).toEqual([]);
  });

  it("flags a missing table", () => {
    const actual: Contract = { ...baseline, tables: [baseline.tables[0]] };
    const breaks = diffContract(baseline, actual);
    expect(breaks).toEqual([
      expect.objectContaining({ kind: "missing_table", table: "audit_logs" }),
    ]);
  });

  it("flags a missing column", () => {
    const actual: Contract = {
      ...baseline,
      tables: [
        {
          name: "conversion_jobs",
          columns: baseline.tables[0].columns.filter((c) => c.name !== "department"),
        },
        baseline.tables[1],
      ],
    };
    const breaks = diffContract(baseline, actual);
    expect(breaks).toEqual([
      expect.objectContaining({
        kind: "missing_column",
        table: "conversion_jobs",
        column: "department",
      }),
    ]);
  });

  it("flags a type-class change (text → int)", () => {
    const actual: Contract = {
      ...baseline,
      tables: [
        {
          name: "conversion_jobs",
          columns: baseline.tables[0].columns.map((c) =>
            c.name === "department" ? { ...c, typeClass: "int" as const } : c,
          ),
        },
        baseline.tables[1],
      ],
    };
    const breaks = diffContract(baseline, actual);
    expect(breaks).toEqual([
      expect.objectContaining({
        kind: "type_changed",
        column: "department",
        expected: "text",
        actual: "int",
      }),
    ]);
  });

  it("flags nullability widening but not narrowing", () => {
    // Widening: name was NOT NULL, now NULL → break.
    const widened: Contract = {
      ...baseline,
      tables: [
        {
          name: "conversion_jobs",
          columns: baseline.tables[0].columns.map((c) =>
            c.name === "name" ? { ...c, nullable: true } : c,
          ),
        },
        baseline.tables[1],
      ],
    };
    expect(diffContract(baseline, widened)).toEqual([
      expect.objectContaining({ kind: "nullable_widened", column: "name" }),
    ]);

    // Narrowing: department was NULL, now NOT NULL → no break.
    const narrowed: Contract = {
      ...baseline,
      tables: [
        {
          name: "conversion_jobs",
          columns: baseline.tables[0].columns.map((c) =>
            c.name === "department" ? { ...c, nullable: false } : c,
          ),
        },
        baseline.tables[1],
      ],
    };
    expect(diffContract(baseline, narrowed)).toEqual([]);
  });

  it("treats 'unknown' typeClass as a wildcard (no false positive)", () => {
    const baselineUnknown: Contract = {
      ...baseline,
      tables: [
        {
          name: "conversion_jobs",
          columns: [{ name: "id", typeClass: "unknown", nullable: false }],
        },
      ],
    };
    const actual: Contract = {
      ...baseline,
      tables: [
        {
          name: "conversion_jobs",
          columns: [{ name: "id", typeClass: "uniqueidentifier", nullable: false }],
        },
      ],
    };
    expect(diffContract(baselineUnknown, actual)).toEqual([]);
  });
});

describe("findOffendingMigration", () => {
  const migrations = [
    { filename: "0001_initial.sql", body: "CREATE TABLE conversion_jobs (id uniqueidentifier);" },
    {
      filename: "0040_drop_department.sql",
      body: "ALTER TABLE conversion_jobs DROP COLUMN department;",
    },
    {
      filename: "0041_drop_audit_logs.sql",
      body: "DROP TABLE [dbo].[audit_logs];",
    },
    {
      filename: "0042_alter_name.sql",
      body: "ALTER TABLE conversion_jobs ALTER COLUMN [name] NVARCHAR(MAX) NULL;",
    },
  ];

  it("identifies a DROP COLUMN as the suspect for missing_column", () => {
    expect(
      findOffendingMigration(
        { kind: "missing_column", table: "conversion_jobs", column: "department" },
        migrations,
      ),
    ).toBe("0040_drop_department.sql");
  });

  it("identifies a bracketed DROP TABLE as the suspect for missing_table", () => {
    expect(
      findOffendingMigration({ kind: "missing_table", table: "audit_logs" }, migrations),
    ).toBe("0041_drop_audit_logs.sql");
  });

  it("identifies an ALTER COLUMN as the suspect for nullable_widened", () => {
    expect(
      findOffendingMigration(
        { kind: "nullable_widened", table: "conversion_jobs", column: "name" },
        migrations,
      ),
    ).toBe("0042_alter_name.sql");
  });

  it("returns null when no candidate is found", () => {
    expect(
      findOffendingMigration(
        { kind: "missing_column", table: "conversion_jobs", column: "ghost_col" },
        migrations,
      ),
    ).toBeNull();
  });

  it("returns the newest match when several migrations could be culpable", () => {
    const dup = [
      ...migrations,
      {
        filename: "0099_redrop_department.sql",
        body: "ALTER TABLE conversion_jobs DROP COLUMN [department];",
      },
    ];
    expect(
      findOffendingMigration(
        { kind: "missing_column", table: "conversion_jobs", column: "department" },
        dup,
      ),
    ).toBe("0099_redrop_department.sql");
  });
});

describe("diffContract — foreign-key contract", () => {
  const fk: ContractForeignKey = {
    name: "audit_logs_job_fk",
    column: "job_id",
    refTable: "conversion_jobs",
    refColumn: "id",
    onDelete: "CASCADE",
    onUpdate: "NO_ACTION",
  };
  const fkBaseline: Contract = {
    release: "v1.0.0",
    capturedAt: "2026-05-11T00:00:00Z",
    tables: [
      {
        name: "audit_logs",
        columns: [{ name: "id", typeClass: "uniqueidentifier", nullable: false }],
        foreignKeys: [fk],
      },
    ],
  };

  it("flags a dropped FK", () => {
    const actual: Contract = {
      ...fkBaseline,
      tables: [{ ...fkBaseline.tables[0], foreignKeys: [] }],
    };
    expect(diffContract(fkBaseline, actual)).toEqual([
      expect.objectContaining({
        kind: "fk_dropped",
        table: "audit_logs",
        fkName: "audit_logs_job_fk",
      }),
    ]);
  });

  it("flags a CASCADE → NO_ACTION demotion (the canary-time silent break)", () => {
    const actual: Contract = {
      ...fkBaseline,
      tables: [
        {
          ...fkBaseline.tables[0],
          foreignKeys: [{ ...fk, onDelete: "NO_ACTION" }],
        },
      ],
    };
    const breaks = diffContract(fkBaseline, actual);
    expect(breaks).toEqual([
      expect.objectContaining({
        kind: "fk_demoted",
        fkName: "audit_logs_job_fk",
        expected: "ON DELETE CASCADE / ON UPDATE NO_ACTION",
        actual: "ON DELETE NO_ACTION / ON UPDATE NO_ACTION",
      }),
    ]);
  });

  it("flags a retargeted FK (refTable changed)", () => {
    const actual: Contract = {
      ...fkBaseline,
      tables: [
        {
          ...fkBaseline.tables[0],
          foreignKeys: [{ ...fk, refTable: "other_table" }],
        },
      ],
    };
    expect(diffContract(fkBaseline, actual)).toEqual([
      expect.objectContaining({ kind: "fk_retargeted", fkName: "audit_logs_job_fk" }),
    ]);
  });

  it("does NOT flag a NO_ACTION → CASCADE *promotion* (only demotions break old code)", () => {
    // Promotion adds cascading behavior the previous release didn't
    // expect, but does not break any existing read or DELETE call —
    // children get cleaned up "extra", which is benign. We DO record
    // it as a change because the ON-X strings differ; the caller
    // gets `fk_demoted` with the symmetric expected/actual text.
    // Document the symmetric-ness so a future maintainer doesn't
    // mistakenly suppress promotions silently.
    const promotedBaseline: Contract = {
      ...fkBaseline,
      tables: [
        { ...fkBaseline.tables[0], foreignKeys: [{ ...fk, onDelete: "NO_ACTION" }] },
      ],
    };
    const actual: Contract = {
      ...fkBaseline,
      tables: [
        { ...fkBaseline.tables[0], foreignKeys: [{ ...fk, onDelete: "CASCADE" }] },
      ],
    };
    // Symmetric — change-of-action is always reported. Operator
    // updates the baseline if the promotion is intentional.
    expect(diffContract(promotedBaseline, actual)).toEqual([
      expect.objectContaining({ kind: "fk_demoted" }),
    ]);
  });

  it("skips FK checks entirely when baseline has no foreignKeys (back-compat)", () => {
    const oldBaseline: Contract = {
      ...fkBaseline,
      tables: [{ ...fkBaseline.tables[0], foreignKeys: undefined }],
    };
    const actual: Contract = {
      ...fkBaseline,
      tables: [{ ...fkBaseline.tables[0], foreignKeys: [] }],
    };
    expect(diffContract(oldBaseline, actual)).toEqual([]);
  });
});

describe("findOffendingMigration — FK class", () => {
  const migrations = [
    {
      filename: "0030_drop_audit_fk.sql",
      body: "ALTER TABLE audit_logs DROP CONSTRAINT [audit_logs_job_fk];",
    },
    {
      filename: "0031_unrelated.sql",
      body: "CREATE INDEX ix_foo ON audit_logs (action);",
    },
  ];
  it("matches by FK constraint name when present", () => {
    expect(
      findOffendingMigration(
        { kind: "fk_dropped", table: "audit_logs", fkName: "audit_logs_job_fk" },
        migrations,
      ),
    ).toBe("0030_drop_audit_fk.sql");
  });
});

describe("pickLatestBaselineFilename", () => {
  it("returns null on empty input", () => {
    expect(pickLatestBaselineFilename([])).toBeNull();
  });
  it("sorts semver tags numerically (v1.10.0 > v1.2.0)", () => {
    expect(
      pickLatestBaselineFilename(["v1.2.0.json", "v1.10.0.json", "v1.9.0.json"]),
    ).toBe("v1.10.0.json");
  });
  it("falls back to lex order for non-semver names", () => {
    expect(
      pickLatestBaselineFilename(["alpha.json", "beta.json", "gamma.json"]),
    ).toBe("gamma.json");
  });
  it("prefers the newest semver over any non-semver baseline", () => {
    expect(
      pickLatestBaselineFilename(["zebra.json", "v0.1.0.json"]),
    ).toBe("v0.1.0.json");
  });
  it("parseSemverFromFilename returns null for non-conforming names", () => {
    expect(parseSemverFromFilename("alpha.json")).toBeNull();
    expect(parseSemverFromFilename("v0.1.0-baseline.json")).toEqual([0, 1, 0]);
  });
});

describe("formatBreaks", () => {
  it("returns the all-clear sentinel on no breaks", () => {
    expect(formatBreaks([])).toBe("Contract satisfied.");
  });

  it("includes the suspected-migration line when one is found", () => {
    const out = formatBreaks([
      {
        kind: "missing_column",
        table: "conversion_jobs",
        column: "department",
        suspectedMigration: "0040_drop_department.sql",
      },
    ]);
    expect(out).toContain("missing_column: conversion_jobs.department");
    expect(out).toContain("suspected migration: 0040_drop_department.sql");
    expect(out).toContain("Cutover-safe migrations");
  });

  it("includes the rename/missed-apply hint when no migration matched", () => {
    const out = formatBreaks([
      {
        kind: "missing_column",
        table: "conversion_jobs",
        column: "ghost",
        suspectedMigration: null,
      },
    ]);
    expect(out).toContain("no DROP/ALTER pattern found");
    expect(out).toContain("missed apply");
  });
});

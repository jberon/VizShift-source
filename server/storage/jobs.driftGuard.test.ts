/**
 * Task #251 — runtime half of the `toConversionJob` mapper-drift guard.
 *
 * The compile-time half lives in `shared/schema.mssql.ts`
 * (`EXPECTED_CONVERSION_JOB_COLUMNS` + the reverse-`never` assertion): it
 * catches a column added to the table but not to the canonical list. This test
 * catches the remaining case — a column that is listed + typed but that the
 * mapper never actually reads — by driving `toConversionJob` with a Proxy row
 * that records every property access. If the accessed set doesn't cover the
 * canonical list, a column would silently drop from every API response.
 *
 * Pure (no DB), so it runs in the default suite.
 */
import { describe, it, expect } from "vitest";
import { toConversionJob } from "./jobs";
import { EXPECTED_CONVERSION_JOB_COLUMNS } from "@shared/schema.mssql";

function recordingRow(accessed: Set<string>): Record<string, unknown> {
  return new Proxy(
    {},
    {
      get(_t, prop) {
        // Only track string column reads; every mapper branch tolerates a
        // `null` value (falsy ternaries, `?? default`, `!!bit`), so returning
        // null exercises the full mapper without throwing.
        if (typeof prop === "string") {
          accessed.add(prop);
          return null;
        }
        return undefined;
      },
    },
  ) as Record<string, unknown>;
}

describe("toConversionJob mapper-drift guard (runtime)", () => {
  it("reads every column in EXPECTED_CONVERSION_JOB_COLUMNS", () => {
    const accessed = new Set<string>();
    toConversionJob(recordingRow(accessed));
    const missing = EXPECTED_CONVERSION_JOB_COLUMNS.filter((c) => !accessed.has(c));
    expect(missing, `toConversionJob never reads: ${missing.join(", ")}`).toEqual([]);
  });

  it("reads no columns outside the canonical list", () => {
    const accessed = new Set<string>();
    toConversionJob(recordingRow(accessed));
    const canonical = new Set<string>(EXPECTED_CONVERSION_JOB_COLUMNS as readonly string[]);
    const extra = [...accessed].filter((k) => !canonical.has(k));
    expect(extra, `mapper reads non-canonical keys: ${extra.join(", ")}`).toEqual([]);
  });
});

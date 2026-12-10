/**
 * Migration-contract integration test (Task #138).
 *
 * Snapshots the live CI MSSQL schema (after `npm run db:push` has
 * applied every migration up to HEAD) and diffs it against the
 * most-recent baseline under `migration-contracts/`. A break means
 * a forward-only migration would silently break a previous-release
 * read path at canary — fail the CI gate here instead.
 *
 * GATED by `RUN_MSSQL_INTEGRATION=1`. The CI workflow brings up an
 * MSSQL service container in `.github/workflows/ci.yml` and sets the
 * gate; the dev sandbox (no container) auto-skips.
 */
import { describe, expect, it } from "vitest";
import { db } from "../server/db.mssql";
import {
  diffContract,
  formatBreaks,
  loadLatestBaseline,
  loadMigrationFilesForGrep,
  snapshotLiveSchema,
} from "../scripts/migration-contract";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";

describe.skipIf(!GATED)("migration contract (integration)", () => {
  it("current schema satisfies the most-recent baseline contract", async () => {
    const baseline = loadLatestBaseline();
    expect(baseline, "no baseline under migration-contracts/").not.toBeNull();
    const tableNames = baseline!.tables.map((t) => t.name);
    const actual = await snapshotLiveSchema(db, "ci-live", tableNames);
    const breaks = diffContract(baseline!, actual, loadMigrationFilesForGrep());
    if (breaks.length > 0) {
      // Surface the formatted block in the failure message so CI logs
      // carry the offending-migration pointer without the operator
      // having to re-run the script locally.
      expect.fail(formatBreaks(breaks));
    }
  }, 30_000);
});

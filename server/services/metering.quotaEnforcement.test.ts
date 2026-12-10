/**
 * Quota enforcement smoke tests — Task #136 (review-fix).
 *
 * Confirms that `enforceQuotaOrAudit` throws QuotaExceededError with
 * the expected shape for each kind that has a chokepoint
 * (token-based, byte-based, minute-based). The DB layer is mocked so
 * these run in CI without a SQL Server container — same posture as
 * `server/storage/admin.test.ts`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../db.mssql", () => ({
  db: {
    selectFrom: vi.fn(),
  },
}));
vi.mock("../audit/chain", () => ({
  appendAuditLog: vi.fn(async () => undefined),
}));

import { enforceQuotaOrAudit, QuotaExceededError } from "./metering";
import { db } from "../db.mssql";
import { appendAuditLog } from "../audit/chain";

function mockUsageAndQuota(opts: {
  usage: number;
  cap: number | null;
  kind?: string;
}): void {
  // Two reads happen inside enforceQuotaOrAudit, IN THIS ORDER:
  //   (1) loadQuota(orgId, kind)
  //         → db.selectFrom("metering_quotas").selectAll()
  //                                          .where().where()
  //                                          .executeTakeFirst()
  //   (2) getOrgUsage(orgId, period)
  //         → db.selectFrom("metering_events").select(eb=>[…])
  //                                          .where().where()
  //                                          .groupBy().execute()
  //   getOrgUsage returns an ARRAY of {event_kind,total} rows; the
  //   real fn picks the requested kind. We seed exactly one row.
  const kind = opts.kind ?? "ai_tokens_in";
  const quotaChain = {
    selectAll: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    executeTakeFirst: vi.fn().mockResolvedValue(
      opts.cap === null
        ? undefined
        : {
            org_id: "Cardiology",
            event_kind: kind,
            cap_per_month: opts.cap,
            updated_at: new Date(),
            updated_by: null,
          },
    ),
  };
  const usageChain = {
    select: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    groupBy: vi.fn().mockReturnThis(),
    execute: vi.fn().mockResolvedValue([
      { event_kind: kind, total: opts.usage },
    ]),
  };
  let call = 0;
  (db.selectFrom as unknown as ReturnType<typeof vi.fn>).mockImplementation(
    (_table: string) => {
      call += 1;
      return call === 1 ? quotaChain : usageChain;
    },
  );
}

describe("enforceQuotaOrAudit — token / byte / minute caps", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ai_tokens_in: throws QuotaExceededError when used + amount > cap", async () => {
    mockUsageAndQuota({ usage: 9_500, cap: 10_000, kind: "ai_tokens_in" });
    await expect(
      enforceQuotaOrAudit({
        orgId: "Cardiology",
        kind: "ai_tokens_in",
        amount: 1_000,
        caller: "openai_chat",
      }),
    ).rejects.toThrow(QuotaExceededError);
    expect(appendAuditLog).toHaveBeenCalledTimes(1);
    const call = (appendAuditLog as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.action).toBe("quota_exceeded");
    expect(call.details.kind).toBe("ai_tokens_in");
    expect(call.details.cap).toBe(10_000);
    expect(call.details.used).toBe(9_500);
    expect(call.details.amount).toBe(1_000);
  });

  it("storage_bytes_written: throws when next-byte total exceeds cap", async () => {
    mockUsageAndQuota({ usage: 9 * 1_073_741_824, cap: 10 * 1_073_741_824, kind: "storage_bytes_written" });
    await expect(
      enforceQuotaOrAudit({
        orgId: "Cardiology",
        kind: "storage_bytes_written",
        amount: 2 * 1_073_741_824,
        caller: "upload",
      }),
    ).rejects.toThrow(QuotaExceededError);
    const call = (appendAuditLog as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.action).toBe("quota_exceeded");
    expect(call.details.kind).toBe("storage_bytes_written");
  });

  it("conversion_minutes: throws when 1-min lower-bound estimate exceeds cap", async () => {
    mockUsageAndQuota({ usage: 60, cap: 60, kind: "conversion_minutes" });
    await expect(
      enforceQuotaOrAudit({
        orgId: "Cardiology",
        kind: "conversion_minutes",
        amount: 1,
        caller: "worker_conversion",
      }),
    ).rejects.toThrow(QuotaExceededError);
    const call = (appendAuditLog as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.details.kind).toBe("conversion_minutes");
  });

  it("sidecar_minutes: throws when cap is zero", async () => {
    mockUsageAndQuota({ usage: 0, cap: 0, kind: "sidecar_minutes" });
    await expect(
      enforceQuotaOrAudit({
        orgId: "Cardiology",
        kind: "sidecar_minutes",
        amount: 1,
        caller: "sidecar_materialize",
      }),
    ).rejects.toThrow(QuotaExceededError);
  });

  it("no quota row: passes silently and writes no audit", async () => {
    mockUsageAndQuota({ usage: 999_999, cap: null });
    await expect(
      enforceQuotaOrAudit({
        orgId: "Cardiology",
        kind: "ai_tokens_in",
        amount: 1_000_000,
        caller: "openai_chat",
      }),
    ).resolves.toBeUndefined();
    expect(appendAuditLog).not.toHaveBeenCalled();
  });

  it("under cap: passes silently", async () => {
    mockUsageAndQuota({ usage: 1_000, cap: 10_000 });
    await expect(
      enforceQuotaOrAudit({
        orgId: "Cardiology",
        kind: "ai_tokens_in",
        amount: 500,
        caller: "openai_chat",
      }),
    ).resolves.toBeUndefined();
    expect(appendAuditLog).not.toHaveBeenCalled();
  });

  it("QuotaExceededError carries code QUOTA_EXCEEDED", async () => {
    mockUsageAndQuota({ usage: 100, cap: 100, kind: "ai_request" });
    try {
      await enforceQuotaOrAudit({
        orgId: "Cardiology",
        kind: "ai_request",
        amount: 1,
        caller: "openai_chat",
      });
      throw new Error("expected throw");
    } catch (err) {
      expect((err as { code?: string }).code).toBe("QUOTA_EXCEEDED");
      expect(err).toBeInstanceOf(QuotaExceededError);
    }
  });
});

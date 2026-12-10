/**
 * Task #492 — unit tests for the server-side Fabric run follower.
 *
 * Everything is injected (deps object) so these tests run without a DB,
 * clock, or network. Contracts proven here:
 *  - disabled paths (movement off / credential unusable) touch nothing;
 *  - only ACTIVE runs past the staleness gate are polled (the browser's
 *    20-second auto-follow keeps rows fresh → the follower yields);
 *  - the per-tick poll cap bounds a whole-estate kick;
 *  - a Completed transition triggers arrival verification EXACTLY when
 *    this poller's CAS write persisted the transition (cross-replica
 *    exactly-once), with the follower's own actor + system scope;
 *  - after N consecutive poll failures the follower stamps a visible
 *    stall marker (CAS-guarded), audits it once, then leaves the run
 *    alone until someone else demonstrably hears from Microsoft;
 *  - a token failure aborts the tick as an infrastructure problem —
 *    it never counts against any run's failure budget.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../index", () => ({ log: vi.fn() }));
// The runtime module (imported for applyRunStatusPoll etc.) pulls in the
// storage + audit-chain modules at load; stub them so this unit suite
// never touches a database. Every call path here uses injected deps.
vi.mock("../storage", () => ({ storage: {} }));
vi.mock("../audit/chain", () => ({ appendAuditLog: vi.fn() }));

import {
  followFabricRunsOnce,
  resetFollowerMemory,
  type FollowerDeps,
} from "./fabricRunFollower";
import { RUN_FOLLOWER_ACTOR, SYSTEM_SCOPE } from "../services/fabricMovementRuntime";
import type { MovementItemState } from "../services/fabricMovementStore";

const NOW = 1_750_000_000_000;
const iso = (ms: number) => new Date(ms).toISOString();

function itemState(over: Partial<MovementItemState> & { lastRun?: MovementItemState["lastRun"] }): MovementItemState {
  return {
    itemId: "item-1",
    displayName: "Move sales.qvd",
    workspaceId: "ws-1",
    createdAt: iso(NOW - 3_600_000),
    sourceBinding: "unknown",
    ...over,
  } as MovementItemState;
}

/** An active run last heard from `ageMs` ago. */
function activeRun(instanceId: string, ageMs: number, status: "NotStarted" | "InProgress" = "InProgress") {
  return {
    jobInstanceId: instanceId,
    status,
    startedAt: iso(NOW - ageMs - 60_000),
    refreshedAt: iso(NOW - ageMs),
  };
}

function makeDeps(state: Record<string, MovementItemState>, over: Partial<FollowerDeps> = {}): FollowerDeps {
  return {
    getMovementConfig: vi.fn(async () => ({
      workspaceId: "ws-1",
      lakehouseId: null,
      enabled: true,
    })),
    getMovementCredential: vi.fn(async () => ({
      present: true,
      credential: { authMode: "client_secret", tenantId: "t", clientId: "c", clientSecret: "s" },
    })),
    getMovementState: vi.fn(async () => state),
    casPatch: vi.fn(async (_id: string, compute: (cur: MovementItemState) => Partial<MovementItemState> | null) => {
      // Apply against the provided state so guard behavior is real.
      const cur = state[_id];
      const patch = cur ? compute(cur) : null;
      if (patch === null) return { ok: true as const, written: false as const };
      state[_id] = { ...cur, ...patch } as MovementItemState;
      return { ok: true as const, written: true as const };
    }),
    getToken: vi.fn(async () => ({ token: "tok" })),
    getJobInstance: vi.fn(async () => ({
      ok: true as const,
      instance: { status: "InProgress" as const },
    })),
    applyPoll: vi.fn(async () => ({
      cas: { ok: true as const, written: true as const },
      transition: null,
    })),
    verifyArrival: vi.fn(async () => ({
      kind: "computed" as const,
      record: { verdict: "verified" },
      itemId: "item-1",
      cas: { ok: true, written: true },
      stamped: true,
    })),
    appendAudit: vi.fn(async () => undefined),
    now: () => NOW,
    minGapMs: 20_000,
    maxPollsPerTick: 25,
    giveUpAfter: 5,
    logger: vi.fn(),
    ...over,
  } as unknown as FollowerDeps;
}

beforeEach(() => {
  resetFollowerMemory();
});

describe("followFabricRunsOnce", () => {
  it("does nothing when live movement is disabled", async () => {
    const deps = makeDeps({});
    (deps.getMovementConfig as ReturnType<typeof vi.fn>).mockResolvedValue({ enabled: false });
    const r = await followFabricRunsOnce(deps);
    expect(r.enabled).toBe(false);
    expect(deps.getMovementState).not.toHaveBeenCalled();
  });

  it("does nothing when no usable credential is stored", async () => {
    const deps = makeDeps({});
    (deps.getMovementCredential as ReturnType<typeof vi.fn>).mockResolvedValue({
      present: false,
      credential: null,
    });
    const r = await followFabricRunsOnce(deps);
    expect(r.enabled).toBe(false);
    expect(deps.getMovementState).not.toHaveBeenCalled();
  });

  it("polls only stale ACTIVE runs — fresh and terminal rows are left alone", async () => {
    const state: Record<string, MovementItemState> = {
      "m-stale": itemState({ lastRun: activeRun("run-a", 45_000) }),
      "m-fresh": itemState({ itemId: "item-2", lastRun: activeRun("run-b", 5_000) }),
      "m-done": itemState({
        itemId: "item-3",
        lastRun: { jobInstanceId: "run-c", status: "Completed", startedAt: iso(NOW - 90_000) },
        verification: { verdict: "verified", jobInstanceId: "run-c", checkedAt: iso(NOW - 80_000) },
      }),
    };
    const deps = makeDeps(state);
    const r = await followFabricRunsOnce(deps);
    expect(r.considered).toBe(2); // the two active runs
    expect(r.polled).toBe(1);
    expect(r.skippedFresh).toBe(1);
    expect(deps.getJobInstance).toHaveBeenCalledTimes(1);
    expect(deps.getJobInstance).toHaveBeenCalledWith(
      expect.objectContaining({ jobInstanceId: "run-a", workspaceId: "ws-1", itemId: "item-1" }),
    );
    // The Completed run already has its verdict — nothing to recover.
    expect(deps.verifyArrival).not.toHaveBeenCalled();
  });

  it("caps polls per tick and reports it", async () => {
    const state: Record<string, MovementItemState> = {
      "m-1": itemState({ lastRun: activeRun("run-1", 60_000) }),
      "m-2": itemState({ itemId: "item-2", lastRun: activeRun("run-2", 60_000) }),
    };
    const deps = makeDeps(state, { maxPollsPerTick: 1 });
    const r = await followFabricRunsOnce(deps);
    expect(r.polled).toBe(1);
    expect(r.capped).toBe(true);
  });

  it("verifies arrival exactly once when ITS CAS write lands the Completed transition", async () => {
    const state: Record<string, MovementItemState> = {
      "m-1": itemState({ lastRun: activeRun("run-1", 60_000) }),
    };
    const deps = makeDeps(state, {
      applyPoll: vi.fn(async () => ({
        cas: { ok: true as const, written: true as const },
        transition: { instanceId: "run-1", from: "InProgress", to: "Completed" },
      })),
    });
    const r = await followFabricRunsOnce(deps);
    expect(r.transitions).toBe(1);
    expect(r.verified).toBe(1);
    expect(deps.verifyArrival).toHaveBeenCalledTimes(1);
    expect(deps.verifyArrival).toHaveBeenCalledWith({
      mappingId: "m-1",
      actor: RUN_FOLLOWER_ACTOR,
      scope: SYSTEM_SCOPE,
    });
  });

  it("does NOT verify when another replica won the CAS race", async () => {
    const state: Record<string, MovementItemState> = {
      "m-1": itemState({ lastRun: activeRun("run-1", 60_000) }),
    };
    const deps = makeDeps(state, {
      applyPoll: vi.fn(async () => ({
        // The OTHER replica's write persisted the transition — this
        // poller's write reported nothing new.
        cas: { ok: true as const, written: false as const },
        transition: null,
      })),
    });
    const r = await followFabricRunsOnce(deps);
    expect(r.transitions).toBe(0);
    expect(deps.verifyArrival).not.toHaveBeenCalled();
  });

  it("does not verify on non-Completed transitions", async () => {
    const state: Record<string, MovementItemState> = {
      "m-1": itemState({ lastRun: activeRun("run-1", 60_000, "NotStarted") }),
    };
    const deps = makeDeps(state, {
      applyPoll: vi.fn(async () => ({
        cas: { ok: true as const, written: true as const },
        transition: { instanceId: "run-1", from: "NotStarted", to: "InProgress" },
      })),
    });
    const r = await followFabricRunsOnce(deps);
    expect(r.transitions).toBe(1);
    expect(deps.verifyArrival).not.toHaveBeenCalled();
  });

  it("counts a blocked verification honestly (verifyFailures, not verified)", async () => {
    const state: Record<string, MovementItemState> = {
      "m-1": itemState({ lastRun: activeRun("run-1", 60_000) }),
    };
    const deps = makeDeps(state, {
      applyPoll: vi.fn(async () => ({
        cas: { ok: true as const, written: true as const },
        transition: { instanceId: "run-1", from: "InProgress", to: "Completed" },
      })),
      verifyArrival: vi.fn(async () => ({
        kind: "blocked" as const,
        status: 409 as const,
        error: "No lakehouse ID configured",
      })),
    });
    const r = await followFabricRunsOnce(deps);
    expect(r.verified).toBe(0);
    expect(r.verifyFailures).toBe(1);
  });

  it("gives up after N consecutive failures: stamps the stall once, audits once, then skips until an external refresh", async () => {
    const state: Record<string, MovementItemState> = {
      "m-1": itemState({ lastRun: activeRun("run-1", 60_000) }),
    };
    const longError = "getJobInstance failed: 500 " + "x".repeat(400);
    const deps = makeDeps(state, {
      giveUpAfter: 2,
      getJobInstance: vi.fn(async () => ({ ok: false as const, error: longError })),
    });

    // Tick 1: one failure — under the budget, nothing stamped.
    let r = await followFabricRunsOnce(deps);
    expect(r.pollFailures).toBe(1);
    expect(r.stalledNow).toBe(0);
    expect(deps.appendAudit).not.toHaveBeenCalled();
    expect(state["m-1"].lastRun?.followerStalledAt).toBeUndefined();

    // Tick 2: second consecutive failure — stall stamped + audited.
    r = await followFabricRunsOnce(deps);
    expect(r.stalledNow).toBe(1);
    expect(state["m-1"].lastRun?.followerStalledAt).toBe(iso(NOW));
    // Persisted reason is trimmed — never an unbounded upstream blob.
    expect(state["m-1"].lastRun?.followerStalledReason).toHaveLength(300);
    expect(deps.appendAudit).toHaveBeenCalledTimes(1);
    expect(deps.appendAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        username: RUN_FOLLOWER_ACTOR.username,
        details: expect.objectContaining({
          op: "movement_follower_stalled",
          mappingId: "m-1",
          jobInstanceId: "run-1",
          consecutiveFailures: 2,
        }),
      }),
    );

    // Tick 3: stalled — no further poll, no second audit.
    const callsBefore = (deps.getJobInstance as ReturnType<typeof vi.fn>).mock.calls.length;
    r = await followFabricRunsOnce(deps);
    expect(r.skippedStalled).toBe(1);
    expect((deps.getJobInstance as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBefore);
    expect(deps.appendAudit).toHaveBeenCalledTimes(1);

    // Someone else (page poll / other replica) hears from Microsoft:
    // refreshedAt moves PAST the stall time → the follower resumes.
    state["m-1"] = itemState({
      lastRun: {
        ...state["m-1"].lastRun!,
        refreshedAt: iso(NOW + 30_000),
        followerStalledAt: undefined,
        followerStalledReason: undefined,
      },
    });
    const depsLater = makeDeps(state, {
      giveUpAfter: 2,
      now: () => NOW + 120_000,
      getJobInstance: deps.getJobInstance,
      appendAudit: deps.appendAudit,
    });
    r = await followFabricRunsOnce(depsLater);
    expect(r.skippedStalled).toBe(0);
    expect(r.polled).toBe(1);
  });

  it("honors a PERSISTED stall marker (restart / other replica): no poll until someone hears from Microsoft after it", async () => {
    // Fresh in-process memory (beforeEach resets it) — only the durable
    // marker on the state row says this run was stalled. A restarted or
    // sibling replica must respect it instead of re-polling a run the
    // estate already gave up on.
    const state: Record<string, MovementItemState> = {
      "m-1": itemState({
        lastRun: {
          ...activeRun("run-1", 60_000),
          followerStalledAt: iso(NOW - 30_000),
          followerStalledReason: "Fabric API 500 — boom",
        },
      }),
    };
    const deps = makeDeps(state);
    let r = await followFabricRunsOnce(deps);
    expect(r.skippedStalled).toBe(1);
    expect(r.polled).toBe(0);
    expect(deps.getJobInstance).not.toHaveBeenCalled();

    // A page poll on ANOTHER replica heard from Microsoft after the
    // stall (refreshedAt advanced past the marker) → the durable gate
    // opens, even though the marker itself is still on the row.
    state["m-1"] = itemState({
      lastRun: {
        ...state["m-1"].lastRun!,
        refreshedAt: iso(NOW - 25_000),
      },
    });
    r = await followFabricRunsOnce(deps);
    expect(r.skippedStalled).toBe(0);
    expect(r.polled).toBe(1);
  });

  it("guards the stall stamp with CAS: a superseded or already-terminal run is never stamped", async () => {
    const state: Record<string, MovementItemState> = {
      "m-1": itemState({ lastRun: activeRun("run-1", 60_000) }),
    };
    let captured: ((cur: MovementItemState) => Partial<MovementItemState> | null) | null = null;
    const deps = makeDeps(state, {
      giveUpAfter: 1,
      getJobInstance: vi.fn(async () => ({ ok: false as const, error: "boom" })),
      casPatch: vi.fn(async (_id: string, compute: (cur: MovementItemState) => Partial<MovementItemState> | null) => {
        captured = compute;
        return { ok: true as const, written: false as const };
      }),
    });
    const r = await followFabricRunsOnce(deps);
    // CAS write reported nothing written → the audit must not fire, and
    // the tick report must not claim a stall THIS replica didn't stamp.
    expect(r.stalledNow).toBe(0);
    expect(deps.appendAudit).not.toHaveBeenCalled();
    expect(captured).not.toBeNull();
    const compute = captured!;
    // A newer run replaced the one we failed on → no stamp.
    expect(
      compute(itemState({ lastRun: activeRun("run-NEWER", 1_000) })),
    ).toBeNull();
    // The run reached a terminal status meanwhile → no stamp.
    expect(
      compute(
        itemState({
          lastRun: { jobInstanceId: "run-1", status: "Completed", startedAt: iso(NOW - 90_000) },
        }),
      ),
    ).toBeNull();
    // Already stalled (other replica) → no double stamp.
    expect(
      compute(
        itemState({
          lastRun: { ...activeRun("run-1", 60_000), followerStalledAt: iso(NOW - 5_000) },
        }),
      ),
    ).toBeNull();
  });

  it("treats a token failure as infrastructure: aborts the tick, no per-run failure budget burned", async () => {
    const state: Record<string, MovementItemState> = {
      "m-1": itemState({ lastRun: activeRun("run-1", 60_000) }),
    };
    const deps = makeDeps(state, {
      giveUpAfter: 1,
      getToken: vi.fn(async () => ({ error: "AADSTS700016: app not found" })),
    });
    let r = await followFabricRunsOnce(deps);
    expect(r.tokenError).toContain("AADSTS700016");
    expect(r.polled).toBe(0);
    expect(deps.getJobInstance).not.toHaveBeenCalled();

    // Token recovers → the run polls normally; giveUpAfter=1 would have
    // stalled it instantly had the token failure counted against it.
    const depsOk = makeDeps(state, { giveUpAfter: 1 });
    r = await followFabricRunsOnce(depsOk);
    expect(r.polled).toBe(1);
    expect(r.stalledNow).toBe(0);
  });
});

describe("verification recovery for Completed-but-unverified runs", () => {
  const completedRun = (id: string, over: Record<string, unknown> = {}) => ({
    jobInstanceId: id,
    status: "Completed" as const,
    startedAt: iso(NOW - 300_000),
    refreshedAt: iso(NOW - 120_000),
    ...over,
  });

  it("claims and verifies a Completed run whose verdict never landed (crash recovery)", async () => {
    const state: Record<string, MovementItemState> = {
      "m-1": itemState({ lastRun: completedRun("run-1") }),
    };
    const deps = makeDeps(state);
    const r = await followFabricRunsOnce(deps);
    expect(r.verifyRecoveries).toBe(1);
    expect(r.verified).toBe(1);
    expect(deps.verifyArrival).toHaveBeenCalledTimes(1);
    expect(deps.verifyArrival).toHaveBeenCalledWith({
      mappingId: "m-1",
      actor: RUN_FOLLOWER_ACTOR,
      scope: SYSTEM_SCOPE,
    });
    // The claim is durable — it survives replica death as a state-row stamp.
    expect(state["m-1"].lastRun?.followerVerifyAttemptAt).toBe(iso(NOW));
  });

  it("a claimed attempt is not hammered — retried only after the gap", async () => {
    const state: Record<string, MovementItemState> = {
      "m-1": itemState({ lastRun: completedRun("run-1") }),
    };
    const deps = makeDeps(state);
    await followFabricRunsOnce(deps); // claims; mocked verify records no verdict
    const again = await followFabricRunsOnce(deps);
    expect(again.verifyRecoveries).toBe(0);
    expect(deps.verifyArrival).toHaveBeenCalledTimes(1);

    // Past the gap (attempt died mid-verify) → any replica retries.
    const later = makeDeps(state, {
      verifyArrival: deps.verifyArrival,
      now: () => NOW + 61_000,
    });
    const r3 = await followFabricRunsOnce(later);
    expect(r3.verifyRecoveries).toBe(1);
    expect(deps.verifyArrival).toHaveBeenCalledTimes(2);
  });

  it("a verdict for the CURRENT run ends recovery; one for an OLDER run does not", async () => {
    const state: Record<string, MovementItemState> = {
      "m-current": itemState({
        lastRun: completedRun("run-9"),
        verification: { verdict: "mismatch", jobInstanceId: "run-9", checkedAt: iso(NOW - 60_000) },
      }),
      "m-older": itemState({
        itemId: "item-2",
        lastRun: completedRun("run-9"),
        verification: { verdict: "verified", jobInstanceId: "run-8", checkedAt: iso(NOW - 600_000) },
      }),
    };
    const deps = makeDeps(state);
    const r = await followFabricRunsOnce(deps);
    expect(r.verifyRecoveries).toBe(1);
    expect(deps.verifyArrival).toHaveBeenCalledTimes(1);
    expect(deps.verifyArrival).toHaveBeenCalledWith(
      expect.objectContaining({ mappingId: "m-older" }),
    );
  });

  it("skips when another replica's claim won the CAS race", async () => {
    const state: Record<string, MovementItemState> = {
      "m-1": itemState({ lastRun: completedRun("run-1") }),
    };
    const deps = makeDeps(state, {
      casPatch: vi.fn(async () => ({ ok: true as const, written: false as const })),
    });
    const r = await followFabricRunsOnce(deps);
    expect(r.verifyRecoveries).toBe(0);
    expect(deps.verifyArrival).not.toHaveBeenCalled();
  });
});

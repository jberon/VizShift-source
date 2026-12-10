/**
 * Task #79 — pure tests for `computeStale`. The aggregate query is
 * tested implicitly via the production route handler integration
 * test; the staleness predicate is the policy decision worth
 * pinning here.
 */
import { describe, it, expect } from "vitest";
import { computeStale, SIDECAR_STALE_WARN_MS } from "./sidecarStatus";

const NOW = new Date("2026-05-09T12:00:00Z").getTime();

describe("computeStale", () => {
  it("disabled sidecar is never stale", () => {
    expect(computeStale(false, new Date(NOW - 99 * 60 * 60 * 1000), SIDECAR_STALE_WARN_MS, NOW))
      .toBe(false);
  });

  it("freshly-installed cluster (no claims yet, no pending) is not stale", () => {
    expect(computeStale(true, null, SIDECAR_STALE_WARN_MS, NOW)).toBe(false);
  });

  it("never-claimed sidecar with young pending backlog is not stale", () => {
    expect(computeStale(true, null, SIDECAR_STALE_WARN_MS, NOW, 5 * 60 * 1000)).toBe(false);
  });

  it("never-claimed sidecar with OLD pending backlog IS stale (token wrong / service down)", () => {
    expect(computeStale(true, null, SIDECAR_STALE_WARN_MS, NOW, 60 * 60 * 1000, 5)).toBe(true);
  });

  it("idle queue (queueDepth=0) with old claim is NOT stale (no alert fatigue)", () => {
    expect(
      computeStale(true, new Date(NOW - 99 * 60 * 60 * 1000), SIDECAR_STALE_WARN_MS, NOW, null, 0),
    ).toBe(false);
  });

  it("backed-up queue (queueDepth>0) with old claim IS stale", () => {
    expect(
      computeStale(true, new Date(NOW - 99 * 60 * 60 * 1000), SIDECAR_STALE_WARN_MS, NOW, null, 5),
    ).toBe(true);
  });

  it("recent claim (within warn window) is not stale", () => {
    expect(
      computeStale(true, new Date(NOW - 5 * 60 * 1000), SIDECAR_STALE_WARN_MS, NOW, null, 5),
    ).toBe(false);
  });

  it("claim older than warn window is stale", () => {
    expect(
      computeStale(true, new Date(NOW - 31 * 60 * 1000), SIDECAR_STALE_WARN_MS, NOW, null, 5),
    ).toBe(true);
  });

  it("boundary exactly at warn window is not stale (strict >)", () => {
    expect(
      computeStale(true, new Date(NOW - SIDECAR_STALE_WARN_MS), SIDECAR_STALE_WARN_MS, NOW),
    ).toBe(false);
  });
});

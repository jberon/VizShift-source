/**
 * Task #410 — ?tab= URL sync helper.
 *
 * urlWithTab is the pure core: it must preserve unrelated query params and
 * the hash, and replace (not duplicate) an existing tab value. syncTabToUrl
 * must rewrite the address bar via replaceState — same history length — so
 * tab clicks never pile up back-button entries.
 */
import { describe, it, expect } from "vitest";
import { urlWithTab, syncTabToUrl } from "./tabUrlSync";

describe("urlWithTab", () => {
  it("adds ?tab= to a bare path", () => {
    expect(urlWithTab("suggestions", "https://app.example.org/admin/qvd-registry")).toBe(
      "/admin/qvd-registry?tab=suggestions",
    );
  });

  it("replaces an existing tab value without duplicating the param", () => {
    expect(urlWithTab("health", "https://app.example.org/admin/qvd-registry?tab=mappings")).toBe(
      "/admin/qvd-registry?tab=health",
    );
  });

  it("preserves unrelated query params and the hash", () => {
    expect(
      urlWithTab("bulk", "https://app.example.org/admin/qvd-registry?file=Sales.qvd#anchor"),
    ).toBe("/admin/qvd-registry?file=Sales.qvd&tab=bulk#anchor");
  });

  it("defaults to the current location", () => {
    window.history.replaceState({}, "", "/roi?tab=tracking");
    expect(urlWithTab("tracker")).toBe("/roi?tab=tracker");
  });
});

describe("syncTabToUrl", () => {
  it("rewrites the address bar without adding history entries", () => {
    window.history.replaceState({}, "", "/admin/qvd-registry?tab=mappings");
    const before = window.history.length;

    syncTabToUrl("probe-creds");

    expect(window.location.pathname + window.location.search).toBe(
      "/admin/qvd-registry?tab=probe-creds",
    );
    expect(window.history.length).toBe(before);
  });
});

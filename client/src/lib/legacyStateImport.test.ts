import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  adoptLegacyLocalStorageKey,
  isIntegerString,
  jsonArrayOf,
} from "./legacyStateImport";

/**
 * Contract tests for the one-time pre-rename (QlikShift → VizShift,
 * 2026-08-20) localStorage carry-over: adopt once, validate first, never
 * overwrite, always retire the legacy key, never throw.
 */

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("adoptLegacyLocalStorageKey", () => {
  it("adopts a valid legacy value and removes the legacy key", () => {
    localStorage.setItem("qlikshift-thing", '["a"]');
    adoptLegacyLocalStorageKey("vizshift-thing", "qlikshift-thing", () => true);
    expect(localStorage.getItem("vizshift-thing")).toBe('["a"]');
    expect(localStorage.getItem("qlikshift-thing")).toBeNull();
  });

  it("does nothing when the legacy key is absent", () => {
    adoptLegacyLocalStorageKey("vizshift-thing", "qlikshift-thing", () => true);
    expect(localStorage.getItem("vizshift-thing")).toBeNull();
  });

  it("NEVER overwrites an existing new key — even an empty-string one", () => {
    localStorage.setItem("vizshift-thing", "");
    localStorage.setItem("qlikshift-thing", "legacy");
    adoptLegacyLocalStorageKey("vizshift-thing", "qlikshift-thing", () => true);
    expect(localStorage.getItem("vizshift-thing")).toBe("");
    // The legacy key is still retired so it can never resurrect later.
    expect(localStorage.getItem("qlikshift-thing")).toBeNull();
  });

  it("discards an invalid legacy value and still retires the key", () => {
    localStorage.setItem("qlikshift-thing", "{corrupt");
    adoptLegacyLocalStorageKey("vizshift-thing", "qlikshift-thing", jsonArrayOf(() => true));
    expect(localStorage.getItem("vizshift-thing")).toBeNull();
    expect(localStorage.getItem("qlikshift-thing")).toBeNull();
  });

  it("treats a throwing validator as invalid instead of crashing", () => {
    localStorage.setItem("qlikshift-thing", "anything");
    expect(() =>
      adoptLegacyLocalStorageKey("vizshift-thing", "qlikshift-thing", () => {
        throw new Error("validator bug");
      }),
    ).not.toThrow();
    expect(localStorage.getItem("vizshift-thing")).toBeNull();
    expect(localStorage.getItem("qlikshift-thing")).toBeNull();
  });

  it("swallows storage write failures (private mode, quota)", () => {
    localStorage.setItem("qlikshift-thing", "legacy");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(() =>
      adoptLegacyLocalStorageKey("vizshift-thing", "qlikshift-thing", () => true),
    ).not.toThrow();
  });
});

describe("jsonArrayOf", () => {
  const stringArray = jsonArrayOf((el) => typeof el === "string");

  it("accepts a JSON array whose elements all pass", () => {
    expect(stringArray('["a","b"]')).toBe(true);
    expect(stringArray("[]")).toBe(true);
  });

  it("rejects non-arrays, malformed JSON, and bad elements", () => {
    expect(stringArray('{"a":1}')).toBe(false);
    expect(stringArray("not json")).toBe(false);
    expect(stringArray('["a",1]')).toBe(false);
  });
});

describe("isIntegerString", () => {
  it("accepts plain non-negative integers only", () => {
    expect(isIntegerString("0")).toBe(true);
    expect(isIntegerString("1755640000000")).toBe(true);
    expect(isIntegerString("-3")).toBe(false);
    expect(isIntegerString("1.5")).toBe(false);
    expect(isIntegerString("12abc")).toBe(false);
    expect(isIntegerString("")).toBe(false);
  });
});

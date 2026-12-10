import { describe, it, expect } from "vitest";
import { isTransientError } from "./transientErrors";

describe("isTransientError", () => {
  it("classifies tedious connection errors as transient", () => {
    expect(isTransientError(new Error("ESOCKET: connection lost"))).toBe(true);
    expect(isTransientError(new Error("ETIMEDOUT"))).toBe(true);
    expect(isTransientError(new Error("Connection is closed."))).toBe(true);
    expect(isTransientError(new Error("Failed to connect to mssql:1433"))).toBe(true);
  });

  it("classifies tarn pool exhaustion as transient", () => {
    expect(isTransientError(new Error("Resource timed out"))).toBe(true);
    expect(isTransientError(new Error("pool is draining"))).toBe(true);
  });

  it("classifies SQL Server deadlock as transient", () => {
    expect(isTransientError(new Error("Transaction (Process ID 53) was deadlocked"))).toBe(true);
    expect(isTransientError(new Error("SQLSTATE 40001"))).toBe(true);
  });

  it("classifies DNS / pipe transients (k8s rollouts) as transient", () => {
    expect(isTransientError(new Error("getaddrinfo EAI_AGAIN mssql"))).toBe(true);
    expect(isTransientError(new Error("write EPIPE"))).toBe(true);
  });

  it("classifies undici / sidecar fetch failures as transient", () => {
    expect(isTransientError(new Error("fetch failed"))).toBe(true);
    expect(isTransientError(new Error("UND_ERR_SOCKET"))).toBe(true);
    expect(isTransientError(new Error("UND_ERR_CONNECT_TIMEOUT"))).toBe(true);
  });

  it("classifies S3 throttling as transient", () => {
    expect(isTransientError(new Error("SlowDown: please reduce request rate"))).toBe(true);
    expect(isTransientError(new Error("503 Service Unavailable"))).toBe(true);
  });

  it("does NOT classify parse / validation / translation errors as transient", () => {
    expect(isTransientError(new Error("pbixValidationIssues: roundtrip_RT_001"))).toBe(false);
    expect(isTransientError(new Error("Failed to parse QVF: bad magic"))).toBe(false);
    expect(isTransientError(new Error("MANUAL_REWRITE_REQUIRED"))).toBe(false);
    expect(isTransientError(new Error("Invalid Section Access table"))).toBe(false);
    expect(isTransientError(new Error("DAX translation failed"))).toBe(false);
  });

  it("returns false for non-error inputs", () => {
    expect(isTransientError(null)).toBe(false);
    expect(isTransientError(undefined)).toBe(false);
    expect(isTransientError({})).toBe(false);
    expect(isTransientError(42)).toBe(false);
    expect(isTransientError("")).toBe(false);
  });

  it("matches case-insensitively", () => {
    expect(isTransientError(new Error("esocket"))).toBe(true);
    expect(isTransientError(new Error("DEADLOCK"))).toBe(true);
  });
});

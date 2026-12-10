/**
 * Tests for `parseWatcherIngestHeaders` (Task #115).
 *
 * The watcher route reads payload headers via `req.get(...)`. If a
 * future caller passes a partial request object (e.g. a test harness
 * or internal dispatcher that omits `.get`), the route used to throw
 * a TypeError and surface as an opaque 500. The guarded parser
 * returns a typed 400 result instead.
 */
import { describe, it, expect } from "vitest";
import type { Request } from "express";
import { parseWatcherIngestHeaders } from "./watcherIngestHeaders";

function makeReq(headers: Record<string, string | undefined>): Request {
  return {
    get: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
}

const SHA = "a".repeat(64);

const VALID = {
  "x-watch-folder": "\\\\nas01\\qlik",
  "x-watch-file-path": "\\\\nas01\\qlik\\Sales.qvd",
  "x-watch-file-name": "Sales.qvd",
  "x-watch-sha256": SHA,
  "x-watch-size": "1234",
  "x-watch-priority": "high",
  "x-watch-host": "host-a",
  "x-watch-department": "finance",
  "x-watch-project": "fy26",
};

describe("parseWatcherIngestHeaders", () => {
  it("returns the parsed headers for a normal Express request", () => {
    const result = parseWatcherIngestHeaders(makeReq(VALID));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      folderPath: "\\\\nas01\\qlik",
      filePath: "\\\\nas01\\qlik\\Sales.qvd",
      fileName: "Sales.qvd",
      fileType: "qvd",
      declaredSha: SHA,
      sizeHeader: 1234,
      department: "finance",
      project: "fy26",
      priority: "high",
      host: "host-a",
    });
  });

  it("returns a 400 for a bare { body } request (no .get) instead of throwing", () => {
    const bare = { body: Buffer.from("payload") } as unknown as Request;
    const result = parseWatcherIngestHeaders(bare);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(400);
    expect(result.code).toBe("MISSING_REQUIRED_HEADER");
  });

  it("returns a 400 when a required header is missing", () => {
    const result = parseWatcherIngestHeaders(
      makeReq({ ...VALID, "x-watch-folder": undefined }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(400);
    expect(result.code).toBe("MISSING_REQUIRED_HEADER");
    expect(result.error).toMatch(/x-watch-folder/);
  });

  it("returns a 400 for a malformed sha256", () => {
    const result = parseWatcherIngestHeaders(
      makeReq({ ...VALID, "x-watch-sha256": "not-hex" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("INVALID_SHA256_HEADER");
  });

  it("returns a 400 for a non-numeric size header", () => {
    const result = parseWatcherIngestHeaders(
      makeReq({ ...VALID, "x-watch-size": "abc" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("INVALID_SIZE_HEADER");
  });

  it("returns a 400 for a fractional size header", () => {
    const result = parseWatcherIngestHeaders(
      makeReq({ ...VALID, "x-watch-size": "1234.5" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("INVALID_SIZE_HEADER");
  });

  it("returns a 400 for a negative size header", () => {
    const result = parseWatcherIngestHeaders(
      makeReq({ ...VALID, "x-watch-size": "-1" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("INVALID_SIZE_HEADER");
  });

  it("returns a 400 for an unsupported file extension", () => {
    const result = parseWatcherIngestHeaders(
      makeReq({ ...VALID, "x-watch-file-name": "Sales.xlsx" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("UNSUPPORTED_FILE_TYPE");
  });

  it("falls back to 'normal' priority when the header is missing or unknown", () => {
    const r1 = parseWatcherIngestHeaders(
      makeReq({ ...VALID, "x-watch-priority": undefined }),
    );
    expect(r1.ok && r1.value.priority).toBe("normal");
    const r2 = parseWatcherIngestHeaders(
      makeReq({ ...VALID, "x-watch-priority": "bogus" }),
    );
    expect(r2.ok && r2.value.priority).toBe("normal");
  });

  it("returns null for optional headers that are absent", () => {
    const result = parseWatcherIngestHeaders(
      makeReq({
        ...VALID,
        "x-watch-department": undefined,
        "x-watch-project": undefined,
        "x-watch-host": undefined,
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.department).toBeNull();
    expect(result.value.project).toBeNull();
    expect(result.value.host).toBeNull();
  });

  it("survives a request whose .get throws", () => {
    const req = {
      get: () => {
        throw new Error("boom");
      },
    } as unknown as Request;
    const result = parseWatcherIngestHeaders(req);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(400);
    expect(result.code).toBe("MISSING_REQUIRED_HEADER");
  });
});

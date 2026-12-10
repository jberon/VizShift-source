/**
 * Tests for `checkServiceBearer` + `parseContentLength` (Task #116).
 *
 * Both helpers route their underlying header reads through
 * `safeReqHeader`, so a partial / bare request object that lacks
 * `.get` no longer throws a TypeError — `checkServiceBearer` returns
 * `false` (callers map to 401) and `parseContentLength` returns
 * `{ ok: true, value: 0 }` (callers continue to stream the body and
 * count bytes).
 */
import { describe, it, expect } from "vitest";
import type { Request } from "express";
import {
  checkServiceBearer,
  parseContentLength,
  extractBearerToken,
  SERVICE_TOKEN_MIN_LEN,
} from "./serviceTokenAuth";

function makeReq(headers: Record<string, string | undefined>): Request {
  return {
    get: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
}

const TOKEN = "a".repeat(SERVICE_TOKEN_MIN_LEN);

describe("checkServiceBearer", () => {
  it("returns true on a matching bearer token", () => {
    const req = makeReq({ authorization: `Bearer ${TOKEN}` });
    expect(checkServiceBearer(req, TOKEN)).toBe(true);
  });

  it("returns false when the expected token is unset", () => {
    const req = makeReq({ authorization: `Bearer ${TOKEN}` });
    expect(checkServiceBearer(req, undefined)).toBe(false);
    expect(checkServiceBearer(req, "")).toBe(false);
  });

  it("returns false when the expected token is shorter than the floor", () => {
    const short = "a".repeat(SERVICE_TOKEN_MIN_LEN - 1);
    const req = makeReq({ authorization: `Bearer ${short}` });
    expect(checkServiceBearer(req, short)).toBe(false);
  });

  it("returns false when the bearer header is missing", () => {
    expect(checkServiceBearer(makeReq({}), TOKEN)).toBe(false);
  });

  it("returns false when the header is not Bearer-shaped", () => {
    const req = makeReq({ authorization: `Basic ${TOKEN}` });
    expect(checkServiceBearer(req, TOKEN)).toBe(false);
  });

  it("returns false on a length mismatch (no length leak)", () => {
    const req = makeReq({ authorization: `Bearer ${TOKEN}xx` });
    expect(checkServiceBearer(req, TOKEN)).toBe(false);
  });

  it("returns false on a same-length but different token", () => {
    const wrong = "b".repeat(SERVICE_TOKEN_MIN_LEN);
    const req = makeReq({ authorization: `Bearer ${wrong}` });
    expect(checkServiceBearer(req, TOKEN)).toBe(false);
  });

  it("returns false (not throws) for a bare { body } request without .get", () => {
    const bare = { body: Buffer.from("payload") } as unknown as Request;
    expect(checkServiceBearer(bare, TOKEN)).toBe(false);
  });

  it("returns false (not throws) when req.get itself throws", () => {
    const req = {
      get: () => {
        throw new Error("boom");
      },
    } as unknown as Request;
    expect(checkServiceBearer(req, TOKEN)).toBe(false);
  });
});

describe("extractBearerToken", () => {
  it("strips surrounding whitespace inside the token capture group", () => {
    const req = makeReq({ authorization: `Bearer    ${TOKEN}   ` });
    expect(extractBearerToken(req)).toBe(TOKEN);
  });

  it("returns null on an empty Bearer payload", () => {
    const req = makeReq({ authorization: "Bearer    " });
    expect(extractBearerToken(req)).toBeNull();
  });
});

describe("parseContentLength", () => {
  it("returns 0 when the header is missing", () => {
    const r = parseContentLength(makeReq({}));
    expect(r).toEqual({ ok: true, value: 0 });
  });

  it("returns the parsed integer for a valid header", () => {
    const r = parseContentLength(makeReq({ "content-length": "12345" }));
    expect(r).toEqual({ ok: true, value: 12345 });
  });

  it("returns INVALID_CONTENT_LENGTH for a non-numeric header", () => {
    const r = parseContentLength(makeReq({ "content-length": "not-a-number" }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("INVALID_CONTENT_LENGTH");
  });

  it("returns INVALID_CONTENT_LENGTH for a fractional header", () => {
    const r = parseContentLength(makeReq({ "content-length": "12.5" }));
    expect(r.ok).toBe(false);
  });

  it("returns INVALID_CONTENT_LENGTH for a negative header", () => {
    const r = parseContentLength(makeReq({ "content-length": "-1" }));
    expect(r.ok).toBe(false);
  });

  it("returns 0 (not throws) for a bare { body } request without .get", () => {
    const bare = { body: Buffer.from("payload") } as unknown as Request;
    const r = parseContentLength(bare);
    expect(r).toEqual({ ok: true, value: 0 });
  });

  it("returns 0 (not throws) when req.get itself throws", () => {
    const req = {
      get: () => {
        throw new Error("boom");
      },
    } as unknown as Request;
    expect(parseContentLength(req)).toEqual({ ok: true, value: 0 });
  });
});

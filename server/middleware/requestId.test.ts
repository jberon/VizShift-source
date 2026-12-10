import { describe, it, expect, vi } from "vitest";
import { requestId } from "./requestId";

function mk(headerVal?: string) {
  const headers: Record<string, string> = {};
  if (headerVal !== undefined) headers["x-request-id"] = headerVal;
  const req: any = { header: (n: string) => headers[n.toLowerCase()] };
  const setHeader = vi.fn();
  const res: any = { setHeader };
  const next = vi.fn();
  return { req, res, next, setHeader };
}

describe("requestId middleware", () => {
  it("honors a sane inbound X-Request-Id", () => {
    const { req, res, next, setHeader } = mk("trace-abc-123");
    requestId(req, res, next);
    expect(req.id).toBe("trace-abc-123");
    expect(req.requestId).toBe("trace-abc-123");
    expect(setHeader).toHaveBeenCalledWith("X-Request-Id", "trace-abc-123");
    expect(next).toHaveBeenCalled();
  });

  it("rejects a malicious inbound id with newlines (log forging)", () => {
    const { req, setHeader } = mk("trace\r\nFAKE: line");
    requestId(req, { setHeader } as any, vi.fn());
    expect(req.id).not.toContain("\r");
    expect(req.id).not.toContain("\n");
    expect(req.id?.length).toBeGreaterThanOrEqual(32); // generated UUID
  });

  it("rejects a too-long inbound id (storage bloat)", () => {
    const big = "a".repeat(500);
    const { req } = mk(big);
    requestId(req, { setHeader: vi.fn() } as any, vi.fn());
    expect(req.id).not.toBe(big);
  });

  it("generates a UUIDv4 when no header is provided", () => {
    const { req } = mk();
    requestId(req, { setHeader: vi.fn() } as any, vi.fn());
    expect(req.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});

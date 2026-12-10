import { describe, it, expect } from "vitest";
import type { Request } from "express";
import { safeReqIp, safeReqHeader, safeReqUserAgent } from "./reqContext";

describe("reqContext helpers", () => {
  describe("safeReqIp", () => {
    it("returns the ip from a normal Express request", () => {
      expect(safeReqIp({ ip: "10.0.0.1" } as unknown as Request)).toBe("10.0.0.1");
    });

    it("returns null for an empty string ip", () => {
      expect(safeReqIp({ ip: "" } as unknown as Request)).toBeNull();
    });

    it("returns null for undefined ip", () => {
      expect(safeReqIp({} as unknown as Request)).toBeNull();
    });

    it("returns null for non-string ip", () => {
      expect(safeReqIp({ ip: 123 as unknown as string } as unknown as Request)).toBeNull();
    });

    it("returns null when reading ip throws", () => {
      const req = {} as unknown as Request;
      Object.defineProperty(req, "ip", {
        get() {
          throw new Error("boom");
        },
      });
      expect(safeReqIp(req)).toBeNull();
    });

    it("survives a bare { body } request", () => {
      const req = { body: { foo: "bar" } } as unknown as Request;
      expect(() => safeReqIp(req)).not.toThrow();
      expect(safeReqIp(req)).toBeNull();
    });
  });

  describe("safeReqHeader", () => {
    it("returns the header value from a normal Express request", () => {
      const req = { get: (n: string) => (n === "user-agent" ? "Mozilla" : null) } as unknown as Request;
      expect(safeReqHeader(req, "user-agent")).toBe("Mozilla");
    });

    it("returns null when get is missing", () => {
      expect(safeReqHeader({} as unknown as Request, "user-agent")).toBeNull();
    });

    it("returns null when get is not a function", () => {
      const req = { get: "not-a-function" } as unknown as Request;
      expect(safeReqHeader(req, "user-agent")).toBeNull();
    });

    it("returns null when get returns undefined", () => {
      const req = { get: () => undefined } as unknown as Request;
      expect(safeReqHeader(req, "user-agent")).toBeNull();
    });

    it("returns null when get returns empty string", () => {
      const req = { get: () => "" } as unknown as Request;
      expect(safeReqHeader(req, "user-agent")).toBeNull();
    });

    it("returns null when get throws", () => {
      const req = {
        get: () => {
          throw new Error("boom");
        },
      } as unknown as Request;
      expect(safeReqHeader(req, "user-agent")).toBeNull();
    });

    it("survives a bare { body } request", () => {
      const req = { body: { foo: "bar" } } as unknown as Request;
      expect(() => safeReqHeader(req, "user-agent")).not.toThrow();
      expect(safeReqHeader(req, "user-agent")).toBeNull();
    });
  });

  describe("safeReqUserAgent", () => {
    it("delegates to safeReqHeader for user-agent", () => {
      const req = { get: (n: string) => (n === "user-agent" ? "UA/1.0" : null) } as unknown as Request;
      expect(safeReqUserAgent(req)).toBe("UA/1.0");
    });

    it("survives a bare { body } request", () => {
      expect(safeReqUserAgent({ body: {} } as unknown as Request)).toBeNull();
    });
  });
});

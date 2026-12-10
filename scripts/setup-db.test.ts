// Pure-function tests for the DB bootstrap helper. No DB touch.

import { describe, expect, it } from "vitest";
import { escapeIdentifier, escapeStringLiteral, explainConnectError } from "./setup-db";

const cfg = {
  server: "db.example.com",
  port: 1433,
  user: "qs_login",
  password: "x",
  database: "vizshift",
  encrypt: true,
  trustServerCertificate: false,
};

describe("escapeIdentifier", () => {
  it("doubles closing brackets so CREATE DATABASE [..] cannot be broken out of", () => {
    expect(escapeIdentifier("vizshift")).toBe("vizshift");
    expect(escapeIdentifier("evil]; DROP DATABASE x; --")).toBe("evil]]; DROP DATABASE x; --");
    expect(escapeIdentifier("a]]b")).toBe("a]]]]b");
  });
});

describe("escapeStringLiteral", () => {
  it("doubles single quotes for N'...' literals", () => {
    expect(escapeStringLiteral("vizshift")).toBe("vizshift");
    expect(escapeStringLiteral("o'brien")).toBe("o''brien");
    expect(escapeStringLiteral("x'; DROP DATABASE y; --")).toBe("x''; DROP DATABASE y; --");
  });
});

describe("explainConnectError", () => {
  it("maps login failures to credential guidance", () => {
    const err = Object.assign(new Error("Login failed for user 'qs_login'."), { code: "ELOGIN" });
    const out = explainConnectError(err, cfg);
    expect(out).toContain("rejected the login");
    expect(out).toContain("qs_login");
  });
  it("maps TLS failures to TrustServerCertificate guidance", () => {
    const out = explainConnectError(new Error("self signed certificate"), cfg);
    expect(out).toContain("TrustServerCertificate=true");
  });
  it("maps socket errors to reachability guidance with host:port", () => {
    const err = Object.assign(new Error("connect ECONNREFUSED"), { code: "ESOCKET" });
    const out = explainConnectError(err, cfg);
    expect(out).toContain("db.example.com:1433");
    expect(out).toContain("firewall");
  });
  it("falls back to the raw message for unknown errors", () => {
    expect(explainConnectError(new Error("weird"), cfg)).toBe("Connection failed: weird");
  });
});

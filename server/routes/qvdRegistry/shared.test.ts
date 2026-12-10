import { describe, expect, it } from "vitest";
import type { Request } from "express";
import { currentActor, redactSecretsFromText } from "./shared";

describe("qvd registry shared boundaries", () => {
  it("reads typed actor attribution from the authenticated Express user", () => {
    const req = {
      user: { id: "u-17", username: "registry-admin", role: "admin" },
    } as Request;

    expect(currentActor(req)).toEqual({
      id: "u-17",
      username: "registry-admin",
      role: "admin",
    });
  });

  it("keeps defensive null attribution for direct unauthenticated calls", () => {
    expect(currentActor({} as Request)).toEqual({
      id: null,
      username: null,
      role: null,
    });
  });

  it("redacts literal, encoded, URI, connection-string, and PEM secrets", () => {
    const secret = "p@ss/word";
    const text = [
      secret,
      encodeURIComponent(secret),
      `password=${secret};`,
      `sql://user:${secret}@host/db`,
      "-----BEGIN PRIVATE KEY-----\nprivate bytes\n-----END PRIVATE KEY-----",
    ].join(" ");

    const redacted = redactSecretsFromText(text, secret);
    expect(redacted).not.toContain(secret);
    expect(redacted).not.toContain(encodeURIComponent(secret));
    expect(redacted).not.toContain("private bytes");
    expect(redacted).toContain("***");
  });
});
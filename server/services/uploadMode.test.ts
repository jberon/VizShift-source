import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  resolveUploadMode,
  resolveUploadModeOrDefault,
  UPLOAD_MODES,
} from "./uploadMode";

/**
 * Task #130 — UPLOAD_MODE resolver tests. The resolver itself is the
 * single source of truth shared by the storage-adapter factory and
 * the production boot guard, so its behavior on every flavor of bad
 * input matters.
 */
describe("uploadMode (Task #130)", () => {
  const orig = process.env.UPLOAD_MODE;
  beforeEach(() => {
    delete process.env.UPLOAD_MODE;
  });
  afterEach(() => {
    if (orig === undefined) delete process.env.UPLOAD_MODE;
    else process.env.UPLOAD_MODE = orig;
  });

  it("UPLOAD_MODES contains exactly the two supported modes", () => {
    expect([...UPLOAD_MODES].sort()).toEqual(
      ["presigned_put_with_sse_kms", "server_mediated"].sort(),
    );
  });

  it("resolveUploadMode returns null when env is unset", () => {
    expect(resolveUploadMode()).toBeNull();
  });

  it("resolveUploadMode returns null for the empty string", () => {
    process.env.UPLOAD_MODE = "";
    expect(resolveUploadMode()).toBeNull();
  });

  it("resolveUploadMode returns null for whitespace-only", () => {
    process.env.UPLOAD_MODE = "   ";
    expect(resolveUploadMode()).toBeNull();
  });

  it("resolveUploadMode is case-insensitive", () => {
    process.env.UPLOAD_MODE = "Server_Mediated";
    expect(resolveUploadMode()).toBe("server_mediated");
    process.env.UPLOAD_MODE = "PRESIGNED_PUT_WITH_SSE_KMS";
    expect(resolveUploadMode()).toBe("presigned_put_with_sse_kms");
  });

  it("resolveUploadMode trims surrounding whitespace", () => {
    process.env.UPLOAD_MODE = "  server_mediated\n";
    expect(resolveUploadMode()).toBe("server_mediated");
  });

  it("resolveUploadMode returns null for unknown values", () => {
    process.env.UPLOAD_MODE = "presigned";
    expect(resolveUploadMode()).toBeNull();
    process.env.UPLOAD_MODE = "direct";
    expect(resolveUploadMode()).toBeNull();
  });

  it("resolveUploadModeOrDefault falls back to server_mediated", () => {
    expect(resolveUploadModeOrDefault()).toBe("server_mediated");
    process.env.UPLOAD_MODE = "garbage";
    expect(resolveUploadModeOrDefault()).toBe("server_mediated");
  });

  it("resolveUploadModeOrDefault returns the explicit value when valid", () => {
    process.env.UPLOAD_MODE = "presigned_put_with_sse_kms";
    expect(resolveUploadModeOrDefault()).toBe("presigned_put_with_sse_kms");
  });
});

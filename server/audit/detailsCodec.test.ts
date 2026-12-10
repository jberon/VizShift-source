import { describe, expect, it } from "vitest";
import {
  CORRUPT_AUDIT_DETAILS_MARKER,
  MAX_AUDIT_DETAILS_CHARS,
  decodePersistedAuditDetails,
} from "./detailsCodec";

const context = { rowId: "row-1", provider: "sqlite" as const };

describe("persisted audit details codec", () => {
  it("distinguishes SQL NULL from every valid JSON kind, including JSON null", () => {
    expect(decodePersistedAuditDetails(null, context).state).toBe("absent");
    for (const raw of ['{"a":1}', "[1]", '"text"', "42", "true", "null"]) {
      expect(decodePersistedAuditDetails(raw, context).state).toBe("valid");
    }
    expect(decodePersistedAuditDetails("null", context)).toEqual({ state: "valid", value: null });
  });

  it.each([
    ["malformed", "{unsafe-secret", "malformed_json"],
    ["oversized", `"${"x".repeat(MAX_AUDIT_DETAILS_CHARS)}"`, "oversized"],
    ["unsupported provider shape", Buffer.from("{}"), "unsupported_provider_shape"],
  ])("redacts %s without reflecting unsafe input", (_name, raw, reason) => {
    const result = decodePersistedAuditDetails(raw, {
      rowId: "bad\r\n<script>unsafe-secret",
      provider: "mssql",
    });
    expect(result.state).toBe("corrupt");
    if (result.state !== "corrupt") throw new Error("expected corrupt");
    expect(result.value).toBe(CORRUPT_AUDIT_DETAILS_MARKER);
    expect(result.diagnostic.reason).toBe(reason);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("<script>");
    expect(serialized).not.toContain("\r");
    expect(serialized).not.toContain("\n");
    expect(serialized).not.toContain("unsafe-secret");
  });

  it("rejects excessive depth and node count", () => {
    let deep: unknown = 0;
    for (let i = 0; i < 66; i++) deep = [deep];
    const depth = decodePersistedAuditDetails(JSON.stringify(deep), context);
    expect(depth.state === "corrupt" && depth.diagnostic.reason).toBe("max_depth");

    const nodes = decodePersistedAuditDetails(
      JSON.stringify(Array.from({ length: 10_001 }, () => null)),
      context,
    );
    expect(nodes.state === "corrupt" && nodes.diagnostic.reason).toBe("node_budget");
  });
});
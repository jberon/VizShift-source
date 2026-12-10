import { describe, expect, it } from "vitest";
import {
  toQvdRegistryEntry,
  type QvdRegistryProviderRow,
} from "./qvdRegistry";

const selected = (date: Date): QvdRegistryProviderRow => ({
  id: "registry-1",
  filename_pattern: "Sales*.qvd",
  upstream_kind: "sql_server",
  upstream_config: JSON.stringify({ server: "sql.internal", table: "Sales" }),
  source_dir_path: "/landing/finance",
  content_sha256: "abc123",
  notes: null,
  created_by: "admin",
  created_at: date,
  updated_at: date,
  last_status: "ok",
  last_message: null,
  last_checked_at: date,
  last_duration_ms: 12,
  last_verification: "signed_in",
});

describe("QVD registry provider row mapping", () => {
  // Provider parity is established by real storage round-trips in
  // qvdRegistry.retargetAudit.integration.test.ts (SQLite) and the gated
  // qvdRegistryVerification.mssql.integration.test.ts suite (SQL Server).
  // These unit cases intentionally test only the shared typed row boundary.
  it("maps the typed provider-neutral selected-row boundary", () => {
    const date = new Date("2026-01-02T03:04:05.000Z");
    expect(toQvdRegistryEntry(selected(date))).toEqual({
        id: "registry-1",
        filenamePattern: "Sales*.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { server: "sql.internal", table: "Sales" },
        sourceDirPath: "/landing/finance",
        contentSha256: "abc123",
        notes: null,
        createdBy: "admin",
        createdAt: date,
        updatedAt: date,
        lastStatus: "ok",
        lastMessage: null,
        lastCheckedAt: date,
        lastDurationMs: 12,
        lastVerification: "signed_in",
    });
  });

  it("normalizes nullable provider columns without inventing values", () => {
    const date = new Date("2026-01-02T03:04:05.000Z");
    const row: QvdRegistryProviderRow = {
      ...selected(date),
      upstream_config: "",
      source_dir_path: null,
      content_sha256: null,
      created_by: null,
      last_status: null,
      last_checked_at: null,
      last_duration_ms: null,
      last_verification: null,
    };
    expect(toQvdRegistryEntry(row)).toMatchObject({
      upstreamConfig: {},
      sourceDirPath: null,
      contentSha256: null,
      createdBy: null,
      lastStatus: null,
      lastCheckedAt: null,
      lastDurationMs: null,
      lastVerification: null,
    });
  });
});
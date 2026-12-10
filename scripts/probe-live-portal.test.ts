// Hermetic unit tests for the pure zip-entry leak matcher in
// scripts/probe-live-portal.ts. The live HTTP checks are covered by
// running the script itself against a running portal instance.
//
// These tests exist to keep the probe's forbidden-entry rules aligned
// with the source-download EXCLUDE lists in server/routes/download.ts:
// a zip entry the server would never emit (instance data) MUST be
// flagged by the probe, at any depth, so a server-side regression that
// re-includes runtime state cannot pass the post-publish probe.

import { describe, it, expect } from "vitest";
import {
  entryViolations,
  FORBIDDEN_SEGMENTS,
  FORBIDDEN_TOP_LEVEL_DIRS,
  FORBIDDEN_BASENAME_PATTERNS,
} from "./probe-live-portal";
import {
  RUNTIME_STATE_DIRS,
  RUNTIME_STATE_TOP_LEVEL_DIRS,
  RUNTIME_STATE_FILE_PATTERNS,
} from "../shared/sourceZipExclusions";

describe("probe forbidden lists cannot drift from the server EXCLUDE lists", () => {
  // Both the probe and server/routes/download.ts build from
  // shared/sourceZipExclusions.ts. These assertions fail if the probe
  // ever re-inlines its own copy and misses a shared entry.
  it("covers every shared runtime-state directory segment", () => {
    for (const dir of RUNTIME_STATE_DIRS) {
      expect(FORBIDDEN_SEGMENTS.has(dir), `probe misses segment ${dir}`).toBe(true);
      expect(entryViolations(`${dir}/anything.txt`)).toBeTruthy();
      expect(entryViolations(`deep/nested/${dir}/anything.txt`)).toBeTruthy();
    }
  });

  it("covers every shared top-level runtime directory", () => {
    for (const dir of RUNTIME_STATE_TOP_LEVEL_DIRS) {
      expect(FORBIDDEN_TOP_LEVEL_DIRS.has(dir), `probe misses top-level ${dir}`).toBe(true);
      expect(entryViolations(`${dir}/anything.txt`)).toBeTruthy();
    }
  });

  it("covers every shared runtime file pattern", () => {
    for (const pat of RUNTIME_STATE_FILE_PATTERNS) {
      expect(
        FORBIDDEN_BASENAME_PATTERNS.some((p) => p.source === pat.source && p.flags === pat.flags),
        `probe misses pattern ${pat}`,
      ).toBe(true);
    }
  });
});

describe("entryViolations — instance-data leaks are flagged", () => {
  it("flags runtime-state directories at the zip root", () => {
    expect(entryViolations(".data/vizshift.db")).toBeTruthy();
    expect(entryViolations("data/storage/uploads/file.qvd")).toBeTruthy();
    expect(entryViolations(".agents/memory/MEMORY.md")).toBeTruthy();
    expect(entryViolations("test-results/run-1/trace.zip")).toBeTruthy();
    expect(entryViolations("playwright-report/index.html")).toBeTruthy();
  });

  it("flags top-level storage/ (tenant chargeback finance reports)", () => {
    expect(entryViolations("storage/2026-07/org-1.csv")).toBeTruthy();
    expect(entryViolations("storage/report.pdf")).toBeTruthy();
  });

  it("flags forbidden directory segments at ANY depth, like the server's EXCLUDE_DIRS", () => {
    expect(entryViolations("some/nested/.data/leak.db")).toBeTruthy();
    expect(entryViolations("packages/app/test-results/ctx.md")).toBeTruthy();
    expect(entryViolations("deep/.agents/notes.md")).toBeTruthy();
    expect(entryViolations("nested/playwright-report/index.html")).toBeTruthy();
    expect(entryViolations("sub/project/data/uploads/x.qvw")).toBeTruthy();
  });

  it("flags SQLite artifacts and .env files wherever they live", () => {
    expect(entryViolations("vizshift.db")).toBeTruthy();
    expect(entryViolations("backup/app.sqlite")).toBeTruthy();
    expect(entryViolations("x/app.sqlite3")).toBeTruthy();
    expect(entryViolations("x/app.db-wal")).toBeTruthy();
    expect(entryViolations("x/app.db-shm")).toBeTruthy();
    expect(entryViolations("x/app.sqlite-journal")).toBeTruthy();
    expect(entryViolations(".env")).toBeTruthy();
    expect(entryViolations("config/.env.production")).toBeTruthy();
  });

  it("flags backup-style SQLite and .env variants (wildcard semantics)", () => {
    expect(entryViolations("backup/live.sqlite.bak")).toBeTruthy();
    expect(entryViolations("old/app.db.old")).toBeTruthy();
    expect(entryViolations("x/dump.sqlite3.gz")).toBeTruthy();
    expect(entryViolations("x/APP.DB")).toBeTruthy(); // case-insensitive
    expect(entryViolations(".envbackup")).toBeTruthy();
    expect(entryViolations("config/.env.bak")).toBeTruthy();
  });

  it("flags DR exercise evidence but not the tracked template", () => {
    expect(entryViolations("evidence/dr-2026-08-01T120000Z.md")).toBeTruthy();
    expect(entryViolations("evidence/dr-template.md")).toBeNull();
  });

  it("normalizes backslashes and leading slashes before matching", () => {
    expect(entryViolations(".data\\vizshift.db")).toBeTruthy();
    expect(entryViolations("/storage/2026-07/org-1.csv")).toBeTruthy();
  });

  it("does NOT flag legitimate source entries", () => {
    expect(entryViolations("server/db.sqlite.ts")).toBeNull(); // product code, not a database
    expect(entryViolations("server/storage/adapter.ts")).toBeNull();
    expect(entryViolations("server/routes/download.ts")).toBeNull();
    expect(entryViolations("client/src/App.tsx")).toBeNull();
    expect(entryViolations("package.json")).toBeNull();
    expect(entryViolations("docs/env-notes.md")).toBeNull();
    expect(entryViolations("docs/database.md")).toBeNull();
  });
});

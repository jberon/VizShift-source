// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as path from "path";

const source = fs.readFileSync(path.resolve(__dirname, "FirstConversion.tsx"), "utf8");

describe("FirstConversion boundaries", () => {
  it("is limited to ready private desktops with an empty real jobs response", () => {
    expect(source).toContain("desktop?.ready === true");
    expect(source).toContain('fetch("/api/jobs"');
    expect(source).toContain("if (!privateReady || jobsQuery.isLoading || jobsQuery.isError || !Array.isArray(jobsQuery.data)) return null;");
    expect(source).toContain("if (hasJobs)");
  });

  it("uses the admin-gated seed contract and its returned jobs shape", () => {
    expect(source).toContain('apiRequest("POST", "/api/seed")');
    expect(source).toContain("type SeedResult = { alreadySeeded: boolean; jobs: SeedJob[] }");
    expect(source).toContain('const isAdmin = me?.role === "admin" || me?.authBypassed === true;');
    expect(source).toContain("disabled={!isAdmin || seed.isPending || awaitingSampleJob}");
    expect(source).toContain("samplePollAttempts < 5");
    expect(source).toContain("Sample started, but no conversion job was returned");
  });

  it("scopes and clears resumable jobs correctly without clearing transient failures", () => {
    expect(source).toContain('desktop?.workspaceId ?? "none", identity ?? "anonymous", persistedJobId ?? "none"');
    expect(source).toContain("response.status === 401 || response.status === 403 || response.status === 404");
    expect(source).toContain("clearLastSubmittedJob");
    expect(source).toContain('data-testid="button-retry-last-conversion"');
  });
});
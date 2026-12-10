import { describe, it, expect, vi } from "vitest";

// The module under test imports the storage singleton at load time (for
// buildQvdLookup); the pure helper below never touches it.
vi.mock("../storage", () => ({ storage: {} }));

import { qvdLookupCtxForJob } from "./qvdRegistryLookup";

const SHA = "0123456789abcdef".repeat(4);

function jobWith(name: string | null, sha?: unknown) {
  return {
    sourceFileName: name,
    conversionReport:
      sha === undefined ? {} : { qvdMetadata: { sourceSha256: sha } },
  };
}

describe("qvdLookupCtxForJob — persisted fingerprint evidence for regeneration paths", () => {
  it("bare .qvd upload with a persisted 64-hex fingerprint → hash context (lowercased)", () => {
    expect(qvdLookupCtxForJob(jobWith("Sales.QVD", SHA.toUpperCase()))).toEqual({
      contentSha256: SHA,
    });
    expect(qvdLookupCtxForJob(jobWith("Sales.qvd", ` ${SHA} `))).toEqual({
      contentSha256: SHA,
    });
  });

  it("QVW/QVF jobs never pass a hash — the persisted sha fingerprints the app container, not the QVD", () => {
    expect(qvdLookupCtxForJob(jobWith("app.qvw", SHA))).toBeUndefined();
    expect(qvdLookupCtxForJob(jobWith("app.qvf", SHA))).toBeUndefined();
  });

  it("malformed or missing fingerprints yield no context", () => {
    expect(qvdLookupCtxForJob(jobWith("Sales.qvd", "deadbeef"))).toBeUndefined();
    expect(qvdLookupCtxForJob(jobWith("Sales.qvd", "z".repeat(64)))).toBeUndefined();
    expect(qvdLookupCtxForJob(jobWith("Sales.qvd", 42))).toBeUndefined();
    expect(qvdLookupCtxForJob(jobWith("Sales.qvd"))).toBeUndefined();
    expect(qvdLookupCtxForJob(jobWith(null, SHA))).toBeUndefined();
    expect(qvdLookupCtxForJob(null)).toBeUndefined();
    expect(qvdLookupCtxForJob(undefined)).toBeUndefined();
  });

  it("a report without qvdMetadata (or a non-object report) yields no context", () => {
    expect(
      qvdLookupCtxForJob({ sourceFileName: "Sales.qvd", conversionReport: null }),
    ).toBeUndefined();
    expect(
      qvdLookupCtxForJob({ sourceFileName: "Sales.qvd", conversionReport: "x" }),
    ).toBeUndefined();
  });
});

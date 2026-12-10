import { describe, expect, it } from "vitest";
import { buildReleaseIdentity, validateReleaseIdentity } from "./release-identity";

const digest = `sha256:${"a".repeat(64)}`;
const commit = "b".repeat(40);

describe("release identity", () => {
  it("constructs the immutable digest reference deterministically", () => {
    expect(buildReleaseIdentity(
      "ghcr.io/acme/vizshift",
      digest,
      commit,
      "v1.2.3",
      "https://github.com/acme/vizshift/actions/runs/42",
    )).toEqual({
      imageRepository: "ghcr.io/acme/vizshift",
      imageDigestReference: `ghcr.io/acme/vizshift@${digest}`,
      digest,
      commit,
      sourceTag: "v1.2.3",
      buildProvenanceUrl: "https://github.com/acme/vizshift/actions/runs/42",
    });
  });

  it.each([
    ["short digest", { digest: "sha256:abc" }],
    ["uppercase digest", { digest: `sha256:${"A".repeat(64)}` }],
    ["short commit", { commit: "b".repeat(12) }],
    ["mutable repository tag", { imageRepository: "ghcr.io/acme/vizshift:latest" }],
    ["mismatched reference", { imageDigestReference: `ghcr.io/acme/other@${digest}` }],
    ["insecure provenance", { buildProvenanceUrl: "http://github.com/acme/run/42" }],
  ])("rejects %s", (_name, patch) => {
    const valid = buildReleaseIdentity(
      "ghcr.io/acme/vizshift", digest, commit, "v1.2.3",
      "https://github.com/acme/vizshift/actions/runs/42",
    );
    expect(() => validateReleaseIdentity({ ...valid, ...patch })).toThrow();
  });
});
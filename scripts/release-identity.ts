#!/usr/bin/env tsx
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export interface ReleaseIdentity {
  imageRepository: string;
  imageDigestReference: string;
  digest: string;
  commit: string;
  sourceTag: string;
  buildProvenanceUrl: string;
}

const DIGEST = /^sha256:[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const REPOSITORY = /^(?:[a-z0-9]+(?:[._-][a-z0-9]+)*(?::[0-9]+)?\/)?[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)+$/;

export function validateReleaseIdentity(value: unknown): ReleaseIdentity {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("release identity must be a JSON object");
  }
  const input = value as Record<string, unknown>;
  const required = [
    "imageRepository",
    "imageDigestReference",
    "digest",
    "commit",
    "sourceTag",
    "buildProvenanceUrl",
  ] as const;
  for (const key of required) {
    if (typeof input[key] !== "string" || input[key].length === 0) {
      throw new Error(`${key} must be a non-empty string`);
    }
  }

  const identity = Object.fromEntries(required.map((key) => [key, input[key]])) as unknown as ReleaseIdentity;
  if (!REPOSITORY.test(identity.imageRepository) ||
      identity.imageRepository !== identity.imageRepository.toLowerCase() ||
      identity.imageRepository.includes("@")) {
    throw new Error("imageRepository must be a canonical lowercase repository without a tag or digest");
  }
  if (!DIGEST.test(identity.digest)) {
    throw new Error("digest must match sha256 followed by 64 lowercase hex characters");
  }
  if (identity.imageDigestReference !== `${identity.imageRepository}@${identity.digest}`) {
    throw new Error("imageDigestReference must exactly equal imageRepository@digest");
  }
  if (!COMMIT.test(identity.commit)) {
    throw new Error("commit must be the full 40-character lowercase GitHub SHA");
  }
  if (!/^v[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/.test(identity.sourceTag)) {
    throw new Error("sourceTag must be a v-prefixed semantic-version tag");
  }
  let provenance: URL;
  try {
    provenance = new URL(identity.buildProvenanceUrl);
  } catch {
    throw new Error("buildProvenanceUrl must be an absolute HTTPS URL");
  }
  if (provenance.protocol !== "https:") {
    throw new Error("buildProvenanceUrl must be an absolute HTTPS URL");
  }
  return identity;
}

export function buildReleaseIdentity(
  imageRepository: string,
  digest: string,
  commit: string,
  sourceTag: string,
  buildProvenanceUrl: string,
): ReleaseIdentity {
  return validateReleaseIdentity({
    imageRepository,
    imageDigestReference: `${imageRepository}@${digest}`,
    digest,
    commit,
    sourceTag,
    buildProvenanceUrl,
  });
}

function main(argv: string[]): void {
  const [command, ...args] = argv;
  if (command === "create" && args.length === 6) {
    const [output, repository, digest, commit, tag, provenance] = args;
    const identity = buildReleaseIdentity(repository, digest, commit, tag, provenance);
    writeFileSync(output, `${JSON.stringify(identity, null, 2)}\n`, { encoding: "utf8", mode: 0o644 });
    return;
  }
  if (command === "validate" && args.length === 1) {
    validateReleaseIdentity(JSON.parse(readFileSync(args[0], "utf8")));
    return;
  }
  console.error("usage: release-identity.ts create <output> <repository> <digest> <commit> <source-tag> <provenance-url>");
  console.error("   or: release-identity.ts validate <file>");
  process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`release identity: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
#!/usr/bin/env tsx
/**
 * scripts/release-notes.ts — extract changelog entries since the previous
 * tag and emit them as Markdown for use as a GitHub Release body.
 *
 * Invoked by .github/workflows/release.yml on tag push:
 *
 *     ./node_modules/.bin/tsx scripts/release-notes.ts v1.4.2 release-identity.json
 *
 * Strategy:
 *   1. Find the previous tag (git describe --tags --abbrev=0 <tag>^).
 *   2. Read docs/changelog.md.
 *   3. Take every `## ` block whose date / heading is newer than the
 *      previous tag's commit date. (We compare on changelog *order* — the
 *      file is reverse-chronological by convention — capped at the entries
 *      committed strictly after the previous-tag commit.)
 *   4. Append the git shortlog of commits between the two tags as an
 *      "Other changes" footer.
 *
 * Changelog/git failures fall back to the shortlog. Invalid or mismatched
 * release identity is deliberately fatal: notes must never advertise the
 * wrong production bytes.
 */
import { execSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { validateReleaseIdentity } from "./release-identity";

const CHANGELOG = "docs/changelog.md";

function sh(cmd: string): string {
  return execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function safe<T>(fn: () => T, fallback: T): T {
  try { return fn(); } catch { return fallback; }
}

const newTag = process.argv[2];
const identityPath = process.argv[3];
if (!newTag || !identityPath) {
  console.error("usage: release-notes.ts <new-tag> <release-identity.json>");
  process.exit(2);
}
const identity = validateReleaseIdentity(JSON.parse(readFileSync(identityPath, "utf8")));
if (identity.sourceTag !== newTag) {
  throw new Error("release identity sourceTag does not match release-notes tag");
}

const prevTag = safe(() => sh(`git describe --tags --abbrev=0 ${newTag}^`), "");
const prevDate = prevTag
  ? safe(() => sh(`git log -1 --format=%cI ${prevTag}`), "")
  : "";

const range = prevTag ? `${prevTag}..${newTag}` : newTag;
const shortlog = safe(
  () => sh(`git shortlog -n --no-merges ${range}`),
  "(could not generate shortlog)",
);

let changelogSection = "";
if (existsSync(CHANGELOG)) {
  const md = readFileSync(CHANGELOG, "utf8");
  // Split on "## " H2 headings, keep the heading on each chunk.
  const blocks = md.split(/^## /m).slice(1).map((b) => "## " + b.trimEnd());

  if (!prevTag || !prevDate) {
    // No previous tag — include the most recent 10 entries as a starter.
    changelogSection = blocks.slice(0, 10).join("\n\n");
  } else {
    // Heuristic: the changelog is reverse-chronological and entries are
    // dated `## YYYY-MM-DD —`. Include every entry whose date is >= the
    // previous tag's commit date. Entries with non-date headings (e.g.
    // `## Sprint #15 turn 11 — Documentation set rewrite`) are kept until
    // we hit the first dated entry that is older than the cutoff.
    const cutoff = new Date(prevDate);
    const kept: string[] = [];
    for (const block of blocks) {
      const headerLine = block.split("\n", 1)[0];
      const dateMatch = headerLine.match(/^##\s+(\d{4}-\d{2}-\d{2})/);
      if (dateMatch) {
        const entryDate = new Date(dateMatch[1] + "T00:00:00Z");
        if (entryDate < cutoff) break;
      }
      kept.push(block);
    }
    changelogSection = kept.join("\n\n");
  }
}

const lines: string[] = [];
lines.push(`# VizShift ${newTag}`);
lines.push("");
if (prevTag) {
  lines.push(`Changes since [${prevTag}](../../releases/tag/${prevTag}).`);
} else {
  lines.push("Initial release.");
}
lines.push("");

if (changelogSection.trim()) {
  lines.push("## Highlights");
  lines.push("");
  lines.push(changelogSection.trim());
  lines.push("");
}

lines.push("## Container image");
lines.push("");
lines.push("The production deployment identity is the immutable digest reference:");
lines.push("");
lines.push(`\`${identity.imageDigestReference}\``);
lines.push("");
lines.push(`Source commit (full SHA): \`${identity.commit}\``);
lines.push("");
lines.push(`Source tag (discovery only): \`${identity.sourceTag}\`. A full-SHA tag is also published for discovery; tags are not deploy or rollback identities.`);
lines.push("");
lines.push("Verify the signature and pull the SBOM attestation per");
lines.push("[`docs/ci-cd.md` → Container image consumption](../blob/main/docs/ci-cd.md#container-image-consumption-security-teams).");
lines.push("");

lines.push("## Commit shortlog");
lines.push("");
lines.push("```");
lines.push(shortlog || "(empty)");
lines.push("```");

console.log(lines.join("\n"));

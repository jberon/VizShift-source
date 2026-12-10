#!/usr/bin/env tsx
/**
 * Task #82 — Golden snapshot regeneration with reviewer attestation.
 *
 * Usage:
 *   npx tsx scripts/update-golden.ts --attest "<reviewer>" --reason "<why>" [--app <id>] [--bootstrap]
 *
 * What it does:
 *   - For each corpus app (or just `--app <id>` if specified), runs
 *     the production `generatePBIXFile` pipeline, builds a normalized
 *     structural snapshot via `tests/util/pbixStructuralDiff.ts`, and
 *     writes it to `tests/fixtures/qlik-corpus/<id>/golden/
 *     structural-snapshot.json`.
 *   - Records the regeneration in `golden/UPDATED.md` (append-only)
 *     with the supplied reviewer + reason + ISO-8601 timestamp.
 *   - Prints the per-app diff between the previous and the
 *     regenerated golden so the reviewer can sanity-check before
 *     committing.
 *
 * Commit policy (enforced by CI):
 *   - PR title MUST contain `[golden-update]` (CI enforces).
 *   - PR description MUST link to a fidelity-review approval.
 *   - The `golden/UPDATED.md` audit trail is non-negotiable —
 *     reviewers verify it during PR review.
 *
 * `--bootstrap` allows the very first run (no prior golden present)
 * without complaining about the missing file. Subsequent runs require
 * `--attest` + `--reason` and surface the diff.
 */
import { writeFileSync, existsSync, readFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { loadCorpus, buildMockJob } from "../tests/util/qlikCorpus";
import {
  buildStructuralSnapshot,
  diffSnapshots,
  stableStringify,
} from "../tests/util/pbixStructuralDiff";

interface Args {
  attest?: string;
  reason?: string;
  app?: string;
  bootstrap: boolean;
}

function parseArgs(argv: string[]): Args {
  const out: Args = { bootstrap: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--attest") out.attest = argv[++i];
    else if (a === "--reason") out.reason = argv[++i];
    else if (a === "--app") out.app = argv[++i];
    else if (a === "--bootstrap") out.bootstrap = true;
    else if (a === "--help" || a === "-h") {
      console.log(
        "Usage: update-golden.ts --attest <reviewer> --reason <why> [--app <id>] [--bootstrap]",
      );
      process.exit(0);
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.attest || !args.reason) {
    console.error(
      "ERROR: --attest <reviewer> AND --reason <why> are required. See docs/conversion-corpus.md.",
    );
    process.exit(2);
  }

  // Prevent the server bootstrap IIFE in server/index.ts from binding
  // port 5000 (which collides with the dev workflow). The IIFE checks
  // `process.env.VITEST` to skip listen().
  process.env.NODE_ENV = process.env.NODE_ENV ?? "test";
  process.env.VITEST = process.env.VITEST ?? "1";

  const { generatePBIXFile } = await import("../server/conversion");

  const apps = loadCorpus().filter((a) => !args.app || a.manifest.id === args.app);
  if (apps.length === 0) {
    console.error(`ERROR: no corpus apps matched (--app=${args.app ?? "<all>"})`);
    process.exit(2);
  }

  const timestamp = new Date().toISOString();
  let totalDiffs = 0;

  for (const app of apps) {
    process.stdout.write(`[${app.manifest.id}] regenerating… `);
    const job = buildMockJob(app);
    const opts = app.input.options ? { ...app.input.options } : undefined;
    const buf = await generatePBIXFile(job as never, undefined, undefined, opts as never);
    const snapshot = await buildStructuralSnapshot(buf);
    const goldenFile = path.join(app.goldenDir, "structural-snapshot.json");

    let previous = null;
    if (existsSync(goldenFile)) {
      previous = JSON.parse(readFileSync(goldenFile, "utf8"));
    } else if (!args.bootstrap) {
      console.error(
        `\nERROR: no prior golden at ${goldenFile} and --bootstrap not supplied. Refusing to write.`,
      );
      process.exit(2);
    }

    writeFileSync(goldenFile, stableStringify(snapshot) + "\n");

    const auditFile = path.join(app.goldenDir, "UPDATED.md");
    if (!existsSync(auditFile)) {
      writeFileSync(
        auditFile,
        `# Golden update audit trail — ${app.manifest.id}\n\n` +
          `Append-only. Each entry: timestamp, reviewer, reason. CI reviewers ` +
          `verify this file during golden-update PRs.\n\n`,
      );
    }
    appendFileSync(
      auditFile,
      `- **${timestamp}** — reviewer: \`${args.attest}\` — reason: ${args.reason}\n`,
    );

    if (previous) {
      const diff = diffSnapshots(previous, snapshot);
      if (diff.ok) {
        process.stdout.write("no drift.\n");
      } else {
        totalDiffs += diff.diffs.length;
        process.stdout.write(`${diff.diffs.length} drift(s):\n`);
        for (const d of diff.diffs) {
          process.stdout.write(`    [${d.code}] ${d.path}: ${d.message}\n`);
        }
      }
    } else {
      process.stdout.write("bootstrap (no prior golden).\n");
    }
  }

  console.log(
    `\nDone. Reviewer: ${args.attest}. Reason: ${args.reason}. Total drifts captured: ${totalDiffs}.`,
  );
  console.log(
    `Open the PR with [golden-update] in the title and link the fidelity-review approval in the description.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

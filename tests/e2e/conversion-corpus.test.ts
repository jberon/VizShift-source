/**
 * Task #82 — Golden-corpus end-to-end fidelity test (closes
 * assessment gap CF2).
 *
 * For every app in `tests/fixtures/qlik-corpus/manifest.json`:
 *   1. Build a `ConversionJob` from the synthetic `input.json`.
 *   2. Run the production conversion pipeline (`generatePBIXFile`)
 *      end-to-end — same code path the worker invokes in production,
 *      including the IR pivot + writer selector + post-emission
 *      validation introduced by Task #81.
 *   3. Validate the emitted PBIX with `validatePbixBuffer`
 *      (structural contract).
 *   4. Build a normalized structural snapshot via
 *      `tests/util/pbixStructuralDiff.ts` and diff against the
 *      checked-in golden. Any drift fails the test with a focused
 *      report telling the reviewer exactly which dimension changed
 *      (table added, measure DAX drifted, page count regressed,
 *      theme filename diverged, IR count summary drifted, etc.).
 *
 * Two execution modes:
 *   - **smoke** (default, every PR): only apps with `smoke: true` in
 *     the manifest.
 *   - **full** (env `RUN_CORPUS_FULL=1`, on `main` + nightly): every
 *     app. Slower but the authoritative regression gate.
 *
 * Visual-fidelity diff (Task #62) is NOT exercised here because the
 * Power BI render sidecar is Windows-only and not available in this
 * Linux test environment — the `vizshift_visual_fidelity_*` queue +
 * sidecar handle that out-of-band per the Task #62 + #79 design.
 *
 * To regenerate goldens after an intentional pipeline change:
 *   `npx tsx scripts/update-golden.ts --attest "<reviewer>" --reason "<why>"`
 *
 * Open the PR with `[golden-update]` in the title so CI accepts the diff.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { generatePBIXFile } from "../../server/conversion";
import { validatePbixBuffer } from "../../server/services/pbixValidator";
import {
  loadCorpus,
  buildMockJob,
  detectOrphanFixtures,
  type LoadedCorpusApp,
} from "../util/qlikCorpus";
import {
  buildStructuralSnapshot,
  diffSnapshots,
  stableStringify,
  type StructuralSnapshot,
} from "../util/pbixStructuralDiff";

vi.mock("../../server/index", () => ({ log: vi.fn() }));

const RUN_FULL = process.env.RUN_CORPUS_FULL === "1";

// Drift artifact dir for CI. Per-app drift report + actual snapshot
// are written here on failure so the GitHub Actions `upload-artifact`
// step can surface them to the reviewer (replaces the old miswired
// upload of golden/UPDATED.md). Default lives under repo root so the
// workflow's relative path is stable.
const DRIFT_DIR =
  process.env.CORPUS_DRIFT_DIR ?? path.join(process.cwd(), ".local", "corpus-drift");

function writeDriftArtifact(appId: string, body: string): void {
  try {
    mkdirSync(DRIFT_DIR, { recursive: true });
    writeFileSync(path.join(DRIFT_DIR, `${appId}.drift.md`), body, "utf8");
  } catch {
    // Best-effort: never let artifact-write errors mask the real
    // assertion failure that triggered this code path.
  }
}

function loadGoldenSnapshot(app: LoadedCorpusApp): StructuralSnapshot | null {
  const file = path.join(app.goldenDir, "structural-snapshot.json");
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as StructuralSnapshot;
}

describe("conversion corpus", () => {
  const all = loadCorpus();
  const apps = RUN_FULL ? all : all.filter((a) => a.manifest.smoke);

  it("manifest has no orphan fixture directories", () => {
    expect(detectOrphanFixtures()).toEqual([]);
  });

  it("smoke subset is non-empty (CI guard against an empty PR run)", () => {
    expect(all.filter((a) => a.manifest.smoke).length).toBeGreaterThan(0);
  });

  for (const app of apps) {
    describe(`[${app.manifest.id}] ${app.manifest.name}`, () => {
      it("PBIX emits + validates structurally", async () => {
        const job = buildMockJob(app);
        const opts = app.input.options ? { ...app.input.options } : undefined;
        const buf = await generatePBIXFile(job as never, undefined, undefined, opts as never);
        expect(Buffer.isBuffer(buf)).toBe(true);
        const validation = await validatePbixBuffer(buf);
        if (!validation.ok) {
          const msg =
            `Structural validation failed for '${app.manifest.id}':\n` +
            validation.issues.map((i) => `  [${i.code}] ${i.message}`).join("\n");
          writeDriftArtifact(
            app.manifest.id,
            `# ${app.manifest.id} — structural validation failure\n\n${msg}\n`,
          );
          throw new Error(msg);
        }
      }, 30_000);

      it("structural snapshot matches checked-in golden", async () => {
        const job = buildMockJob(app);
        const opts = app.input.options ? { ...app.input.options } : undefined;
        const buf = await generatePBIXFile(job as never, undefined, undefined, opts as never);
        const actual = await buildStructuralSnapshot(buf);
        const expected = loadGoldenSnapshot(app);
        if (!expected) {
          throw new Error(
            `No golden snapshot found for '${app.manifest.id}'. ` +
              `Bootstrap one with: npx tsx scripts/update-golden.ts --attest "<reviewer>" --reason "bootstrap"`,
          );
        }
        const diff = diffSnapshots(expected, actual);
        if (!diff.ok) {
          const report = diff.diffs
            .map((d) => `  [${d.code}] ${d.path}: ${d.message}`)
            .join("\n");
          // Persist focused per-app drift artifact so the CI uploader
          // surfaces it to the reviewer. Then throw with the same body
          // so local runs still see the failure inline.
          const body =
            `# ${app.manifest.id} — structural drift\n\n` +
            `## Drifted dimensions\n\n\`\`\`\n${report}\n\`\`\`\n\n` +
            `## Actual snapshot (paste into golden after attestation)\n\n` +
            `\`\`\`json\n${stableStringify(actual)}\n\`\`\`\n`;
          writeDriftArtifact(app.manifest.id, body);
          throw new Error(
            `Structural drift in '${app.manifest.id}':\n${report}\n\n` +
              `Actual snapshot:\n${stableStringify(actual)}`,
          );
        }
      }, 30_000);
    });
  }
});

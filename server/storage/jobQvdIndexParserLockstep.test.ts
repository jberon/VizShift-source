/**
 * Task #397 — parser ⇄ backfill-marker lockstep guard for job_qvd_index.
 *
 * Producer lookups and registry-impact scans read `job_qvd_index` rows
 * stamped at conversion time (Task #390) instead of re-parsing load
 * scripts per call. When the extraction logic improves, jobs converted
 * BEFORE the change keep rows computed by the OLD parser — the legacy
 * full rescan would have picked the new parser up instantly. The re-index
 * hook already exists: bump the version suffix of
 * JOB_QVD_INDEX_BACKFILL_MARKER_KEY (server/storage/jobQvdIndexSync.ts)
 * and every install re-indexes its whole history on next boot
 * (scripts/backfill-qvd-index.ts --force is the no-restart path).
 *
 * This suite ties parser changes to that hook: it hashes every source
 * whose behavior determines index rows and fails when one changes. Two
 * legitimate exits when it does:
 *
 *   1. The change CAN alter what computeJobQvdIndexRows returns for some
 *      script (regexes, comment stripping, de-dup/ordering, length caps,
 *      new Qlik syntax): bump the `_vN` suffix of
 *      JOB_QVD_INDEX_BACKFILL_MARKER_KEY, then update LOCKSTEP below
 *      (markerKey + the changed hashes).
 *   2. The change provably CANNOT (comment/formatting-only edits, or
 *      qvdSuggestionMiner edits confined to suggestion mining/scoring —
 *      only extractStoreStatements feeds the index): update the changed
 *      hash(es) below and leave markerKey alone.
 *
 * Never update a hash without consciously making that call.
 */
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/**
 * Snapshot of the last consciously-reviewed lockstep state. Hashes are
 * sha256 over source text with `\r` stripped, so line-ending differences
 * can never flake this suite.
 */
const LOCKSTEP = {
  // _v2 — Task #400: computeJobQvdIndexRows now stamps per-basename fidelity
  // counts (qvd_table_count / qvd_real_count / qvd_placeholder_count) from
  // mFidelity.tables. Rows stamped by the _v1 parser carry 0s there, so every
  // install must re-index its history for the supply-chain rollup to be
  // honest.
  markerKey: "job_qvd_index_backfill_v3",
  sourceHashes: {
    // Task #449: computeJobQvdIndexRows gained an OPTIONAL manualRefs input
    // (reviewer-confirmed QVD inventories). Without the new input the output
    // is byte-identical, and no confirmation row can predate the feature, so
    // a re-index of history would be a no-op (exit #2 — marker stays _v3;
    // see the decision comment in jobQvdIndexSync.ts). Fresh manual refs
    // arrive through the in-transaction save/revoke re-sync instead.
    "server/services/jobQvdIndex.ts": "5a25380d11aad888b7a9af1359033adad08d29bba824823279e57f97ae6765b9",
    "server/services/qvdReferenceExtractor.ts": "c9a2acfd5fad8320869caa91d635f05c3f208481336d10412f94c00c5a14fa86",
    // Task #417: computeSignature gained an optional sourceDirPath arg and
    // candidates carry the STORE directory. Both changes live OUTSIDE
    // extractStoreStatements (exit #2 — extraction output unchanged), so
    // the backfill marker deliberately stays at _v3; see the decision
    // comment in jobQvdIndexSync.ts.
    "server/services/qvdSuggestionMiner.ts": "a651f9ce6186d4042330e5d2bf50c94705ff72640ede9bec48e96375ba6eb2b4",
    "server/services/qvdRegistry.ts::basenameOf": "9fbf306294c4a83697c0f7866baf4b302ccca88b9dc7ac45bec03df95499ef34",
  } as Record<string, string>,
};

function readRel(relFromThisFile: string): string {
  return readFileSync(fileURLToPath(new URL(relFromThisFile, import.meta.url)), "utf8");
}

function hashSource(text: string): string {
  return createHash("sha256").update(text.replace(/\r/g, "")).digest("hex");
}

/**
 * Exact source text of a top-level `function <name>(...)` declaration,
 * extracted via the TypeScript AST. Naive scanning (brace counting or
 * "first `\n}`") would silently truncate once the function gained a nested
 * block or a brace inside a string/regex literal — and a truncated hash is
 * exactly the silent miss this guard exists to prevent. Leading trivia
 * (the doc comment above the function) is deliberately excluded, so
 * comment-only edits there never trip the guard. Returns null when no such
 * declaration exists.
 */
function extractTopLevelFunctionSource(
  fileText: string,
  functionName: string,
  fileLabel: string,
): string | null {
  const sf = ts.createSourceFile(
    fileLabel,
    fileText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  let found: string | null = null;
  sf.forEachChild((node) => {
    if (found === null && ts.isFunctionDeclaration(node) && node.name?.text === functionName) {
      found = node.getText(sf);
    }
  });
  return found;
}

/**
 * `basenameOf` shapes every indexed basename (both extractors and the
 * bare-.qvd upload fallback go through it), but qvdRegistry.ts is a hub
 * module full of unrelated registry logic — hash just the function so
 * routine registry work doesn't trip this guard.
 */
function basenameOfSource(): string {
  const src = readRel("../services/qvdRegistry.ts");
  const fn = extractTopLevelFunctionSource(src, "basenameOf", "qvdRegistry.ts");
  if (fn === null) {
    throw new Error(
      "export function basenameOf not found in server/services/qvdRegistry.ts. " +
        "It feeds job_qvd_index (every ref/store basename plus the bare-.qvd upload " +
        "fallback). If it moved, was renamed, or became a const/arrow binding, repoint " +
        "this guard AND decide whether the change needs a " +
        "JOB_QVD_INDEX_BACKFILL_MARKER_KEY bump.",
    );
  }
  return fn;
}

function currentHashes(): Record<string, string> {
  return {
    "server/services/jobQvdIndex.ts": hashSource(readRel("../services/jobQvdIndex.ts")),
    "server/services/qvdReferenceExtractor.ts": hashSource(
      readRel("../services/qvdReferenceExtractor.ts"),
    ),
    "server/services/qvdSuggestionMiner.ts": hashSource(
      readRel("../services/qvdSuggestionMiner.ts"),
    ),
    "server/services/qvdRegistry.ts::basenameOf": hashSource(basenameOfSource()),
  };
}

/**
 * Read the marker key from SOURCE TEXT rather than importing the module:
 * the guard stays a pure file-level check with no db/env coupling, and a
 * rename/move of the constant fails loudly instead of passing vacuously.
 */
function currentMarkerKey(): string {
  const src = readRel("./jobQvdIndexSync.ts");
  const m = src.match(/export const JOB_QVD_INDEX_BACKFILL_MARKER_KEY\s*=\s*"([^"]+)"/);
  if (!m) {
    throw new Error(
      "JOB_QVD_INDEX_BACKFILL_MARKER_KEY not found in server/storage/jobQvdIndexSync.ts — " +
        "if the constant moved or was renamed, repoint this guard so parser changes keep " +
        "forcing a re-index decision.",
    );
  }
  return m[1];
}

describe("job_qvd_index parser ⇄ marker lockstep (Task #397)", () => {
  it("marker key is versioned and recorded in the snapshot", () => {
    const key = currentMarkerKey();
    // The whole re-index-on-boot contract hangs on the version suffix:
    // readMarker only honors the CURRENT key, so a bump makes the old
    // completion row inert and boot re-runs the idempotent backfill.
    expect(key).toMatch(/_v\d+$/);
    expect(
      key,
      "JOB_QVD_INDEX_BACKFILL_MARKER_KEY was bumped — update LOCKSTEP.markerKey (and any " +
        "changed sourceHashes) in server/storage/jobQvdIndexParserLockstep.test.ts so the " +
        "snapshot records the new lockstep state.",
    ).toBe(LOCKSTEP.markerKey);
  });

  it("hashed sources are still the ones computeJobQvdIndexRows uses", () => {
    const src = readRel("../services/jobQvdIndex.ts");
    // If the index computation reroutes to new modules, this guard must be
    // repointed or it would silently hash dead code.
    expect(src).toContain('from "./qvdReferenceExtractor"');
    expect(src).toContain('from "./qvdSuggestionMiner"');
    expect(src).toContain('from "./qvdRegistry"');
  });

  it("extractor sources unchanged, or the marker was bumped in lockstep", () => {
    const actual = currentHashes();
    const changed = Object.keys(LOCKSTEP.sourceHashes).filter(
      (k) => actual[k] !== LOCKSTEP.sourceHashes[k],
    );
    if (changed.length === 0) return;

    const markerAlreadyBumped = currentMarkerKey() !== LOCKSTEP.markerKey;
    const pasteLines = changed.map((k) => `    "${k}": "${actual[k]}",`).join("\n");
    expect.fail(
      [
        `Sources feeding job_qvd_index changed: ${changed.join(", ")}.`,
        "",
        "job_qvd_index rows are stamped at conversion time; jobs converted before a parser",
        "change keep rows computed by the OLD parser until a re-index runs. Bumping the _vN",
        "suffix of JOB_QVD_INDEX_BACKFILL_MARKER_KEY (server/storage/jobQvdIndexSync.ts)",
        "re-indexes every install's history on next boot; scripts/backfill-qvd-index.ts",
        "--force does it without a restart.",
        "",
        ...(markerAlreadyBumped
          ? [
              "The marker is already bumped — finish the lockstep by updating",
              "LOCKSTEP.markerKey and the hash lines below in this test.",
            ]
          : [
              "Pick ONE exit consciously:",
              "  1. Change can alter extracted rows (regexes, comment stripping, de-dup/order,",
              "     length caps, new syntax): bump the marker's _vN suffix, then update",
              "     LOCKSTEP.markerKey AND the hash lines below.",
              "  2. Change provably cannot (comments/formatting, or qvdSuggestionMiner edits",
              "     outside extractStoreStatements): update only the hash lines below.",
            ]),
        "",
        "Updated hash lines to paste into LOCKSTEP.sourceHashes:",
        pasteLines,
      ].join("\n"),
    );
  });
});

describe("top-level function extraction (guard plumbing)", () => {
  it("captures the WHOLE function despite nested blocks and braces in string/regex literals", () => {
    const sample = [
      "const before = 1;",
      "export function basenameOf(path: string): string {",
      "  if (path.length > 0) {",
      '    const closer = "}";',
      "    const cls = /[{}]/;",
      "    if (closer && cls.test(path)) { return path; }",
      "  }",
      "  return path.toLowerCase();",
      "}",
      "export function after(): number { return 2; }",
    ].join("\n");
    const out = extractTopLevelFunctionSource(sample, "basenameOf", "sample.ts");
    // A naive scan to the first closing brace would stop inside the nested
    // if-block and let later behavior changes slip past the hash; the AST
    // extraction must reach the function's own closing brace.
    expect(out).not.toBeNull();
    expect(out!.startsWith("export function basenameOf")).toBe(true);
    expect(out).toContain("return path.toLowerCase();");
    expect(out!.endsWith("\n}")).toBe(true);
    expect(out).not.toContain("after");
  });

  it("returns null for a missing declaration so the guard throws instead of passing vacuously", () => {
    expect(extractTopLevelFunctionSource("const a = 1;", "basenameOf", "sample.ts")).toBeNull();
    // And the real file still resolves today — the throw path is reserved
    // for genuine moves/renames.
    expect(() => basenameOfSource()).not.toThrow();
  });
});

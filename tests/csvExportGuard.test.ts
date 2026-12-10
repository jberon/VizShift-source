/**
 * Task #503 — CSV formula-injection guard.
 *
 * Every CSV surface in the product must escape cells through the ONE shared
 * helper (`shared/csv.ts` → `csvField`). This test fails when:
 *
 *   1. a private CSV escaper definition (re)appears anywhere outside
 *      shared/csv.ts — the bug class this task removed was nine drifting
 *      local copies, several of which only RFC-quoted; or
 *   2. a non-test source file that produces `text/csv` content neither
 *      imports the shared helper directly nor imports a local module that
 *      does (server routes typically delegate to a builder module — one hop).
 *
 * Files that only TRANSPORT server-built CSV bytes (fetch + save-as, or an
 * upload `accept` attribute) belong in TRANSPORT_ONLY — verify a file never
 * assembles CSV text before adding it there.
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const SHARED_CSV = path.join(ROOT, "shared", "csv.ts");
const SCAN_DIRS = ["server", "client/src", "shared", "scripts"].map((d) => path.join(ROOT, d));

const TRANSPORT_ONLY = new Set(
  [
    // Downloads the server-rendered pilot plan (CSV built in shared/pilotCoverage.ts).
    "client/src/pages/PilotCoverage.tsx",
    // `accept=".csv,text/csv"` on the import <input>; the template CSV is fetched from the server.
    "client/src/pages/admin/QvdRegistry.tsx",
  ].map((p) => path.join(ROOT, p)),
);

function walk(dir: string, acc: string[]): string[] {
  if (!fs.existsSync(dir)) return acc;
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) return;
      walk(full, acc);
      return;
    }
    if (!/\.(ts|tsx)$/.test(entry.name)) return;
    if (/\.test\.(ts|tsx)$/.test(entry.name)) return;
    acc.push(full);
  });
  return acc;
}

const ALL_FILES = SCAN_DIRS.reduce<string[]>((acc, d) => walk(d, acc), []);

/** All static + dynamic import specifiers appearing in a source file. */
function importSpecifiers(content: string): string[] {
  const specs: string[] = [];
  const re = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) specs.push(m[1]);
  return specs;
}

/** Resolve a local specifier (@shared/, @/, relative) to an absolute file, or null. */
function resolveSpec(fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@shared/")) base = path.join(ROOT, "shared", spec.slice("@shared/".length));
  else if (spec.startsWith("@/")) base = path.join(ROOT, "client", "src", spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(fromFile), spec);
  else return null;
  const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")];
  const hit = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
  return hit ?? null;
}

function importsSharedCsv(file: string, content: string): boolean {
  return importSpecifiers(content).some((spec) => resolveSpec(file, spec) === SHARED_CSV);
}

describe("CSV export guard (shared/csv.ts is the only escaper)", () => {
  it("finds source files to scan (sanity)", () => {
    expect(ALL_FILES.length).toBeGreaterThan(100);
    expect(fs.existsSync(SHARED_CSV)).toBe(true);
  });

  it("no private CSV escaper definitions exist outside shared/csv.ts", () => {
    const defRe = /\b(?:function|const)\s+(?:csvField|csvEscape|csvCell|escapeCsv|csvSafe|sanitizeCsvCell)\s*[=(]/;
    const offenders = ALL_FILES.filter(
      (f) => f !== SHARED_CSV && defRe.test(fs.readFileSync(f, "utf8")),
    ).map((f) => path.relative(ROOT, f));
    expect(
      offenders,
      "Private CSV escaper definitions found — delete them and import { csvField } from shared/csv instead",
    ).toEqual([]);
  });

  it("every text/csv producer routes through shared/csv (directly or via a directly-imported builder)", () => {
    const offenders: string[] = [];
    ALL_FILES.forEach((file) => {
      if (file === SHARED_CSV || TRANSPORT_ONLY.has(file)) return;
      const content = fs.readFileSync(file, "utf8");
      if (!content.includes("text/csv")) return;
      if (importsSharedCsv(file, content)) return;
      const viaBuilder = importSpecifiers(content).some((spec) => {
        const resolved = resolveSpec(file, spec);
        if (!resolved || resolved === file) return false;
        return importsSharedCsv(resolved, fs.readFileSync(resolved, "utf8"));
      });
      if (!viaBuilder) offenders.push(path.relative(ROOT, file));
    });
    expect(
      offenders,
      "These files produce text/csv but never reach shared/csv csvField — escape every dynamic cell " +
        "with the shared helper, or (only if the file merely downloads server-built CSV bytes) add it " +
        "to TRANSPORT_ONLY with a justification comment",
    ).toEqual([]);
  });

  it("the transport-only allowlist references existing files", () => {
    Array.from(TRANSPORT_ONLY).forEach((file) => {
      expect(fs.existsSync(file), `${path.relative(ROOT, file)} is gone — prune TRANSPORT_ONLY`).toBe(true);
    });
  });
});

/**
 * check-junit-skips — anti-silent-skip verdict over vitest JUnit reports.
 *
 * Task #552: a silent skip is worse than a red build — it reads as green
 * while covering nothing. This gate parses the JUnit XML written by every
 * vitest invocation (server + client shards) and fails loudly when:
 *
 *   - a report file is missing, empty, or unparseable (a suite that wrote
 *     no report must never count as passing),
 *   - any single test file collected zero tests (collection wipe — the
 *     Vitest-4 lucide-Proxy incident presented exactly this way: files that
 *     failed to load reported "no tests" while the run looked fine),
 *   - the per-suite attribute totals disagree with the parsed testcases
 *     (fail-closed against this parser drifting from vitest's format),
 *   - any skipped test is not covered by an explicit --allow rule, or
 *   - any testcase failed/errored (one-stop verdict for local runs; in CI
 *     the vitest step itself already went red before this runs).
 *
 * Expected skips are declared per invocation, never hardcoded here:
 *
 *   npx tsx scripts/check-junit-skips.ts \
 *     --report reports/junit/vitest-server.xml \
 *     --allow "server/storage/analytics.test.ts=needs RUN_MSSQL_INTEGRATION=1"
 *
 * CI passes NO --allow rules: the workflow sets RUN_MSSQL_INTEGRATION=1 so
 * the env-gated integration suites genuinely run there — any skip that
 * shows up in CI is unexpected by definition and fails the build. For
 * local runs without an MSSQL container, replit.md ("Running the tests")
 * lists the allow flags naming each env-gated suite.
 *
 * Allowed skips are still PRINTED with their declared reason — allowed
 * means "explicitly accounted for", never "invisible".
 *
 * When $GITHUB_STEP_SUMMARY is set (or --summary-file is passed), a
 * per-report verdict table (tests, failures, skips, runtime) is appended so
 * the pass/fail verdict and the suite runtime budget are visible on the
 * workflow summary page without digging through logs.
 *
 * Dependency-free on purpose: this script gates CI, so it must not lean on
 * transitive-package hoisting (e.g. fast-xml-parser) that a lockfile change
 * could silently break.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";

export interface SuiteStats {
  name: string;
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
  time: number;
}

export interface CaseRef {
  classname: string;
  name: string;
}

export interface ParsedReport {
  path: string;
  suites: SuiteStats[];
  caseCount: number;
  skippedCases: CaseRef[];
  failedCases: CaseRef[];
}

export interface AllowRule {
  prefix: string;
  reason: string;
}

export interface Verdict {
  ok: boolean;
  problems: string[];
  allowedSkips: Array<CaseRef & { reason: string }>;
  unexpectedSkips: CaseRef[];
  unusedAllows: AllowRule[];
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");
}

function attr(attrs: string, name: string): string | undefined {
  // The leading boundary is load-bearing: without it, attr("name") happily
  // matches the tail of classname="…" and every testcase name comes back
  // as its own file path.
  const m = new RegExp('(?:^|\\s)' + name + '="([^"]*)"').exec(attrs);
  return m ? m[1] : undefined;
}

function num(v: string | undefined): number {
  const n = parseInt(v ?? "", 10);
  return Number.isFinite(n) ? n : 0;
}

export function parseJUnitXml(path: string, xml: string): ParsedReport {
  const suites: SuiteStats[] = [];
  const skippedCases: CaseRef[] = [];
  const failedCases: CaseRef[] = [];
  let caseCount = 0;

  const suiteRe = /<testsuite\b([^>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = suiteRe.exec(xml)) !== null) {
    suites.push({
      name: unescapeXml(attr(m[1], "name") ?? "(unnamed)"),
      tests: num(attr(m[1], "tests")),
      failures: num(attr(m[1], "failures")),
      errors: num(attr(m[1], "errors")),
      skipped: num(attr(m[1], "skipped")),
      time: parseFloat(attr(m[1], "time") ?? "0") || 0,
    });
  }

  // vitest escapes all text content (&lt; etc.), so a literal "</testcase>"
  // can never appear inside a failure message — the lazy body match is safe.
  const caseRe = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  while ((m = caseRe.exec(xml)) !== null) {
    caseCount += 1;
    const body = m[3] ?? "";
    const ref: CaseRef = {
      classname: unescapeXml(attr(m[1], "classname") ?? ""),
      name: unescapeXml(attr(m[1], "name") ?? ""),
    };
    if (/<skipped\b/.test(body)) skippedCases.push(ref);
    if (/<failure\b/.test(body) || /<error\b/.test(body)) failedCases.push(ref);
  }

  return { path, suites, caseCount, skippedCases, failedCases };
}

function listCases(cases: CaseRef[], cap: number): string {
  const shown = cases
    .slice(0, cap)
    .map((c) => `  - ${c.classname} > ${c.name}`)
    .join("\n");
  const extra = cases.length > cap ? `\n  … and ${cases.length - cap} more` : "";
  return shown + extra;
}

export function evaluateReports(reports: ParsedReport[], allows: AllowRule[]): Verdict {
  const problems: string[] = [];
  const allowedSkips: Array<CaseRef & { reason: string }> = [];
  const unexpectedSkips: CaseRef[] = [];
  const usedAllowPrefixes: string[] = [];

  if (reports.length === 0) {
    problems.push("no reports provided — nothing was verified");
  }

  for (const r of reports) {
    if (r.suites.length === 0 || r.caseCount === 0) {
      problems.push(
        `${r.path}: no testsuites/testcases found — empty or malformed report ` +
          `(a suite that wrote no report must never count as passing)`,
      );
      continue;
    }
    for (const s of r.suites) {
      if (s.tests === 0) {
        problems.push(
          `${r.path}: "${s.name}" collected ZERO tests — collection wipe? ` +
            `(a test file that loads but registers nothing covers nothing)`,
        );
      }
    }
    const attrTests = r.suites.reduce((a, s) => a + s.tests, 0);
    const attrSkipped = r.suites.reduce((a, s) => a + s.skipped, 0);
    if (attrTests !== r.caseCount) {
      problems.push(
        `${r.path}: testsuite attributes claim ${attrTests} tests but ` +
          `${r.caseCount} <testcase> entries were parsed — report format drift; ` +
          `refusing to trust this report (update scripts/check-junit-skips.ts)`,
      );
    }
    if (attrSkipped !== r.skippedCases.length) {
      problems.push(
        `${r.path}: testsuite attributes claim ${attrSkipped} skips but ` +
          `${r.skippedCases.length} <skipped> entries were parsed — report format ` +
          `drift; refusing to trust this report (update scripts/check-junit-skips.ts)`,
      );
    }
    if (r.failedCases.length > 0) {
      problems.push(
        `${r.path}: ${r.failedCases.length} failed/errored test(s):\n` +
          listCases(r.failedCases, 10),
      );
    }
    for (const c of r.skippedCases) {
      const rule = allows.find((a) => c.classname.startsWith(a.prefix));
      if (rule) {
        allowedSkips.push({ ...c, reason: rule.reason });
        if (usedAllowPrefixes.indexOf(rule.prefix) === -1) usedAllowPrefixes.push(rule.prefix);
      } else {
        unexpectedSkips.push(c);
      }
    }
  }

  if (unexpectedSkips.length > 0) {
    problems.push(
      `${unexpectedSkips.length} UNEXPECTED skipped test(s):\n` +
        listCases(unexpectedSkips, 25) +
        `\n  A skip must be declared, with its reason, via --allow "<file-prefix>=<reason>" — ` +
        `or un-skipped.`,
    );
  }

  const unusedAllows = allows.filter((a) => usedAllowPrefixes.indexOf(a.prefix) === -1);

  return { ok: problems.length === 0, problems, allowedSkips, unexpectedSkips, unusedAllows };
}

export function buildMarkdownSummary(reports: ParsedReport[], verdict: Verdict): string {
  const lines: string[] = [];
  lines.push(`### Test verdict — ${verdict.ok ? "✅ PASS" : "❌ FAIL"}`);
  lines.push("");
  lines.push("| Report | Tests | Failures | Errors | Skipped | Time (s) |");
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: |");
  for (const r of reports) {
    const t = r.suites.reduce((a, s) => a + s.tests, 0);
    const f = r.suites.reduce((a, s) => a + s.failures, 0);
    const e = r.suites.reduce((a, s) => a + s.errors, 0);
    const sk = r.suites.reduce((a, s) => a + s.skipped, 0);
    const time = r.suites.reduce((a, s) => a + s.time, 0);
    lines.push(`| ${r.path} | ${t} | ${f} | ${e} | ${sk} | ${time.toFixed(1)} |`);
  }
  if (verdict.allowedSkips.length > 0) {
    lines.push("");
    lines.push(`Allowed skips (${verdict.allowedSkips.length}):`);
    for (const s of verdict.allowedSkips.slice(0, 25)) {
      lines.push(`- \`${s.classname}\` — ${s.reason}`);
    }
  }
  if (!verdict.ok) {
    lines.push("");
    lines.push("Problems:");
    for (const p of verdict.problems) {
      lines.push("```");
      lines.push(p);
      lines.push("```");
    }
  }
  lines.push("");
  return lines.join("\n");
}

interface CliArgs {
  reportPaths: string[];
  allows: AllowRule[];
  summaryFile: string | undefined;
}

export function parseCliArgs(argv: string[]): CliArgs {
  const reportPaths: string[] = [];
  const allows: AllowRule[] = [];
  let summaryFile: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--report") {
      reportPaths.push(argv[++i] ?? "");
    } else if (a === "--allow") {
      const raw = argv[++i] ?? "";
      const eq = raw.indexOf("=");
      if (eq <= 0 || eq === raw.length - 1) {
        throw new Error(
          `--allow needs "<file-prefix>=<reason>" (a skip without a stated reason ` +
            `is still a silent skip); got: "${raw}"`,
        );
      }
      allows.push({ prefix: raw.slice(0, eq), reason: raw.slice(eq + 1) });
    } else if (a === "--summary-file") {
      summaryFile = argv[++i];
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  return { reportPaths, allows, summaryFile };
}

function main(): void {
  let args: CliArgs;
  try {
    args = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(String((err as Error).message));
    process.exit(2);
    return;
  }
  if (args.reportPaths.length === 0) {
    console.error(
      "usage: npx tsx scripts/check-junit-skips.ts --report <junit.xml> " +
        '[--report …] [--allow "<file-prefix>=<reason>"] [--summary-file <path>]',
    );
    process.exit(2);
    return;
  }

  const reports: ParsedReport[] = [];
  const problems: string[] = [];
  for (const p of args.reportPaths) {
    if (!existsSync(p)) {
      problems.push(`${p}: report file MISSING — the suite that should have written it never completed`);
      continue;
    }
    reports.push(parseJUnitXml(p, readFileSync(p, "utf8")));
  }

  const verdict = evaluateReports(reports, args.allows);
  verdict.problems.push(...problems);
  verdict.ok = verdict.problems.length === 0;

  for (const r of reports) {
    const t = r.suites.reduce((a, s) => a + s.tests, 0);
    const sk = r.suites.reduce((a, s) => a + s.skipped, 0);
    const f = r.suites.reduce((a, s) => a + s.failures + s.errors, 0);
    const time = r.suites.reduce((a, s) => a + s.time, 0);
    console.log(
      `${r.path}: ${t} tests, ${f} failed, ${sk} skipped, ${time.toFixed(1)}s (${r.suites.length} files)`,
    );
  }
  if (verdict.allowedSkips.length > 0) {
    console.log(`\nAllowed skips (${verdict.allowedSkips.length}) — explicitly declared:`);
    for (const s of verdict.allowedSkips) {
      console.log(`  - ${s.classname} > ${s.name}\n      reason: ${s.reason}`);
    }
  }
  for (const a of verdict.unusedAllows) {
    console.log(`note: --allow "${a.prefix}" matched nothing (suite ran for real — good)`);
  }
  if (!verdict.ok) {
    console.error("\nVERDICT: FAIL");
    for (const p of verdict.problems) console.error("\n" + p);
  } else {
    console.log("\nVERDICT: PASS — no failures, no unexpected skips");
  }

  const summaryPath = args.summaryFile ?? process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    appendFileSync(summaryPath, buildMarkdownSummary(reports, verdict) + "\n");
  }

  process.exit(verdict.ok ? 0 : 1);
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-junit-skips.ts");
if (isMain) {
  main();
}

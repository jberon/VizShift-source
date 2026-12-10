import { describe, it, expect } from "vitest";
import {
  parseJUnitXml,
  evaluateReports,
  buildMarkdownSummary,
  parseCliArgs,
  type ParsedReport,
} from "./check-junit-skips";

/** Minimal but faithful replica of vitest 4's JUnit shape. */
function junit(suites: Array<{ name: string; cases: string; tests: number; failures?: number; errors?: number; skipped?: number }>): string {
  const body = suites
    .map(
      (s) =>
        `<testsuite name="${s.name}" timestamp="2026-08-24T00:00:00.000Z" hostname="repl" ` +
        `tests="${s.tests}" failures="${s.failures ?? 0}" errors="${s.errors ?? 0}" ` +
        `skipped="${s.skipped ?? 0}" time="1.5">\n${s.cases}\n</testsuite>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8" ?>\n<testsuites name="vitest tests" tests="x">\n${body}\n</testsuites>`;
}

const passing = (cls: string, name: string) =>
  `<testcase classname="${cls}" name="${name}" time="0.01"/>`;
const skipped = (cls: string, name: string) =>
  `<testcase classname="${cls}" name="${name}" time="0"><skipped/></testcase>`;
const failing = (cls: string, name: string) =>
  `<testcase classname="${cls}" name="${name}" time="0.01"><failure message="expected 1 to be 2">AssertionError: &lt;details&gt;</failure></testcase>`;

describe("parseJUnitXml", () => {
  it("parses suites, self-closing passing cases, skips, and failures", () => {
    const xml = junit([
      { name: "a.test.ts", tests: 2, cases: passing("a.test.ts", "one") + skipped("a.test.ts", "two"), skipped: 1 },
      { name: "b.test.ts", tests: 1, failures: 1, cases: failing("b.test.ts", "boom") },
    ]);
    const r = parseJUnitXml("x.xml", xml);
    expect(r.suites).toHaveLength(2);
    expect(r.caseCount).toBe(3);
    expect(r.skippedCases).toEqual([{ classname: "a.test.ts", name: "two" }]);
    expect(r.failedCases).toEqual([{ classname: "b.test.ts", name: "boom" }]);
    expect(r.suites[0].time).toBe(1.5);
  });

  it("unescapes XML entities in classnames and test names", () => {
    const xml = junit([
      {
        name: "e.test.ts",
        tests: 1,
        skipped: 1,
        cases: `<testcase classname="e.test.ts" name="renders &lt;Badge&gt; &amp; &quot;label&quot;" time="0"><skipped/></testcase>`,
      },
    ]);
    const r = parseJUnitXml("x.xml", xml);
    expect(r.skippedCases[0].name).toBe('renders <Badge> & "label"');
  });
});

describe("evaluateReports", () => {
  const clean = (): ParsedReport =>
    parseJUnitXml(
      "clean.xml",
      junit([{ name: "a.test.ts", tests: 2, cases: passing("a.test.ts", "one") + passing("a.test.ts", "two") }]),
    );

  it("passes a clean report", () => {
    const v = evaluateReports([clean()], []);
    expect(v.problems).toEqual([]);
    expect(v.ok).toBe(true);
  });

  it("fails on a skipped test with no allow rule, naming it", () => {
    const r = parseJUnitXml(
      "s.xml",
      junit([{ name: "gated.test.ts", tests: 2, skipped: 1, cases: passing("gated.test.ts", "one") + skipped("gated.test.ts", "needs mssql") }]),
    );
    const v = evaluateReports([r], []);
    expect(v.ok).toBe(false);
    expect(v.unexpectedSkips).toHaveLength(1);
    expect(v.problems.join("\n")).toContain("gated.test.ts > needs mssql");
    expect(v.problems.join("\n")).toContain("UNEXPECTED");
  });

  it("passes the same skip when an allow rule covers it — and still surfaces it with the reason", () => {
    const r = parseJUnitXml(
      "s.xml",
      junit([{ name: "server/storage/analytics.test.ts", tests: 1, skipped: 1, cases: skipped("server/storage/analytics.test.ts", "integration") }]),
    );
    const v = evaluateReports([r], [{ prefix: "server/storage/analytics.test.ts", reason: "needs RUN_MSSQL_INTEGRATION=1" }]);
    expect(v.ok).toBe(true);
    expect(v.allowedSkips).toEqual([
      { classname: "server/storage/analytics.test.ts", name: "integration", reason: "needs RUN_MSSQL_INTEGRATION=1" },
    ]);
  });

  it("fails when a test file collected zero tests (collection wipe)", () => {
    const r = parseJUnitXml(
      "z.xml",
      junit([
        { name: "ok.test.ts", tests: 1, cases: passing("ok.test.ts", "one") },
        { name: "wiped.test.tsx", tests: 0, cases: "" },
      ]),
    );
    const v = evaluateReports([r], []);
    expect(v.ok).toBe(false);
    expect(v.problems.join("\n")).toContain("ZERO tests");
    expect(v.problems.join("\n")).toContain("wiped.test.tsx");
  });

  it("fails on failed testcases (one-stop local verdict)", () => {
    const r = parseJUnitXml("f.xml", junit([{ name: "b.test.ts", tests: 1, failures: 1, cases: failing("b.test.ts", "boom") }]));
    const v = evaluateReports([r], []);
    expect(v.ok).toBe(false);
    expect(v.problems.join("\n")).toContain("failed/errored");
  });

  it("fails an empty/malformed report rather than treating it as green", () => {
    const v = evaluateReports([parseJUnitXml("empty.xml", "<testsuites></testsuites>")], []);
    expect(v.ok).toBe(false);
    expect(v.problems.join("\n")).toContain("empty or malformed");
  });

  it("fails closed when suite attributes disagree with parsed testcases (format drift)", () => {
    // Claims one skip in the attributes but carries no <skipped> element.
    const xml = junit([{ name: "d.test.ts", tests: 1, skipped: 1, cases: passing("d.test.ts", "one") }]);
    const v = evaluateReports([parseJUnitXml("d.xml", xml)], []);
    expect(v.ok).toBe(false);
    expect(v.problems.join("\n")).toContain("format drift");
  });

  it("reports allow rules that matched nothing", () => {
    const v = evaluateReports([clean()], [{ prefix: "stale/prefix.test.ts", reason: "old gate" }]);
    expect(v.ok).toBe(true);
    expect(v.unusedAllows).toEqual([{ prefix: "stale/prefix.test.ts", reason: "old gate" }]);
  });
});

describe("parseCliArgs", () => {
  it("collects repeated --report and --allow flags", () => {
    const args = parseCliArgs([
      "--report", "a.xml",
      "--report", "b.xml",
      "--allow", "server/storage/analytics.test.ts=needs mssql",
    ]);
    expect(args.reportPaths).toEqual(["a.xml", "b.xml"]);
    expect(args.allows).toEqual([{ prefix: "server/storage/analytics.test.ts", reason: "needs mssql" }]);
  });

  it("refuses an --allow without a reason — a skip must state why it is expected", () => {
    expect(() => parseCliArgs(["--allow", "prefix-only"])).toThrowError(/reason/);
    expect(() => parseCliArgs(["--allow", "prefix="])).toThrowError(/reason/);
  });

  it("refuses unknown arguments", () => {
    expect(() => parseCliArgs(["--reprot", "a.xml"])).toThrowError(/unknown argument/);
  });
});

describe("CI workflow inventory — every vitest invocation feeds the verdict gate", () => {
  // Tripwire: a NEW workflow (or a new vitest step in an existing one) that
  // runs tests without writing a JUnit report re-opens the silent-skip hole
  // this gate exists to close — a collection wipe or describe.skipIf there
  // would read as green with nothing checked. Wire every `vitest run` to
  // `--reporter=junit --outputFile=…` and add a check-junit-skips step.
  it("each workflow's vitest runs all write JUnit and the workflow runs the checker", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = ".github/workflows";
    const files = readdirSync(dir).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const raw = readFileSync(`${dir}/${f}`, "utf8");
      // Drop comment lines so prose mentioning "vitest run" doesn't count.
      const code = raw
        .split("\n")
        .filter((l) => !/^\s*#/.test(l))
        .join("\n");
      const vitestRuns = (code.match(/\bvitest run\b/g) ?? []).length;
      const junitOutputs = (code.match(/--outputFile=\S*junit\S*\.xml/g) ?? []).length;
      expect(
        junitOutputs,
        `${dir}/${f}: found ${vitestRuns} \`vitest run\` invocation(s) but ` +
          `${junitOutputs} JUnit --outputFile flag(s). Every CI vitest run must ` +
          `write a JUnit report consumed by scripts/check-junit-skips.ts.`,
      ).toBeGreaterThanOrEqual(vitestRuns);
      if (vitestRuns > 0) {
        expect(
          code.includes("check-junit-skips.ts"),
          `${dir}/${f}: runs vitest but never runs scripts/check-junit-skips.ts ` +
            `over the reports — the silent-skip gate is not wired in.`,
        ).toBe(true);
      }
    }
  });
});

describe("buildMarkdownSummary", () => {
  it("renders a verdict table with per-report totals", () => {
    const r = parseJUnitXml(
      "reports/junit/vitest-server.xml",
      junit([{ name: "a.test.ts", tests: 2, cases: passing("a.test.ts", "one") + passing("a.test.ts", "two") }]),
    );
    const v = evaluateReports([r], []);
    const md = buildMarkdownSummary([r], v);
    expect(md).toContain("✅ PASS");
    expect(md).toContain("| reports/junit/vitest-server.xml | 2 | 0 | 0 | 0 | 1.5 |");
  });
});

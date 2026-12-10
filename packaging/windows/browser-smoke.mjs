// Run by the Windows package harness against its live, loopback-only server.
// Never copy the storage state to release evidence: it contains browser identity.
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import JSZip from "jszip";
import versionCheck from "./upgrade-version.cjs";

const BASE = "http://127.0.0.1:5000";
const TERMINAL = new Set(["completed", "completed_unverified"]);
const { isNewerVersion } = versionCheck;

function canonicalPath(file) {
  const absolute = path.resolve(file);
  try {
    return realpathSync.native(absolute).toLowerCase();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const parent = path.dirname(absolute);
    if (parent === absolute) throw error;
    return path.join(canonicalPath(parent), path.basename(absolute)).toLowerCase();
  }
}

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function argumentsFor(argv) {
  const allowed = new Set(["--phase", "--state-file", "--result-file", "--evidence-dir", "--release-file"]);
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!allowed.has(argv[i]) || !argv[i + 1] || argv[i + 1].startsWith("--") || options[argv[i]]) {
      throw new Error("Usage: node packaging/windows/browser-smoke.mjs --phase fresh|resume --state-file <temporary file> --result-file <json> --release-file <package app/release.json> [--evidence-dir <dir>]");
    }
    options[argv[i]] = argv[i + 1];
  }
  assert.ok(["fresh", "resume"].includes(options["--phase"]), "Phase must be fresh or resume");
  assert.ok(options["--state-file"] && options["--result-file"] && options["--release-file"], "State-file, result-file, and release-file are required");
  const stateFile = path.resolve(options["--state-file"]);
  const resultFile = path.resolve(options["--result-file"]);
  const evidenceDir = options["--evidence-dir"] && path.resolve(options["--evidence-dir"]);
  // Match smoke.ps1: GitHub's RUNNER_TEMP may differ from the account TEMP
  // that Node uses for os.tmpdir(). Resolve existing ancestors so junctions
  // and short/long Windows path aliases cannot bypass the privacy boundary.
  const temp = canonicalPath(process.env.RUNNER_TEMP || os.tmpdir());
  const state = canonicalPath(stateFile);
  assert.ok(isInside(temp, state), "Browser state must stay inside the runner temporary directory");
  assert.notEqual(state, canonicalPath(resultFile), "State and result files must differ");
  if (evidenceDir) assert.ok(!isInside(canonicalPath(evidenceDir), state) && state !== canonicalPath(evidenceDir), "Browser state cannot be in evidence");
  return { phase: options["--phase"], stateFile, resultFile, evidenceDir, releaseFile: path.resolve(options["--release-file"]) };
}

async function packageRelease(releaseFile) {
  const release = JSON.parse(await readFile(releaseFile, "utf8"));
  assert.ok(release && typeof release === "object", "Package release metadata is invalid");
  assert.equal(isNewerVersion(release.version, release.version), false, "Package version is invalid");
  assert.match(release.revision, /^[0-9a-f]{40}$/i, "Package revision must be a full SHA");
  return { version: release.version, revision: release.revision };
}

async function launchInstalledChromium() {
  const errors = [];
  for (const channel of ["msedge", "chrome"]) {
    try {
      return { browser: await chromium.launch({ channel, headless: true }), channel };
    } catch (error) {
      errors.push(`${channel}: ${error.message}`);
    }
  }
  throw new Error(`Neither installed Edge nor Chrome could launch: ${errors.join("; ")}`);
}

async function jsonFrom(response, description) {
  assert.ok(response.ok(), `${description}: HTTP ${response.status()}`);
  return response.json();
}

async function jobFromServer(context, id) {
  const response = await context.request.get(`${BASE}/api/jobs/${encodeURIComponent(id)}`);
  return jsonFrom(response, `Job ${id}`);
}

async function terminalJob(context, id, description) {
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    const job = await jobFromServer(context, id);
    assert.equal(job.id, id, `${description} response identity mismatch`);
    if (job.status === "failed") throw new Error(`${description} ${id} failed: ${job.errorMessage || "no reason returned"}`);
    if (TERMINAL.has(job.status)) {
      assert.ok(job.conversionReport, `${description} ${id} has no persisted conversion report`);
      return job;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`${description} ${id} did not reach a terminal success state within five minutes`);
}

async function desktopWorkspace(context, packageInfo) {
  const status = await jsonFrom(await context.request.get(`${BASE}/api/desktop/status`), "Desktop status");
  assert.equal(status.ready, true, "Packaged desktop server is not ready");
  assert.equal(status.privacy?.localOnly, true, "Desktop is not local-only");
  assert.ok(status.workspaceId, "Desktop returned no workspace ID");
  assert.equal(status.version, packageInfo.version, "Desktop version differs from package release metadata");
  assert.equal(status.revision, packageInfo.revision, "Desktop revision differs from package release metadata");
  return status.workspaceId;
}

async function authenticatedUserId(context) {
  const user = await jsonFrom(await context.request.get(`${BASE}/api/auth/me`), "Authenticated user");
  assert.ok(typeof user.id === "string" && user.id, "Authenticated user has no ID");
  return user.id;
}

// Same synthetic hybrid QVF input wire format as server/demo/sampleQlikApps.ts.
// This file is submitted through the *browser upload form*, not the seed route.
async function syntheticQvf() {
  const zip = new JSZip();
  zip.file("objects/windows-smoke-table.json", JSON.stringify({
    qInfo: { qId: "windows-smoke-table", qType: "table" },
    title: "Synthetic smoke table",
    qHyperCubeDef: { qDimensions: [{ qDef: { qFieldDefs: ["SmokeCategory"] } }], qMeasures: [] },
  }));
  zip.file("sheets/windows-smoke-sheet.json", JSON.stringify({
    qInfo: { qId: "windows-smoke-sheet", qType: "sheet" },
    qMetaDef: { title: "Synthetic smoke" },
    cells: [{ name: "windows-smoke-table", col: 0, row: 0, colspan: 12, rowspan: 8 }],
  }));
  const header = "<QvdTableHeader><TableName>SyntheticSmoke</TableName>" +
    "<CreatorDoc>synthetic-windows-smoke.qvf</CreatorDoc>" +
    "<CreateUtcTime>2026-01-01 00:00:00</CreateUtcTime><NoOfRecords>2</NoOfRecords>" +
    "<Fields><QvdFieldHeader><FieldName>SmokeCategory</FieldName>" +
    "<NumberFormat><Type>TEXT</Type></NumberFormat></QvdFieldHeader></Fields>" +
    "<CalcFields></CalcFields><Script>LOAD SmokeCategory INLINE [SmokeCategory\nSynthetic];</Script></QvdTableHeader>";
  return Buffer.concat([Buffer.from(header), await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })]);
}

async function dismissTour(page) {
  // Dismiss the existing product tour using its real UI (never seed its storage key).
  const close = page.getByTestId("tour-close");
  // The existing tour starts 600ms after shell mount; do not race that timer.
  if (await close.waitFor({ state: "visible", timeout: 1800 }).then(() => true, () => false)) {
    await close.click();
    await close.waitFor({ state: "hidden" });
  }
}

async function queueCard(page, id) {
  await page.waitForURL(/\/queue(?:\?|$)/);
  const card = page.getByTestId(`job-card-${id}`);
  await card.waitFor({ state: "visible", timeout: 30000 });
  return card;
}

async function fresh(page, context, stateFile, packageInfo, diagnostics) {
  diagnostics.stage = "fresh-introduction";
  const workspaceId = await desktopWorkspace(context, packageInfo);
  const userId = await authenticatedUserId(context);
  await page.goto(`${BASE}/command-center`);
  const introduction = page.getByTestId("first-conversion");
  await introduction.waitFor({ state: "visible", timeout: 30000 });
  await dismissTour(page);
  assert.match(await introduction.innerText(), /synthetic sample/i, "First conversion introduction does not label the synthetic sample");
  await page.getByTestId("button-first-conversion-upload").waitFor({ state: "visible" });

  diagnostics.stage = "sample-initiation";
  const sampleResponse = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/seed" && r.request().method() === "POST");
  await page.getByTestId("button-first-conversion-sample").click();
  const seed = await jsonFrom(await sampleResponse, "Synthetic sample initiation");
  assert.equal(seed.alreadySeeded, false, "Expected a genuinely fresh synthetic sample");
  assert.ok(Array.isArray(seed.jobs) && seed.jobs.length > 0, "Seed returned no real conversion jobs");
  const sampleId = seed.jobs[0].id;
  assert.ok(typeof sampleId === "string" && sampleId, "Sample job has no ID");
  diagnostics.jobIds = seed.jobs.map((job) => job.id).filter((id) => typeof id === "string");
  diagnostics.stage = "sample-queue";
  await queueCard(page, sampleId);
  diagnostics.stage = "sample-conversion";
  const sampleJobs = [];
  for (const { id } of seed.jobs) {
    const job = await terminalJob(context, id, "Synthetic sample");
    sampleJobs.push({ id, status: job.status });
  }
  await page.reload();
  diagnostics.stage = "sample-result";
  const sampleCard = await queueCard(page, sampleId);
  await sampleCard.getByTestId(`job-status-${sampleJobs[0].status}`).waitFor({ state: "visible" });

  diagnostics.stage = "upload-form";
  await page.goto(`${BASE}/upload`);
  await dismissTour(page);
  const details = page.getByTestId("button-toggle-details");
  await details.waitFor({ state: "visible" });
  assert.equal(await details.getAttribute("aria-expanded"), "false", "Advanced conversion details must start collapsed");
  assert.equal(await page.getByTestId("select-priority").isVisible(), false, "Advanced controls are visible by default");
  await page.getByTestId("input-file-upload").setInputFiles({
    name: "synthetic-windows-smoke.qvf",
    mimeType: "application/octet-stream",
    buffer: await syntheticQvf(),
  });
  await page.getByTestId("file-item-0").waitFor({ state: "visible" });
  diagnostics.stage = "upload-submission";
  const uploadResponse = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/upload" && r.request().method() === "POST");
  await page.getByTestId("button-start-upload").click();
  const uploaded = await jsonFrom(await uploadResponse, "Qlik UI upload");
  assert.ok(typeof uploaded.id === "string" && uploaded.id, "Upload endpoint returned no real job ID");
  assert.equal(uploaded.sourceFileName, "synthetic-windows-smoke.qvf", "Upload job does not belong to synthetic QVF");
  diagnostics.jobIds.push(uploaded.id);
  diagnostics.stage = "uploaded-queue";
  await page.getByTestId("toast-action-view-queue").click();
  await queueCard(page, uploaded.id);
  diagnostics.stage = "uploaded-conversion";
  const job = await terminalJob(context, uploaded.id, "Uploaded QVF");
  assert.notEqual(job.isSampleData, true, "Uploaded job must not be seed data");
  await page.reload();
  diagnostics.stage = "uploaded-result";
  const uploadedCard = await queueCard(page, uploaded.id);
  await uploadedCard.getByTestId(`job-status-${job.status}`).waitFor({ state: "visible" });
  await uploadedCard.click();
  await page.getByRole("dialog", { name: /Conversion Report/i }).waitFor({ state: "visible" });
  await context.storageState({ path: stateFile });
  return { workspaceId, userId, sampleJobs, uploadedJob: { id: uploaded.id, status: job.status } };
}

async function resume(page, context, previous, packageInfo, diagnostics) {
  diagnostics.stage = "resume-job-check";
  const workspaceId = await desktopWorkspace(context, packageInfo);
  assert.equal(workspaceId, previous.workspaceId, "Package replacement changed the workspace");
  const userId = await authenticatedUserId(context);
  assert.equal(userId, previous.userId, "Package replacement changed the authenticated user");
  const id = previous.uploadedJob?.id;
  assert.ok(typeof id === "string" && id, "Fresh phase did not save uploaded job identity");
  diagnostics.jobIds = [id];
  const job = await jobFromServer(context, id);
  assert.equal(job.id, id, "Retained job identity mismatch");
  assert.equal(job.sourceFileName, "synthetic-windows-smoke.qvf", "Retained job is not the browser-uploaded QVF");
  assert.ok(TERMINAL.has(job.status) && job.conversionReport, "Uploaded conversion or its report was not retained");
  diagnostics.stage = "resume-button";
  await page.goto(`${BASE}/command-center`);
  await dismissTour(page);
  await page.getByTestId("returning-conversion").waitFor({ state: "visible", timeout: 30000 });
  const button = page.getByTestId("button-return-last-conversion");
  await button.waitFor({ state: "visible" });
  await button.click();
  diagnostics.stage = "resume-queue";
  const card = await queueCard(page, id);
  await card.getByTestId(`job-status-${job.status}`).waitFor({ state: "visible" });
  await card.click();
  await page.getByRole("dialog", { name: /Conversion Report/i }).waitFor({ state: "visible" });
  return { workspaceId, userId, uploadedJob: { id, status: job.status }, resumedJobId: id };
}

function safeError(error) {
  // Do not write Playwright's call log, request URL, headers, or a signed
  // local-upload URL into release evidence (or the CI console).
  const firstLine = String(error instanceof Error ? error.message : error).split(/\r?\n/, 1)[0];
  return firstLine.replace(/https?:\/\/[^\s"'<>]+/gi, "[URL redacted]").slice(0, 400);
}

async function failureEvidence(page, context, diagnostics, options) {
  const evidence = { stage: diagnostics.stage };
  if (page && !page.isClosed()) {
    try {
      evidence.pathname = new URL(page.url()).pathname; // deliberately no query or URL
      evidence.visibleJobCardIds = await page.locator('[data-testid^="job-card-"]:visible').evaluateAll(
        (elements) => elements.slice(0, 30).map((element) => element.getAttribute("data-testid").slice("job-card-".length)),
      );
    } catch {
      evidence.pageInspection = "unavailable";
    }
    if (options.evidenceDir) {
      try {
        await mkdir(options.evidenceDir, { recursive: true });
        const filename = `browser-${options.phase}-failure.png`;
        await page.screenshot({ path: path.join(options.evidenceDir, filename), timeout: 10000 });
        evidence.screenshot = filename;
      } catch {
        evidence.screenshot = "unavailable";
      }
    }
  }
  // Only look up identities produced by THIS run's synthetic input. No job
  // payloads, conversion reports, auth details, cookies, or request traces.
  evidence.syntheticJobs = [];
  if (context) {
    for (const id of diagnostics.jobIds.slice(0, 10)) {
      try {
        const response = await context.request.get(`${BASE}/api/jobs/${encodeURIComponent(id)}`, { timeout: 5000 });
        if (!response.ok()) {
          evidence.syntheticJobs.push({ id, httpStatus: response.status() });
        } else {
          const job = await response.json();
          evidence.syntheticJobs.push({ id, status: job.status, hasReport: Boolean(job.conversionReport) });
        }
      } catch {
        evidence.syntheticJobs.push({ id, lookup: "unavailable" });
      }
    }
  }
  return evidence;
}

async function main() {
  const options = argumentsFor(process.argv.slice(2));
  assert.equal(process.platform, "win32", "Real browser smoke must run on Windows; no local verification claimed");
  let browser;
  let page;
  let context;
  const diagnostics = { stage: "prelaunch", jobIds: [] };
  let result = { phase: options.phase, status: "failed" };
  try {
    const packageInfo = await packageRelease(options.releaseFile);
    result.package = packageInfo;
    const prior = options.phase === "resume" ? JSON.parse(await readFile(options.stateFile, "utf8")) : null;
    if (options.phase === "fresh") {
      try {
        await readFile(options.stateFile);
        throw new Error("Fresh state file already exists; use a new runner temporary path");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      await mkdir(path.dirname(options.stateFile), { recursive: true });
    } else {
      assert.equal(prior.phase, "fresh", "Resume requires this browser smoke's fresh state");
      assert.equal(prior.status, "passed", "Fresh browser smoke did not pass");
      assert.ok(prior.uploadedJob?.id, "Fresh phase missing uploaded job ID");
      assert.ok(typeof prior.userId === "string" && prior.userId, "Fresh phase missing authenticated user ID");
      assert.ok(prior.package && typeof prior.package.revision === "string", "Fresh phase missing package release identity");
      assert.equal(isNewerVersion(packageInfo.version, prior.package.version), true, "Replacement package version must be newer than fresh package version");
      assert.notEqual(packageInfo.revision, prior.package.revision, "Replacement package revision must differ from fresh package revision");
    }
    const launched = await launchInstalledChromium();
    browser = launched.browser;
    context = await browser.newContext({
      ...(options.phase === "resume" ? { storageState: `${options.stateFile}.storage.json` } : {}),
    });
    page = await context.newPage();
    page.setDefaultTimeout(30000);
    const details = options.phase === "fresh"
      ? await fresh(page, context, `${options.stateFile}.storage.json`, packageInfo, diagnostics)
      : await resume(page, context, prior, packageInfo, diagnostics);
    if (options.evidenceDir) {
      await mkdir(options.evidenceDir, { recursive: true });
      await page.screenshot({ path: path.join(options.evidenceDir, `browser-${options.phase}.png`) });
    }
    result = { phase: options.phase, status: "passed", package: packageInfo, browserChannel: launched.channel, ...details };
  } catch (error) {
    result.error = safeError(error);
    result.failureEvidence = await failureEvidence(page, context, diagnostics, options);
    throw error;
  } finally {
    await browser?.close();
    await mkdir(path.dirname(options.resultFile), { recursive: true });
    await writeFile(options.resultFile, JSON.stringify(result, null, 2) + "\n");
    if (options.phase === "fresh") {
      await writeFile(options.stateFile, JSON.stringify(result, null, 2) + "\n");
    }
  }
}

main().catch((error) => {
  console.error(`Windows browser smoke failed: ${safeError(error)}`);
  process.exitCode = 1;
});
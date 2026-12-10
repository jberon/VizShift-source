import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { scanFolder } from "./scanner";

describe("watcher / scanFolder", () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "wf-"));
    mkdirSync(join(root, "sub"));
    writeFileSync(join(root, "Sales.qvd"), "x");
    writeFileSync(join(root, "ignore.txt"), "x");
    writeFileSync(join(root, "sub", "Inventory.QVF"), "x");
    writeFileSync(join(root, "fresh.qvd"), "x");
    // Force the first three files to be 60s old, leave fresh.qvd at "now"
    const stale = (Date.now() - 60_000) / 1000;
    utimesSync(join(root, "Sales.qvd"), stale, stale);
    utimesSync(join(root, "sub", "Inventory.QVF"), stale, stale);
  });
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("finds matching files recursively, case-insensitive on extension", async () => {
    const files = await scanFolder(root, ["qvd", "qvw", "qvf"], 5_000);
    const names = files.map((f) => f.fileName).sort();
    expect(names).toContain("Sales.qvd");
    expect(names).toContain("Inventory.QVF");
    expect(names).not.toContain("ignore.txt");
  });

  it("skips files younger than minAgeMs", async () => {
    const files = await scanFolder(root, ["qvd", "qvw", "qvf"], 30_000);
    const names = files.map((f) => f.fileName);
    expect(names).not.toContain("fresh.qvd");
  });

  it("returns empty for nonexistent folder", async () => {
    const files = await scanFolder(join(root, "nope"), ["qvd"], 0);
    expect(files).toEqual([]);
  });

  it("each candidate carries the original folder root", async () => {
    const files = await scanFolder(root, ["qvd", "qvf"], 5_000);
    for (const f of files) expect(f.folderPath).toBe(root);
  });
});

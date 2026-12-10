// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as path from "path";

const source = (file: string) => fs.readFileSync(path.resolve(__dirname, file), "utf8");

describe("one-click supporting surfaces", () => {
  it("keeps advanced upload metadata collapsed by default without changing defaults", () => {
    const upload = source("Upload.tsx");
    expect(upload).toContain('useState(false)');
    expect(upload).toContain("Advanced conversion details");
    expect(upload).toContain('useState<"critical" | "high" | "normal" | "low">("normal")');
    expect(upload).toContain("useState(true)");
  });

  it("does not make an unavailable Windows package actionable", () => {
    const setup = source("LocalSetup.tsx");
    expect(setup).toContain('disabled={!windowsAvailable}');
    expect(setup).toContain('windowsDownload?.available && !windowsDownloadLoading && !windowsDownloadError');
    expect(setup).toContain('handleDownloadClick("windows")');
    expect(setup).toContain('intent === "windows" ? "/api/download/windows" : "/api/download/source"');
    expect(setup).toContain("Developer / IT source download");
  });

  it("disables only the source ZIP affordance when desktop status positively identifies a packaged app", () => {
    const setup = source("LocalSetup.tsx");
    expect(setup).toContain('import { useDesktopStatus } from "@/hooks/useDesktopStatus"');
    expect(setup).toContain("const { data: desktop } = useDesktopStatus(true);");
    expect(setup).toContain('disabled={Boolean(desktop)}');
    expect(setup).toContain("Get the Developer / IT source ZIP from the original download site.");
  });
});
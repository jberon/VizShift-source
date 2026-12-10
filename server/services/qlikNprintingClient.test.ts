import { describe, it, expect, vi } from "vitest";
import { fetchNprintingScripts } from "./qlikNprintingClient";

describe("fetchNprintingScripts", () => {
  it("requires baseUrl and apiKey", async () => {
    await expect(
      fetchNprintingScripts({ baseUrl: "", apiKey: "x" }),
    ).rejects.toThrow(/base URL/);
    await expect(
      fetchNprintingScripts({ baseUrl: "https://np", apiKey: "" }),
    ).rejects.toThrow(/API key/);
  });

  it("dedupes app ids and returns one script per app", async () => {
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes("/connections")) {
        return {
          statusCode: 200,
          bodyText: async () => "",
          bodyJson: async () => ({
            data: [
              { id: "c1", sourceAppId: "appA" },
              { id: "c2", sourceAppId: "appA" },
              { id: "c3", sourceAppId: "appB" },
            ],
          }),
        };
      }
      if (url.includes("appA")) {
        return {
          statusCode: 200,
          bodyText: async () => "",
          bodyJson: async () => ({ script: "LOAD A;" }),
        };
      }
      return {
        statusCode: 200,
        bodyText: async () => "",
        bodyJson: async () => "LOAD B;",
      };
    });
    const out = await fetchNprintingScripts(
      { baseUrl: "https://np.local", apiKey: "k" },
      { fetcher },
    );
    expect(out.map((o) => o.jobId).sort()).toEqual(["appA", "appB"]);
    expect(out.find((o) => o.jobId === "appA")?.loadScript).toBe("LOAD A;");
    expect(out.find((o) => o.jobId === "appB")?.loadScript).toBe("LOAD B;");
  });

  it("throws when connections fetch returns non-2xx", async () => {
    const fetcher = vi.fn(async () => ({
      statusCode: 401,
      bodyText: async () => "denied",
      bodyJson: async () => null,
    }));
    await expect(
      fetchNprintingScripts(
        { baseUrl: "https://np", apiKey: "k" },
        { fetcher },
      ),
    ).rejects.toThrow(/401/);
  });

  it("skips per-app script fetches that fail without aborting the whole import", async () => {
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes("/connections")) {
        return {
          statusCode: 200,
          bodyText: async () => "",
          bodyJson: async () => [
            { sourceAppId: "good" },
            { sourceAppId: "bad" },
          ],
        };
      }
      if (url.includes("bad")) {
        return { statusCode: 500, bodyText: async () => "boom", bodyJson: async () => null };
      }
      return {
        statusCode: 200,
        bodyText: async () => "",
        bodyJson: async () => ({ loadScript: "LOAD GOOD;" }),
      };
    });
    const out = await fetchNprintingScripts(
      { baseUrl: "https://np", apiKey: "k" },
      { fetcher },
    );
    expect(out).toHaveLength(1);
    expect(out[0].jobId).toBe("good");
  });

  it("rejects an unrecognized payload shape", async () => {
    const fetcher = vi.fn(async () => ({
      statusCode: 200,
      bodyText: async () => "",
      bodyJson: async () => ({ foo: "bar" }),
    }));
    await expect(
      fetchNprintingScripts(
        { baseUrl: "https://np", apiKey: "k" },
        { fetcher },
      ),
    ).rejects.toThrow(/unrecognized/);
  });
});

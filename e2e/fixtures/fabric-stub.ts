/**
 * In-process stub of the Microsoft Fabric REST surface for e2e specs
 * (Task #488). The app server child is pointed here via the dev-only
 * FABRIC_API_TEST_BASE seam (ignored in production builds), so the REAL
 * fabricApi client — URL building, LRO/Location trust checks, error
 * classification — runs against this HTTP listener over real sockets.
 *
 * Response shapes mirror the documented Fabric API exactly as the
 * journey integration suite's simulator does (that suite is the shape
 * reference; this stub keeps only what the browser flows need).
 *
 * Scenario selection is keyed off the WORKSPACE ID the spec configures:
 *  - HAPPY_WS:  everything works; runs complete on first status read.
 *  - VIEWER_WS: item list works (Viewer can read) but create → 403
 *               InsufficientPrivileges — the M-1 wrong-role drill.
 *  - DROP_WS:   create REACHES Fabric (item exists) but the response
 *               socket dies — the M-5 lost-outcome drill.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

export const HAPPY_WS = "11111111-2222-3333-4444-555555555501";
export const VIEWER_WS = "11111111-2222-3333-4444-555555555502";
export const DROP_WS = "11111111-2222-3333-4444-555555555503";

interface StubItem {
  id: string;
  workspaceId: string;
  displayName: string;
  content: unknown;
}

export interface FabricStub {
  url: string;
  /** All items ever created, keyed by item id. */
  items: Map<string, StubItem>;
  /** Create POSTs that reached the stub, keyed by workspace id. */
  createCalls: Map<string, number>;
  close(): Promise<void>;
}

export async function startFabricStub(): Promise<FabricStub> {
  const items = new Map<string, StubItem>();
  const jobs = new Map<string, { itemId: string }>();
  const createCalls = new Map<string, number>();
  let seq = 0;
  let stubUrl = "";

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname;
      const method = (req.method ?? "GET").toUpperCase();
      const json = (status: number, body?: unknown, headers?: Record<string, string>) => {
        res.writeHead(status, { "Content-Type": "application/json", ...(headers ?? {}) });
        res.end(body === undefined ? "" : JSON.stringify(body));
      };

      // Create Copy job item (direct 201; LRO creates are covered by the
      // journey suite — the e2e keeps the response mode Microsoft uses
      // most often for this endpoint).
      let m = path.match(/^\/v1\/workspaces\/([^/]+)\/copyJobs$/);
      if (method === "POST" && m) {
        const ws = m[1];
        createCalls.set(ws, (createCalls.get(ws) ?? 0) + 1);
        if (ws === VIEWER_WS) {
          return json(403, {
            errorCode: "InsufficientPrivileges",
            message: "The caller does not have Contributor permission on the workspace",
          });
        }
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as {
          displayName?: string;
          definition?: { parts?: Array<{ path?: string; payload?: string }> };
        };
        const part = body.definition?.parts?.find((p) => p.path === "copyjob-content.json");
        const content = part?.payload
          ? JSON.parse(Buffer.from(part.payload, "base64").toString("utf8"))
          : null;
        const id = `stub-item-${++seq}`;
        items.set(id, { id, workspaceId: ws, displayName: body.displayName ?? "(unnamed)", content });
        if (ws === DROP_WS) {
          // The POST reached Fabric and the item EXISTS — the answer is lost.
          req.socket.destroy();
          return;
        }
        return json(201, { id });
      }

      // Workspace item list — serves both the access-check probe (no type
      // filter) and the adopt-by-name lookup (?type=CopyJob). Single page.
      m = path.match(/^\/v1\/workspaces\/([^/]+)\/items$/);
      if (method === "GET" && m) {
        const ws = m[1];
        const value = Array.from(items.values())
          .filter((i) => i.workspaceId === ws)
          .map((i) => ({ id: i.id, displayName: i.displayName, type: "CopyJob" }));
        return json(200, { value });
      }

      // Run on demand → 202 + Location on THIS origin (exercises the
      // trusted-URL override in the seam).
      m = path.match(/^\/v1\/workspaces\/([^/]+)\/items\/([^/]+)\/jobs\/instances$/);
      if (method === "POST" && m) {
        if (!items.has(m[2])) {
          return json(404, { errorCode: "ItemNotFound", message: "item not found" });
        }
        const ji = `stub-ji-${++seq}`;
        jobs.set(ji, { itemId: m[2] });
        return json(202, undefined, {
          Location: `${stubUrl}/v1/workspaces/${m[1]}/items/${m[2]}/jobs/instances/${ji}`,
        });
      }

      // Job instance status — Completed on first read.
      m = path.match(/^\/v1\/workspaces\/([^/]+)\/items\/([^/]+)\/jobs\/instances\/([^/]+)$/);
      if (method === "GET" && m) {
        const job = jobs.get(m[3]);
        if (!job) return json(404, { errorCode: "JobInstanceNotFound", message: "unknown job instance" });
        return json(200, {
          id: m[3],
          itemId: job.itemId,
          jobType: "Execute",
          status: "Completed",
          startTimeUtc: "2026-08-22T01:00:00Z",
          endTimeUtc: "2026-08-22T01:09:00Z",
        });
      }

      // Definition read-back — returns exactly what the create uploaded,
      // so the binding tri-state lands on "still empty" (definition_minimal).
      m = path.match(/^\/v1\/workspaces\/([^/]+)\/copyJobs\/([^/]+)\/getDefinition$/);
      if (method === "POST" && m) {
        const item = items.get(m[2]);
        if (!item) return json(404, { errorCode: "ItemNotFound", message: "item not found" });
        return json(200, {
          definition: {
            parts: [
              {
                path: "copyjob-content.json",
                payload: Buffer.from(JSON.stringify(item.content), "utf8").toString("base64"),
                payloadType: "InlineBase64",
              },
            ],
          },
        });
      }

      return json(404, { errorCode: "RouteNotFound", message: `${method} ${path}` });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  stubUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url: stubUrl,
    items,
    createCalls,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  };
}

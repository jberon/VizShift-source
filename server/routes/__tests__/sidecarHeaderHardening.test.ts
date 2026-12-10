/**
 * Task #116: per-route harness for the two sidecar-token routes
 * (`postprocess.ts`, `visualFidelity.ts`) verifying that the
 * payload-header reads (`Authorization`, `Content-Length`) survive
 * a bare `{ body }` request object.
 *
 * Pre-#116 these routes called `req.get("authorization")` and
 * `req.get("content-length")` directly, which would TypeError on a
 * partial request and surface as an opaque 500. Both reads now route
 * through the guarded helpers in `server/lib/serviceTokenAuth.ts`.
 *
 * The test surface here mirrors `partialReqHardening.test.ts`: extract
 * each route handler, invoke it with a bare request, and assert no
 * 500 escapes and the typed status (401 for missing auth, 400 for a
 * malformed content-length) is what the sidecar receives.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

vi.mock("../../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock("../../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock("../../middleware/scope", () => ({
  requireScope: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock("../../audit/chain", () => ({
  appendAuditLog: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../storage", () => ({
  storage: {
    getPbixPostprocessJob: vi.fn().mockResolvedValue(null),
    getVisualFidelityJob: vi.fn().mockResolvedValue(null),
    getConversionJob: vi.fn().mockResolvedValue(null),
    listVisualBaselinesForJob: vi.fn().mockResolvedValue([]),
    claimNextPendingPbixPostprocessJob: vi.fn().mockResolvedValue(null),
    claimNextPendingVisualFidelityJob: vi.fn().mockResolvedValue(null),
    recordPbixPostprocessResult: vi.fn().mockResolvedValue(null),
    recordPbixPostprocessValidatedPath: vi.fn().mockResolvedValue(null),
  },
}));

vi.mock("../../storage-adapter", () => ({
  getStorageAdapter: () => ({
    putBuffer: vi.fn(),
    readObject: vi.fn(),
  }),
}));

vi.mock("../../conversion", () => ({
  generatePBIXFile: vi.fn().mockResolvedValue(Buffer.from("")),
}));

vi.mock("../../services/postprocessLogRedaction", () => ({
  redactPostprocessLog: (s: unknown) => s,
  redactPostprocessDetails: (s: unknown) => s,
}));

vi.mock("../../services/visualDiff", () => ({
  diffPngBuffers: vi.fn(),
}));

vi.mock("../../services/visualFidelitySettings", () => ({
  loadVisualFidelityThreshold: vi.fn().mockResolvedValue(0.95),
  loadVisualFidelityThresholdMeta: vi.fn().mockResolvedValue({}),
  saveVisualFidelityThreshold: vi.fn().mockResolvedValue(undefined),
  clearVisualFidelityThreshold: vi.fn().mockResolvedValue(undefined),
}));

import { registerPostprocessRoutes } from "../postprocess";
import { registerVisualFidelityRoutes } from "../visualFidelity";

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  res.setHeader = vi.fn().mockReturnValue(res);
  res.end = vi.fn();
  res.headersSent = false;
  return res as Response;
}

function extractHandlers(register: (app: any) => void): Record<string, Function> {
  const routes: Record<string, Function> = {};
  const app: any = {};
  for (const method of ["get", "post", "put", "patch", "delete"]) {
    app[method] = vi.fn((...args: any[]) => {
      const path = args[0] as string;
      const handler = args[args.length - 1] as Function;
      routes[`${method.toUpperCase()} ${path}`] = handler;
    });
  }
  register(app);
  return routes;
}

const TOKEN = "T".repeat(48);

const bareReq = (extra: Partial<Request> = {}) =>
  ({ body: {}, ...extra } as unknown as Request);

const reqWith = (
  headers: Record<string, string | undefined>,
  extra: Partial<Request> = {},
) =>
  ({
    body: {},
    query: {},
    params: {},
    get: (n: string) => headers[n.toLowerCase()],
    ...extra,
  } as unknown as Request);

describe("Task #116: sidecar-token routes survive partial / malformed payload headers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.POSTPROCESS_SERVICE_TOKEN = TOKEN;
    process.env.VISUAL_FIDELITY_SERVICE_TOKEN = TOKEN;
  });

  // ── postprocess.ts ──────────────────────────────────────────────
  const ppHandlers = extractHandlers(registerPostprocessRoutes);

  const ppCases: { label: string; path: string }[] = [
    { label: "POST /api/postprocess/jobs/claim", path: "POST /api/postprocess/jobs/claim" },
    { label: "POST /api/postprocess/jobs/:id/pbix", path: "POST /api/postprocess/jobs/:id/pbix" },
    { label: "POST /api/postprocess/jobs/:id/result", path: "POST /api/postprocess/jobs/:id/result" },
    {
      label: "POST /api/postprocess/jobs/:id/validated-pbix",
      path: "POST /api/postprocess/jobs/:id/validated-pbix",
    },
  ];

  it.each(ppCases)("$label returns 401 (not 500) on a bare request without .get", async ({ path }) => {
    const handler = ppHandlers[path];
    expect(handler).toBeDefined();
    const res = createMockRes();
    await expect(handler(bareReq(), res)).resolves.not.toThrow();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.status).not.toHaveBeenCalledWith(500);
  });

  it("POST /api/postprocess/jobs/:id/validated-pbix returns 400 on malformed Content-Length", async () => {
    const handler = ppHandlers["POST /api/postprocess/jobs/:id/validated-pbix"];
    const { storage } = await import("../../storage");
    (storage.getPbixPostprocessJob as any).mockResolvedValue({
      id: "pp-1",
      jobId: "j-1",
      workerId: "w-1",
    });
    const req = reqWith(
      { authorization: `Bearer ${TOKEN}`, "content-length": "not-a-number" },
      { query: { workerId: "w-1" }, params: { id: "pp-1" } },
    );
    const res = createMockRes();
    await expect(handler(req, res)).resolves.not.toThrow();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "INVALID_CONTENT_LENGTH" }),
    );
  });

  // ── visualFidelity.ts ───────────────────────────────────────────
  const vfHandlers = extractHandlers(registerVisualFidelityRoutes);

  const vfCases: { label: string; path: string }[] = [
    { label: "POST /api/visual-fidelity/jobs/claim", path: "POST /api/visual-fidelity/jobs/claim" },
    { label: "POST /api/visual-fidelity/jobs/:id/pbix", path: "POST /api/visual-fidelity/jobs/:id/pbix" },
    { label: "POST /api/visual-fidelity/jobs/:id/page", path: "POST /api/visual-fidelity/jobs/:id/page" },
    { label: "POST /api/visual-fidelity/jobs/:id/result", path: "POST /api/visual-fidelity/jobs/:id/result" },
  ];

  it.each(vfCases)("$label returns 401 (not 500) on a bare request without .get", async ({ path }) => {
    const handler = vfHandlers[path];
    expect(handler).toBeDefined();
    const res = createMockRes();
    await expect(handler(bareReq(), res)).resolves.not.toThrow();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.status).not.toHaveBeenCalledWith(500);
  });

  it("POST /api/visual-fidelity/jobs/:id/page returns 400 on malformed Content-Length", async () => {
    const handler = vfHandlers["POST /api/visual-fidelity/jobs/:id/page"];
    const { storage } = await import("../../storage");
    (storage.getVisualFidelityJob as any).mockResolvedValue({
      id: "vf-1",
      jobId: "j-1",
      workerId: "w-1",
    });
    const req = reqWith(
      { authorization: `Bearer ${TOKEN}`, "content-length": "not-a-number" },
      {
        query: { workerId: "w-1", pageName: "Sheet1" },
        params: { id: "vf-1" },
      },
    );
    const res = createMockRes();
    await expect(handler(req, res)).resolves.not.toThrow();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "INVALID_CONTENT_LENGTH" }),
    );
  });
});

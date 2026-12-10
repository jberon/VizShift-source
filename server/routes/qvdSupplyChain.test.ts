import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Task #400 — route wiring: auth gate present, pagination clamped to the
 * route's ceiling, filter params bounded and normalized before they reach
 * the service.
 */

vi.mock("../middleware/auth", () => ({
  requireAuth: vi.fn((_req: any, _res: any, next: any) => next()),
}));

vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: any) => fn,
}));

vi.mock("../services/qvdSupplyChain", () => ({
  buildQvdSupplyChain: vi.fn(),
}));

import { registerQvdSupplyChainRoutes } from "./qvdSupplyChain";
import { buildQvdSupplyChain } from "../services/qvdSupplyChain";
import { requireAuth } from "../middleware/auth";

const mockBuild = vi.mocked(buildQvdSupplyChain);

function extractHandler() {
  const routes: Record<string, any[]> = {};
  const app = {
    get: (path: string, ...handlers: any[]) => {
      routes[path] = handlers;
    },
  } as any;
  registerQvdSupplyChainRoutes(app);
  const chain = routes["/api/qvd-supply-chain"];
  expect(chain).toBeDefined();
  // Auth middleware must be first in the chain.
  expect(chain[0]).toBe(requireAuth);
  return chain[chain.length - 1] as (req: any, res: any) => Promise<void>;
}

function fakeRes() {
  return { json: vi.fn() } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockBuild.mockResolvedValue({ ok: true } as any);
});

describe("GET /api/qvd-supply-chain", () => {
  it("applies defaults and passes null filters when absent", async () => {
    const handler = extractHandler();
    const res = fakeRes();
    await handler({ query: {} }, res);
    expect(mockBuild).toHaveBeenCalledWith({
      limit: 25,
      offset: 0,
      file: null,
      pattern: null,
    });
    expect(res.json).toHaveBeenCalledWith({ ok: true });
  });

  it("clamps limit to the 100 ceiling and floors negative offsets", async () => {
    const handler = extractHandler();
    await handler({ query: { limit: "999", offset: "-5" } }, fakeRes());
    expect(mockBuild).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 100, offset: 0 }),
    );
  });

  it("bounds filter length, trims, and rejects non-string params", async () => {
    const handler = extractHandler();
    await handler(
      {
        query: {
          file: `  ${"x".repeat(600)}  `,
          pattern: ["a", "b"], // ?pattern=a&pattern=b → array → ignored
        },
      },
      fakeRes(),
    );
    const args = mockBuild.mock.calls[0][0];
    expect(args.file).toHaveLength(512);
    expect(args.pattern).toBeNull();
  });

  it("treats empty/whitespace filters as absent", async () => {
    const handler = extractHandler();
    await handler({ query: { file: "   ", pattern: "" } }, fakeRes());
    expect(mockBuild).toHaveBeenCalledWith(
      expect.objectContaining({ file: null, pattern: null }),
    );
  });
});

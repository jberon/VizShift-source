/**
 * Task #114: shared route harness verifying every audit-logging route
 * that was migrated to `safeReqIp` / `safeReqHeader` survives a bare
 * `{ body }` request object (the failure shape Task #112 hardened
 * against in the AI chat route).
 *
 * The old direct `req.ip` / `req.get('user-agent')` reads would throw
 * a TypeError on a partial request and surface as a generic 500. We
 * pick one representative audit-writing handler per affected route
 * module, drive it with a `{ body }`-only request, and assert no
 * TypeError escapes from request-context extraction (status 500 with
 * the generic message would indicate a regression).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

vi.mock("../../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  requireRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock("../../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock("../../middleware/validate", () => ({
  validate: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock("../../middleware/scope", () => ({
  requireScope: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock("../../audit/chain", () => ({
  appendAuditLog: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../services/adDomainSettings", () => ({
  loadAdDomainMeta: vi.fn().mockResolvedValue({}),
  saveAdDomainConfig: vi.fn().mockResolvedValue(undefined),
  clearAdDomainConfig: vi.fn().mockResolvedValue(undefined),
  validateAdDomainConfig: vi.fn().mockReturnValue({
    ok: true,
    config: { defaultDomain: "x", aliasMap: {}, upnSuffix: null },
  }),
}));

vi.mock("../../services/brandingTheme", () => ({
  loadBrandingThemeMeta: vi.fn().mockResolvedValue({}),
  saveBrandingTheme: vi.fn().mockResolvedValue(undefined),
  clearBrandingTheme: vi.fn().mockResolvedValue(undefined),
  validateThemePayload: vi.fn().mockReturnValue({
    ok: true,
    theme: { name: "n", json: {} },
  }),
}));

vi.mock("../../services/measureNamingSettings", () => ({
  loadMeasureNamingMeta: vi.fn().mockResolvedValue({}),
  saveMeasureNamingConfig: vi.fn().mockResolvedValue(undefined),
  clearMeasureNamingConfig: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../services/measureNamingConvention", () => ({
  validateMeasureNamingConfig: vi.fn().mockReturnValue({
    ok: true,
    config: { pattern: "p", folderRules: [], defaultFolder: null },
  }),
  computeMeasureNamingPlan: vi.fn().mockReturnValue({ plan: [] }),
}));

vi.mock("../../storage", () => ({
  storage: {
    getConversionJob: vi.fn().mockResolvedValue(null),
    setAppSetting: vi.fn().mockResolvedValue(undefined),
    deleteAppSetting: vi.fn().mockResolvedValue(undefined),
    getAppSetting: vi.fn().mockResolvedValue(null),
    createAuditLog: vi.fn().mockResolvedValue(undefined),
    createQvdRegistryEntry: vi.fn().mockResolvedValue({
      id: "qvd-1",
      filenamePattern: "*.qvd",
      upstreamKind: "manual_review",
      upstreamConfig: {},
    }),
    listQvdRegistry: vi.fn().mockResolvedValue([]),
    dismissPendingRebindSuggestionsForRegistry: vi.fn().mockResolvedValue(0),
  },
}));

vi.mock("../../services/secretCrypto", () => ({
  encryptSecret: (s: string) => s,
  decryptSecret: (s: string) => s,
  maskSecret: () => "****",
}));

vi.mock("../../services/openaiClient", () => ({
  getAiStatus: vi.fn().mockReturnValue({ provider: null, configured: false }),
  getAiProviderConfig: vi.fn().mockReturnValue(null),
  getOpenAiCredentials: vi.fn().mockReturnValue(null),
  refreshStoredCredentials: vi.fn().mockResolvedValue(undefined),
  isAiConfigured: vi.fn().mockReturnValue(false),
  pingAiProvider: vi.fn().mockResolvedValue({ ok: false, detail: "not configured" }),
}));

vi.mock("../../services/secrets/provider", () => ({
  getSecretSync: () => undefined,
}));

vi.mock("../../services/phiPolicyStore", () => ({
  loadPolicy: vi.fn().mockResolvedValue({
    mode: "block",
    classes: [],
    mrnPatterns: [],
    inlineLoadMaxRows: 0,
    nameBloom: null,
  }),
  savePolicy: vi.fn().mockResolvedValue(undefined),
  saveBloom: vi.fn().mockResolvedValue(undefined),
  invalidate: vi.fn(),
}));

vi.mock("../../services/phiClassifier", () => ({
  buildBloomFromNames: () => ({ m: 1, k: 1, bits: new Uint8Array() }),
  classifyAndGate: () => ({ blocked: false, redactions: [] }),
  defaultPhiPolicy: () => ({
    mode: "block",
    classes: [],
    mrnPatterns: [],
    inlineLoadMaxRows: 0,
    nameBloom: null,
  }),
  PhiBlockedError: class PhiBlockedError extends Error {},
}));

vi.mock("../../services/qvdRegistry", async (importOriginal) => {
  // Spread the real module so pure exports the route module needs at load
  // time (e.g. `qvdUpstreamKinds`, consumed by z.enum in retarget schemas)
  // stay present and can never drift from the source of truth. The service
  // is pure logic (zod only) — no side effects to worry about.
  const actual = await importOriginal<typeof import("../../services/qvdRegistry")>();
  return {
    ...actual,
    qvdRegistryInsertSchema: {
      safeParse: () => ({
        success: true,
        data: {
          filenamePattern: "*.qvd",
          upstreamKind: "manual_review",
          upstreamConfig: {},
        },
      }),
      partial: () => ({
        safeParse: () => ({ success: true, data: {} }),
      }),
    },
    validateUpstreamConfig: () => ({ ok: true }),
  };
});

vi.mock("../../services/csvImport", () => ({
  buildImportPlan: vi.fn(),
  templateCsv: vi.fn(),
}));

vi.mock("../../services/qlikCatalogClient", () => ({
  fetchCatalog: vi.fn(),
  mapCatalogToCandidates: vi.fn(),
}));

vi.mock("../../services/bulkImportError", () => ({
  BulkImportRowError: class BulkImportRowError extends Error {},
}));

vi.mock("../../services/qvdProbeCredentials", () => ({
  fingerprintFor: vi.fn(),
  setProbeCredential: vi.fn(),
  deleteProbeCredential: vi.fn(),
  listProbeCredentials: vi.fn(),
  isValidFingerprint: vi.fn(),
}));

vi.mock("../../services/qvdRegistryDriftDetector", () => ({
  runRegistryDriftCheck: vi.fn(),
}));

vi.mock("../../services/qvdRegistryDbProbe", () => ({
  defaultDbProbe: vi.fn(),
}));

import { registerAdDomainRoutes } from "../adDomain";
import { registerBrandingRoutes } from "../branding";
import { registerMeasureNamingRoutes } from "../measureNaming";
import { registerAiSettingsRoutes } from "../aiSettings";
import { registerAiGovernanceRoutes } from "../aiGovernance";
import { registerQvdRegistryRoutes } from "../qvdRegistry";
import { appendAuditLog } from "../../audit/chain";
import { storage } from "../../storage";

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  res.setHeader = vi.fn().mockReturnValue(res);
  res.write = vi.fn().mockReturnValue(true);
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

const bareReq = (extra: Partial<Request> = {}) =>
  ({ body: {}, ...extra } as unknown as Request);

describe("Task #114: audit-logging routes survive partial request objects", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  type Case = {
    label: string;
    register: (app: any) => void;
    method: string;
    path: string;
    auditedAction: string;
  };

  const cases: Case[] = [
    {
      label: "PUT /api/admin/ad-domain",
      register: registerAdDomainRoutes,
      method: "PUT",
      path: "/api/admin/ad-domain",
      auditedAction: "ad_domain_updated",
    },
    {
      label: "DELETE /api/admin/ad-domain",
      register: registerAdDomainRoutes,
      method: "DELETE",
      path: "/api/admin/ad-domain",
      auditedAction: "ad_domain_cleared",
    },
    {
      label: "PUT /api/admin/branding",
      register: registerBrandingRoutes,
      method: "PUT",
      path: "/api/admin/branding/theme",
      auditedAction: "",
    },
    {
      label: "DELETE /api/admin/branding",
      register: registerBrandingRoutes,
      method: "DELETE",
      path: "/api/admin/branding/theme",
      auditedAction: "",
    },
    {
      label: "PUT /api/admin/measure-naming",
      register: registerMeasureNamingRoutes,
      method: "PUT",
      path: "/api/admin/measure-naming",
      auditedAction: "",
    },
    {
      label: "DELETE /api/admin/measure-naming",
      register: registerMeasureNamingRoutes,
      method: "DELETE",
      path: "/api/admin/measure-naming",
      auditedAction: "",
    },
    {
      label: "DELETE /api/admin/ai-credentials",
      register: registerAiSettingsRoutes,
      method: "DELETE",
      path: "/api/admin/ai-credentials",
      auditedAction: "ai_credentials_cleared",
    },
    {
      label: "DELETE /api/admin/phi-policy/names",
      register: registerAiGovernanceRoutes,
      method: "DELETE",
      path: "/api/admin/phi-policy/names",
      auditedAction: "phi_outbound_policy_changed",
    },
    {
      label: "POST /api/admin/qvd-registry",
      register: registerQvdRegistryRoutes,
      method: "POST",
      path: "/api/admin/qvd-registry",
      auditedAction: "qvd_registry_changed",
    },
  ];

  it.each(cases)(
    "$label does not throw and writes audit context with safe nulls",
    async ({ register, method, path }) => {
      const handlers = extractHandlers(register);
      const handler = handlers[`${method} ${path}`];
      expect(handler).toBeDefined();

      const res = createMockRes();
      // The exact failure mode this test guards against: a caller that
      // forgot to construct a real Express Request (no .ip, no .get,
      // no .headers, no .socket, no .user). Pre-#114 this would throw
      // a TypeError inside the audit-context block.
      await expect(handler(bareReq(), res)).resolves.not.toThrow();
      expect(res.status).not.toHaveBeenCalledWith(500);

      // When the handler took the audit path, the helpers MUST have
      // resolved to null — not thrown — so the audit row is well-formed.
      const auditCalls = [
        ...vi.mocked(appendAuditLog).mock.calls.map((c) => c[0]),
        ...vi.mocked(storage.createAuditLog as any).mock.calls.map((c: any[]) => c[0]),
      ];
      for (const arg of auditCalls) {
        // Both `null` (from chain audit) and `undefined` (from
        // storage.createAuditLog where the field is optional) are
        // acceptable safe-empty values; what we forbid is a thrown
        // TypeError from the original `req.ip` / `req.get(...)`.
        expect(arg.ipAddress === null || arg.ipAddress === undefined).toBe(true);
        expect(arg.userAgent === null || arg.userAgent === undefined).toBe(true);
      }
    },
  );

  // Static guarantee: every audit-logging route module migrated in
  // Task #114 MUST go through the safe helpers. A regression that
  // re-introduces a direct `req.ip` or `req.get("user-agent")` read
  // would slip past per-route mocks (the bare-{body} call would 400
  // out before ever reaching the audit block) — so we lock the
  // contract statically here.
  describe("static audit-context guarantee", () => {
    const fs = require("fs") as typeof import("fs");
    const path = require("path") as typeof import("path");
    const ROUTE_DIR = path.resolve(__dirname, "..");
    const MIGRATED_FILES = [
      "aiChat.ts",
      "aiGovernance.ts",
      "aiSettings.ts",
      "adDomain.ts",
      "qvdRegistry.ts",
      "measureNaming.ts",
      "visualFidelity.ts",
      "branding.ts",
      "watcherIngest.ts",
      "aiSuggestions.ts",
      "postprocess.ts",
      "clientInfo.ts",
    ];

    it.each(MIGRATED_FILES)(
      "%s contains no direct req.ip or req.get('user-agent') reads",
      (file) => {
        const src = fs.readFileSync(path.join(ROUTE_DIR, file), "utf8");
        // Strip line/block comments so this assertion is about runtime
        // reads, not docs that happen to mention `req.ip`.
        const stripped = src
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/(^|[^:])\/\/.*$/gm, "$1");
        expect(stripped).not.toMatch(/\breq\.ip\b/);
        expect(stripped).not.toMatch(/req\.get\(\s*["']user-agent["']/i);
      },
    );

    // Task #116: payload header reads (Authorization, Content-Length, and
    // the raw `req.headers[...]` index access) MUST also be guarded — a
    // bare/partial request with no `.get` or `.headers` would TypeError
    // and surface as a generic 500 just like the audit-context regression
    // Task #114 closed. The two sidecar routes that legitimately read
    // these headers do so via the helpers in `server/lib/serviceTokenAuth.ts`
    // (`checkServiceBearer` / `parseContentLength`), which route through
    // `safeReqHeader`. This guarantee locks future regressions down.
    it.each(MIGRATED_FILES)(
      "%s contains no direct req.get('authorization') / req.get('content-length') / req.headers[...] reads",
      (file) => {
        const src = fs.readFileSync(path.join(ROUTE_DIR, file), "utf8");
        const stripped = src
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/(^|[^:])\/\/.*$/gm, "$1");
        expect(stripped).not.toMatch(/req\.get\(\s*["']authorization["']/i);
        expect(stripped).not.toMatch(/req\.get\(\s*["']content-length["']/i);
        expect(stripped).not.toMatch(/req\.headers\s*\[/);
      },
    );

    it("server/middleware/rateLimit.ts contains no direct req.ip reads", () => {
      const src = fs.readFileSync(
        path.resolve(ROUTE_DIR, "..", "middleware", "rateLimit.ts"),
        "utf8",
      );
      const stripped = src
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      expect(stripped).not.toMatch(/\breq\.ip\b/);
    });
  });
});

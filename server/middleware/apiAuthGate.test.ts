import { describe, it, expect, beforeEach, afterEach } from "vitest";
import express from "express";
import request from "supertest";

// Mock the auth module so this test stays hermetic (the real one imports the
// MSSQL client + storage + secrets provider at module load). The mock mirrors
// requireAuth's observable contract: authed session -> next(); AUTH_DISABLED /
// PORTAL_ONLY bypass -> next(); otherwise 401. requireAuth's own internals are
// unit-tested in server/middleware/auth.test.ts.
import { vi } from "vitest";
vi.mock("./auth", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    if (typeof req.isAuthenticated === "function" && req.isAuthenticated()) return next();
    if (process.env.AUTH_DISABLED === "true" || process.env.PORTAL_ONLY === "true") return next();
    return res.status(401).json({ error: "Authentication required" });
  },
  // Mirrors the real isAuthBypassed contract minus the sqlite-provider
  // branch (the DB provider is irrelevant to these hermetic tests).
  isAuthBypassed: () =>
    process.env.AUTH_DISABLED === "true" || process.env.PORTAL_ONLY === "true",
  // gate.ts (imported by apiAuthGate.ts) calls this at request time; the
  // hermetic default is "not a local single-user install".
  isLocalSingleUserMode: () => false,
}));

import { apiAuthGate, PUBLIC_API_ALLOWLIST } from "./apiAuthGate";

function makeApp(opts: { authed: boolean; gatePassed?: boolean }) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).isAuthenticated = () => opts.authed;
    if (opts.gatePassed !== undefined) {
      (req as any).session = { gatePassed: opts.gatePassed };
    }
    next();
  });
  app.use(apiAuthGate);
  // Terminal handler: anything that survives the gate reports 200.
  app.use((req, res) => {
    res.status(200).json({ ok: true, path: req.path, method: req.method });
  });
  return app;
}

function send(app: express.Express, method: string, path: string) {
  const m = method.toLowerCase() as "get" | "post" | "put" | "patch" | "delete" | "options";
  return (request(app) as any)[m](path);
}

// Every public/token-authed surface, expressed as concrete requests. This is a
// deliberate second copy of the allowlist so a reviewer diffing this file
// against PUBLIC_API_ALLOWLIST can eyeball that they agree.
const PUBLIC_REQUESTS: Array<{ method: string; path: string }> = [
  { method: "GET", path: "/api/auth/bootstrap-status" },
  { method: "POST", path: "/api/auth/bootstrap" },
  { method: "POST", path: "/api/auth/login" },
  { method: "POST", path: "/api/auth/logout" },
  { method: "GET", path: "/api/auth/sso-providers" },
  { method: "GET", path: "/api/auth/me" },
  // Task #279 — invite token status/accept are public (token IS the credential).
  { method: "GET", path: "/api/invitations/sometoken/status" },
  { method: "POST", path: "/api/invitations/sometoken/accept" },
  { method: "GET", path: "/api/auth/oidc/login" },
  { method: "POST", path: "/api/auth/oidc/callback" },
  { method: "GET", path: "/api/auth/saml/login" },
  { method: "POST", path: "/api/auth/saml/callback" },
  { method: "GET", path: "/api/health" },
  { method: "OPTIONS", path: "/api/health" },
  { method: "GET", path: "/api/portal-status" },
  { method: "GET", path: "/api/config" },
  { method: "GET", path: "/api/ai/status" },
  { method: "GET", path: "/api/gate/status" },
  { method: "POST", path: "/api/gate/unlock" },
  { method: "POST", path: "/api/gate/lock" },
  { method: "POST", path: "/api/uploads/from-watcher" },
  { method: "POST", path: "/api/postprocess/jobs/claim" },
  { method: "POST", path: "/api/postprocess/evaluate/job-123/pbix" },
  { method: "POST", path: "/api/postprocess/jobs/abc123/pbix" },
  { method: "POST", path: "/api/postprocess/jobs/abc123/result" },
  { method: "POST", path: "/api/postprocess/jobs/abc123/validated-pbix" },
  { method: "POST", path: "/api/visual-fidelity/jobs/claim" },
  { method: "POST", path: "/api/visual-fidelity/jobs/abc123/pbix" },
  { method: "POST", path: "/api/visual-fidelity/jobs/abc123/page" },
  { method: "POST", path: "/api/visual-fidelity/jobs/abc123/result" },
  { method: "PUT", path: "/api/s3-uploads/some-signed-token" },
  { method: "PUT", path: "/api/local-uploads/some-signed-token" },
  // Task #532 — share-link resolve endpoints reach the handler anonymously;
  // the handler enforces the share's is_public flag (401 for anonymous
  // callers on non-public shares) so the flag check is the auth boundary.
  { method: "GET", path: "/api/chat/shared/some-share-token" },
  { method: "GET", path: "/api/shared/chat/some-share-token" },
];

// Sensitive / business routes that MUST be gated (401 anonymously). Includes
// the Task #244 targets plus an arbitrary non-existent /api path (fail-closed
// catch-all) and a mutating route.
const GATED_REQUESTS: Array<{ method: string; path: string }> = [
  { method: "GET", path: "/api/chat/conversations" },
  { method: "GET", path: "/api/chat/conversations/abc" },
  { method: "GET", path: "/api/chat/conversations/abc/messages" },
  { method: "GET", path: "/api/chat/insights/predictions" },
  { method: "GET", path: "/api/data-sources" },
  { method: "GET", path: "/api/data-sources/abc" },
  { method: "GET", path: "/api/validation-results/rule-1" },
  { method: "GET", path: "/api/load-scripts" },
  { method: "GET", path: "/api/load-scripts/job/j1" },
  { method: "GET", path: "/api/load-scripts/s1" },
  { method: "GET", path: "/api/data-lineage/j1" },
  { method: "GET", path: "/api/audit-logs" },
  { method: "POST", path: "/api/data-sources" },
  { method: "GET", path: "/api/this-route-does-not-exist" },
  // Task #279 — open self-registration was REMOVED; the old path fails closed.
  { method: "POST", path: "/api/auth/register" },
  // Admin invite surface must stay gated (sibling of the public token routes).
  { method: "GET", path: "/api/admin/invitations" },
  { method: "POST", path: "/api/admin/invitations" },
  { method: "POST", path: "/api/admin/invitations/abc/revoke" },
  // Task #532 — share MANAGEMENT stays session-authed; only the two GET
  // resolve endpoints are public.
  { method: "POST", path: "/api/chat/share" },
  { method: "GET", path: "/api/chat/conversations/abc/shares" },
  { method: "DELETE", path: "/api/chat/shares/abc" },
];

// Look-alikes that must NOT be allowlisted: right path shape, wrong method, or
// an extra path segment. These prove the method-scoping + anchored regexes
// don't accidentally open a sibling authenticated route.
const NEGATIVE_REQUESTS: Array<{ method: string; path: string }> = [
  // by-conversion GETs sit next to the token POSTs but are session-authed.
  { method: "GET", path: "/api/postprocess/jobs/by-conversion/abc" },
  { method: "GET", path: "/api/visual-fidelity/jobs/by-conversion/abc" },
  // Correct token path, wrong method.
  { method: "GET", path: "/api/postprocess/jobs/abc/pbix" },
  { method: "GET", path: "/api/uploads/from-watcher" },
  // Only GET+OPTIONS /api/health are public.
  { method: "POST", path: "/api/health" },
  // Only GET /api/gate/status is public (unlock/lock are POST).
  { method: "GET", path: "/api/gate/unlock" },
  // Signed-upload regexes are anchored to a single token segment.
  { method: "PUT", path: "/api/s3-uploads/tok/extra" },
  // Invite regexes: wrong method / extra segment / missing suffix stay gated.
  { method: "POST", path: "/api/invitations/tok/status" },
  { method: "GET", path: "/api/invitations/tok/accept" },
  { method: "GET", path: "/api/invitations/tok" },
  { method: "GET", path: "/api/invitations/a/b/status" },
  // Share-link regexes: wrong method / extra segment / missing token stay
  // gated (Task #532).
  { method: "POST", path: "/api/chat/shared/tok" },
  { method: "DELETE", path: "/api/shared/chat/tok" },
  { method: "GET", path: "/api/chat/shared/tok/extra" },
  { method: "GET", path: "/api/shared/chat" },
];

const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = ["AUTH_DISABLED", "PORTAL_ONLY", "REPLIT_DEPLOYMENT"];
beforeEach(() => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe("apiAuthGate", () => {
  describe("public allowlist reaches the handler anonymously", () => {
    for (const { method, path } of PUBLIC_REQUESTS) {
      it(`${method} ${path} -> 200 anon`, async () => {
        const res = await send(makeApp({ authed: false }), method, path);
        expect(res.status).toBe(200);
      });
    }
  });

  describe("gated routes are 401 anonymously and 200 authed", () => {
    for (const { method, path } of GATED_REQUESTS) {
      it(`${method} ${path} -> 401 anon`, async () => {
        const res = await send(makeApp({ authed: false }), method, path);
        expect(res.status).toBe(401);
      });
      it(`${method} ${path} -> 200 authed`, async () => {
        const res = await send(makeApp({ authed: true }), method, path);
        expect(res.status).toBe(200);
      });
    }
  });

  describe("look-alike routes are NOT allowlisted (401 anon)", () => {
    for (const { method, path } of NEGATIVE_REQUESTS) {
      it(`${method} ${path} -> 401 anon`, async () => {
        const res = await send(makeApp({ authed: false }), method, path);
        expect(res.status).toBe(401);
      });
    }
  });

  describe("non-/api paths pass through untouched", () => {
    for (const path of ["/login", "/metrics", "/assets/app.js", "/"]) {
      it(`GET ${path} -> 200 anon`, async () => {
        const res = await send(makeApp({ authed: false }), "GET", path);
        expect(res.status).toBe(200);
      });
    }
  });

  describe("case-insensitive routing does not bypass the gate", () => {
    // Express matches routes case-insensitively by default, so an attacker can
    // uppercase a character to dodge a case-sensitive prefix check. The gate
    // lowercases req.path before deciding, so these must behave like their
    // lowercase equivalents.
    it("GET /API/data-sources -> 401 anon (gated route stays fail-closed)", async () => {
      const res = await send(makeApp({ authed: false }), "GET", "/API/data-sources");
      expect(res.status).toBe(401);
    });
    it("GET /Api/data-sources -> 401 anon (mixed case stays fail-closed)", async () => {
      const res = await send(makeApp({ authed: false }), "GET", "/Api/data-sources");
      expect(res.status).toBe(401);
    });
    it("GET /API/health -> 200 anon (public route stays public under any case)", async () => {
      const res = await send(makeApp({ authed: false }), "GET", "/API/health");
      expect(res.status).toBe(200);
    });
    it("PUT /API/s3-uploads/TOKEN -> 200 anon (token regex still matches uppercased path)", async () => {
      const res = await send(makeApp({ authed: false }), "PUT", "/API/s3-uploads/TOKEN");
      expect(res.status).toBe(200);
    });
  });

  it("AUTH_DISABLED bypass lets an anonymous request reach a gated route (dev, no portal markers)", async () => {
    process.env.AUTH_DISABLED = "true";
    const res = await send(makeApp({ authed: false }), "GET", "/api/data-sources");
    expect(res.status).toBe(200);
  });

  describe("shared-portal posture: browsing open, password only for downloads (user decision 2026-08-14)", () => {
    // The shared password guards ONLY the download endpoints (requireGate —
    // pinned by gate.deployment.test.ts and download.test.ts). Every other
    // /api route rides the anonymous-admin bypass so demo visitors browse
    // freely; GATE_LOCKED can therefore only ever originate from a download.
    it("PORTAL_ONLY: anonymous non-download route passes while the gate is locked", async () => {
      process.env.PORTAL_ONLY = "true";
      const res = await send(makeApp({ authed: false }), "GET", "/api/data-sources");
      expect(res.status).toBe(200);
    });

    it("PORTAL_ONLY: mutating and AI surfaces are not gate-walled at this middleware", async () => {
      process.env.PORTAL_ONLY = "true";
      const app = makeApp({ authed: false });
      for (const { method, path } of [
        { method: "POST", path: "/api/upload" },
        { method: "POST", path: "/api/ai/chat" },
        { method: "PUT", path: "/api/admin/settings" },
        { method: "POST", path: "/api/conversion-jobs" },
      ]) {
        const res = await send(app, method, path);
        expect(res.status, `${method} ${path}`).toBe(200);
      }
    });

    it("REPLIT_DEPLOYMENT + AUTH_DISABLED: browsing open on the published portal too", async () => {
      process.env.REPLIT_DEPLOYMENT = "1";
      process.env.AUTH_DISABLED = "true";
      const res = await send(makeApp({ authed: false }), "GET", "/api/data-sources");
      expect(res.status).toBe(200);
    });

    it("shared surface without an auth bypass falls through to requireAuth (enterprise unaffected)", async () => {
      process.env.REPLIT_DEPLOYMENT = "1";
      const res = await send(makeApp({ authed: false }), "GET", "/api/data-sources");
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "Authentication required" });
    });

    it("authenticated session on a shared surface passes", async () => {
      process.env.REPLIT_DEPLOYMENT = "1";
      process.env.AUTH_DISABLED = "true";
      const res = await send(makeApp({ authed: true }), "GET", "/api/data-sources");
      expect(res.status).toBe(200);
    });
  });

  it("PUBLIC_API_ALLOWLIST is exactly the expected set (change = security decision)", () => {
    const normalized = PUBLIC_API_ALLOWLIST.map((e) => ({
      method: e.method,
      match: typeof e.match === "string" ? e.match : `re:${e.match.source}`,
    }));
    expect(normalized).toEqual([
      { method: "GET", match: "/api/auth/bootstrap-status" },
      { method: "POST", match: "/api/auth/bootstrap" },
      { method: "POST", match: "/api/auth/login" },
      { method: "POST", match: "/api/auth/logout" },
      { method: "GET", match: "/api/auth/sso-providers" },
      { method: "GET", match: "/api/auth/me" },
      { method: "GET", match: "re:^\\/api\\/invitations\\/[^/]+\\/status$" },
      { method: "POST", match: "re:^\\/api\\/invitations\\/[^/]+\\/accept$" },
      { method: "*", match: "re:^\\/api\\/auth\\/(oidc|saml)\\/" },
      { method: "GET", match: "/api/health" },
      { method: "OPTIONS", match: "/api/health" },
      { method: "GET", match: "/api/portal-status" },
      { method: "GET", match: "/api/config" },
      { method: "GET", match: "/api/ai/status" },
      { method: "GET", match: "/api/gate/status" },
      { method: "POST", match: "/api/gate/unlock" },
      { method: "POST", match: "/api/gate/lock" },
      { method: "GET", match: "re:^\\/api\\/chat\\/shared\\/[^/]+$" },
      { method: "GET", match: "re:^\\/api\\/shared\\/chat\\/[^/]+$" },
      { method: "POST", match: "/api/uploads/from-watcher" },
      { method: "POST", match: "/api/postprocess/jobs/claim" },
      { method: "POST", match: "re:^\\/api\\/postprocess\\/evaluate\\/[^/]+\\/pbix$" },
      { method: "POST", match: "re:^\\/api\\/postprocess\\/jobs\\/[^/]+\\/(pbix|result|validated-pbix)$" },
      { method: "POST", match: "/api/visual-fidelity/jobs/claim" },
      { method: "POST", match: "re:^\\/api\\/visual-fidelity\\/jobs\\/[^/]+\\/(pbix|page|result)$" },
      { method: "PUT", match: "re:^\\/api\\/s3-uploads\\/[^/]+$" },
      { method: "PUT", match: "re:^\\/api\\/local-uploads\\/[^/]+$" },
    ]);
  });
});

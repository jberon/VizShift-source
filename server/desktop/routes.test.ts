import express from "express";
import request from "supertest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const probes = vi.hoisted(() => ({
  dbOk: true,
  storageOk: true,
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock("../db", () => ({
  ping: () => probes.dbOk ? Promise.resolve() : Promise.reject(new Error("db down")),
}));
vi.mock("../storage-adapter", () => ({
  getStorageAdapter: () => ({
    ping: () => Promise.resolve({ ok: probes.storageOk, detail: "/must-not-leak" }),
  }),
}));
vi.mock("../services/openaiClient", () => ({
  isAiConfigured: () => true,
}));

import { registerDesktopRoutes } from "./routes";

const originalCwd = process.cwd();
let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "vizshift-desktop-status-"));
  writeFileSync(join(root, "release.json"), JSON.stringify({
    version: "3.1.4",
    revision: "build-42",
  }));
  process.chdir(root);
});

afterEach(() => {
  vi.unstubAllEnvs();
  probes.dbOk = true;
  probes.storageOk = true;
});

afterAll(() => {
  process.chdir(originalCwd);
  rmSync(root, { recursive: true, force: true });
});

function enableDesktop(): void {
  vi.stubEnv("REPLIT_DEPLOYMENT", "");
  vi.stubEnv("REPLIT_DOMAINS", "");
  vi.stubEnv("REPL_ID", "");
  vi.stubEnv("DEPLOYMENT_ID", "");
  vi.stubEnv("KUBERNETES_SERVICE_HOST", "");
  vi.stubEnv("PORTAL_ONLY", "");
  vi.stubEnv("VIZSHIFT_DESKTOP", "1");
  vi.stubEnv("VIZSHIFT_DESKTOP_INSTANCE_ID", "928e3366-4b5d-4c65-97cb-d7688f164e0e");
  vi.stubEnv("VIZSHIFT_DESKTOP_WORKSPACE_ID", "b61faed0-d955-41ac-a613-3ee170b13b36");
  vi.stubEnv("VIZSHIFT_DATA_DIR", root);
  vi.stubEnv("LOCAL_STORAGE_DIR", join(root, "storage"));
  vi.stubEnv("SQLITE_DB_PATH", join(root, "vizshift.db"));
  vi.stubEnv("DB_PROVIDER", "sqlite");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("HOST", "127.0.0.1");
  vi.stubEnv("PORT", "5000");
}

describe("desktop status", () => {
  it("is indistinguishable from an absent route outside positive desktop mode", async () => {
    const app = express();
    registerDesktopRoutes(app);
    await request(app).get("/api/desktop/status").expect(404);
  });

  it("returns bounded identity, private paths, and real readiness", async () => {
    enableDesktop();
    const app = express();
    registerDesktopRoutes(app);
    const response = await request(app)
      .get("/api/desktop/status")
      .set("Host", "127.0.0.1:5000")
      .expect(200);
    expect(response.body).toEqual({
      app: "vizshift",
      protocolVersion: 1,
      instanceId: "928e3366-4b5d-4c65-97cb-d7688f164e0e",
      workspaceId: "b61faed0-d955-41ac-a613-3ee170b13b36",
      version: "3.1.4",
      revision: "build-42",
      ready: true,
      paths: {
        data: root,
        storage: join(root, "storage"),
        backups: join(root, "backups"),
      },
      privacy: {
        localOnly: true,
        aiConfigured: true,
        externalConnectionsPossible: true,
      },
    });
    expect(JSON.stringify(response.body)).not.toContain("must-not-leak");

    probes.storageOk = false;
    const unhealthy = await request(app)
      .get("/api/desktop/status")
      .set("Host", "127.0.0.1:5000")
      .expect(200);
    expect(unhealthy.body.ready).toBe(false);
  });
});
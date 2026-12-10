import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { apiAuthGate } from "../middleware/apiAuthGate";

const persistedPbix = Buffer.from("persisted-generated-pbix");
const {
  getConversionJob,
  readObject,
  claimNextPendingPbixPostprocessJob,
} = vi.hoisted(() => ({
  getConversionJob: vi.fn(),
  readObject: vi.fn(),
  claimNextPendingPbixPostprocessJob: vi.fn(),
}));

vi.mock("../storage", () => ({
  storage: {
    getConversionJob,
    readObject,
    claimNextPendingPbixPostprocessJob,
  },
}));

vi.mock("../storage-adapter", () => ({
  getStorageAdapter: () => ({
    readObject,
    putBuffer: vi.fn(),
  }),
}));

vi.mock("../audit/chain", () => ({
  appendAuditLog: vi.fn(async () => undefined),
}));

vi.mock("../conversion", () => ({
  generatePBIXFile: vi.fn(),
}));

vi.mock("../services/postprocessLogRedaction", () => ({
  redactPostprocessLog: (value: unknown) => value,
  redactPostprocessDetails: (value: unknown) => value,
}));

import { registerPostprocessRoutes } from "./postprocess";

const TOKEN = "P".repeat(48);

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).isAuthenticated = () => false;
    next();
  });
  app.use(apiAuthGate);
  registerPostprocessRoutes(app);
  return app;
}

describe("generated PBIX evaluator machine authentication", () => {
  beforeEach(() => {
    process.env.POSTPROCESS_SERVICE_TOKEN = TOKEN;
    getConversionJob.mockResolvedValue({
      id: "job-1",
      status: "completed",
      outputFilePath: "/objects/uploads/immutable-pbix",
    });
    readObject.mockResolvedValue(persistedPbix);
  });

  afterEach(() => {
    vi.clearAllMocks();
    delete process.env.POSTPROCESS_SERVICE_TOKEN;
  });

  it("serves immutable bytes to a valid token without a browser session or queue claim", async () => {
    const response = await request(makeApp())
      .post("/api/postprocess/evaluate/job-1/pbix")
      .set("Authorization", `Bearer ${TOKEN}`)
      .set("X-Requested-With", "XMLHttpRequest");

    expect(response.status).toBe(200);
    expect(response.body).toEqual(persistedPbix);
    expect(readObject).toHaveBeenCalledWith("/objects/uploads/immutable-pbix");
    expect(claimNextPendingPbixPostprocessJob).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", undefined],
    ["invalid", "Bearer wrong-token"],
  ])("rejects a %s service token in the route handler", async (_label, authorization) => {
    const call = request(makeApp()).post("/api/postprocess/evaluate/job-1/pbix");
    if (authorization) call.set("Authorization", authorization);
    const response = await call;

    expect(response.status).toBe(401);
    expect(readObject).not.toHaveBeenCalled();
    expect(claimNextPendingPbixPostprocessJob).not.toHaveBeenCalled();
  });
});
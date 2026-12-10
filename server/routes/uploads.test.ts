/**
 * Sprint #14 — Tests for the upload-orchestration route module.
 *
 * `uploads.ts` brokers three things:
 *   1. POST /api/uploads/request-url — issues a presigned URL or local
 *      token so the browser can PUT the QVD/QVW/QVF directly to storage.
 *      Sprint #4 contract: must require auth and reject missing `name`.
 *   2. PUT /api/local-uploads/:token — only mounted when the active
 *      adapter is the local filesystem one (on-prem deployments). Token
 *      verification failures must return 401, not 500.
 *   3. GET /objects/* — authenticated download. ObjectNotFoundError must
 *      surface as 404 (not as a 500 stack trace leak).
 *
 * The tests mount the routes against a minimal Express app with the
 * storage adapter and `requireAuth` mocked, so they exercise the route
 * wiring without needing a real session or filesystem.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

// All mock factories run BEFORE module-top-level code, so anything
// they reference must be hoisted via vi.hoisted(). LocalFilesystemAdapter
// is checked via `instanceof` so the fake adapter must inherit from it
// for the PUT branch to mount.
const mocks = vi.hoisted(() => {
  const getUploadURLMock = vi.fn();
  const verifyTokenMock = vi.fn();
  const writeUploadMock = vi.fn();
  const serveObjectMock = vi.fn();
  class FakeLocalAdapter {
    getUploadURL = getUploadURLMock;
    verifyToken = verifyTokenMock;
    writeUpload = writeUploadMock;
    serveObject = serveObjectMock;
  }
  class FakeObjectNotFoundError extends Error {
    constructor() {
      super("Object not found");
      this.name = "ObjectNotFoundError";
    }
  }
  return {
    getUploadURLMock,
    verifyTokenMock,
    writeUploadMock,
    serveObjectMock,
    FakeLocalAdapter,
    FakeObjectNotFoundError,
    fakeAdapter: new FakeLocalAdapter(),
  };
});

vi.mock("../storage-adapter/local", () => ({
  LocalFilesystemAdapter: mocks.FakeLocalAdapter,
}));

// errorHandler.ts imports `log` from server/index.ts which would
// bootstrap the whole server. Stub asyncHandler with the identity
// wrapper for isolated route testing.
vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock("../storage-adapter", () => ({
  getStorageAdapter: () => mocks.fakeAdapter,
  ObjectNotFoundError: mocks.FakeObjectNotFoundError,
}));

// Task #416: the GET /objects/* entitlement check needs storage + the
// audit chain; both must be mocked or the test would boot the real DB.
const entitlement = vi.hoisted(() => ({
  listObjectPathSubmittersMock: vi.fn(),
  appendAuditLogMock: vi.fn(async () => "row-hash"),
}));
vi.mock("../storage", () => ({
  storage: {
    listObjectPathSubmitters: entitlement.listObjectPathSubmittersMock,
  },
}));
vi.mock("../audit/chain", () => ({
  appendAuditLog: entitlement.appendAuditLogMock,
}));

// `let` outside the factory works because the closure is captured lazily.
// We mock requireRole/requireMinRole too — even though uploads.ts doesn't
// use them, vitest's module loader can pre-resolve other route files in
// the same dir that DO call them at module top-level.
let isAuthed = true;
let currentUser: { id: string; username: string | null; role: string } = {
  id: "admin-1",
  username: "admin",
  role: "admin",
};
vi.mock("../middleware/auth", () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) => {
    if (!isAuthed) return res.status(401).json({ error: "Authentication required" });
    (req as Request & { user?: unknown }).user = currentUser;
    next();
  },
  getEffectiveUser: () => currentUser,
  requireRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  hashPassword: async (s: string) => s,
  comparePasswords: async () => true,
  setupAuth: () => {},
}));

import { registerUploadRoutes } from "./uploads";
const {
  getUploadURLMock,
  verifyTokenMock,
  writeUploadMock,
  serveObjectMock,
  FakeObjectNotFoundError: ObjectNotFoundError,
} = mocks;

function makeApp() {
  const app = express();
  app.use(express.json());
  registerUploadRoutes(app);
  return app;
}

beforeEach(() => {
  getUploadURLMock.mockReset();
  verifyTokenMock.mockReset();
  writeUploadMock.mockReset();
  serveObjectMock.mockReset();
  entitlement.listObjectPathSubmittersMock.mockReset();
  entitlement.listObjectPathSubmittersMock.mockResolvedValue({
    matched: false,
    submitters: [],
  });
  entitlement.appendAuditLogMock.mockClear();
  isAuthed = true;
  currentUser = { id: "admin-1", username: "admin", role: "admin" };
});

describe("POST /api/uploads/request-url", () => {
  it("returns 400 when the body is missing `name`", async () => {
    const res = await request(makeApp())
      .post("/api/uploads/request-url")
      .send({ size: 100, contentType: "application/octet-stream" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/name/i);
  });

  it("returns 400 when the body is entirely absent", async () => {
    const res = await request(makeApp()).post("/api/uploads/request-url");
    expect(res.status).toBe(400);
  });

  it("returns the upload URL + objectPath + echoed metadata on success", async () => {
    getUploadURLMock.mockResolvedValue({
      uploadURL: "https://signed.example/abc",
      objectPath: "/objects/uploads/abc",
    });

    const res = await request(makeApp())
      .post("/api/uploads/request-url")
      .send({ name: "Q1.qvd", size: 1024, contentType: "application/octet-stream" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      uploadURL: "https://signed.example/abc",
      objectPath: "/objects/uploads/abc",
      metadata: { name: "Q1.qvd", size: 1024, contentType: "application/octet-stream" },
    });
    expect(getUploadURLMock).toHaveBeenCalledWith({ contentType: "application/octet-stream" });
  });

  it("requires authentication", async () => {
    isAuthed = false;
    const res = await request(makeApp())
      .post("/api/uploads/request-url")
      .send({ name: "Q1.qvd" });
    expect(res.status).toBe(401);
  });
});

describe("PUT /api/local-uploads/:token", () => {
  it("returns 401 when token verification throws", async () => {
    verifyTokenMock.mockImplementation(() => {
      throw new Error("token expired");
    });
    const res = await request(makeApp())
      .put("/api/local-uploads/bad-token")
      .send("payload");
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("token expired");
  });

  it("writes the upload and returns the canonical objectPath on success", async () => {
    verifyTokenMock.mockReturnValue({ objectId: "11111111-2222-3333-4444-555555555555" });
    writeUploadMock.mockResolvedValue(undefined);
    const res = await request(makeApp())
      .put("/api/local-uploads/good-token")
      .set("Content-Type", "application/octet-stream")
      .send("payload");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.objectPath).toBe("/objects/uploads/11111111-2222-3333-4444-555555555555");
    expect(writeUploadMock).toHaveBeenCalled();
  });

  it("returns 413 early when declared Content-Length exceeds MAX_UPLOAD_BYTES (cheap path — never invokes verifyToken)", async () => {
    // 600 MB declared, default cap is 500 MB. Should reject before any
    // adapter call so a malicious client can't waste cycles streaming.
    const oversized = 600 * 1024 * 1024;
    const res = await request(makeApp())
      .put("/api/local-uploads/any-token")
      .set("Content-Length", String(oversized))
      .set("Content-Type", "application/octet-stream")
      .send("x");
    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({
      error: "File too large",
      code: "UPLOAD_TOO_LARGE",
    });
    expect(verifyTokenMock).not.toHaveBeenCalled();
    expect(writeUploadMock).not.toHaveBeenCalled();
  });

  it("returns 413 from the request-url presign path when declared size exceeds MAX_UPLOAD_BYTES", async () => {
    // Mirror cap on the presign path. This is the cheap reject before we
    // even mint a signed URL — verifies callers get a server-side budget
    // hint, not just a silent client-side oops at the end of a 600 MB PUT.
    const oversized = 600 * 1024 * 1024;
    const res = await request(makeApp())
      .post("/api/uploads/request-url")
      .send({ name: "huge.qvd", size: oversized, contentType: "application/octet-stream" });
    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({
      error: "File too large",
      code: "UPLOAD_TOO_LARGE",
    });
    expect(getUploadURLMock).not.toHaveBeenCalled();
  });
});

describe("GET /objects/*", () => {
  it("delegates the request path to adapter.serveObject", async () => {
    serveObjectMock.mockImplementation(async (_path: string, res: Response) => {
      res.status(200).send("file-bytes");
    });
    const res = await request(makeApp()).get("/objects/uploads/abc");
    expect(res.status).toBe(200);
    expect(res.text).toBe("file-bytes");
    expect(serveObjectMock).toHaveBeenCalled();
  });

  it("returns 404 when the adapter throws ObjectNotFoundError", async () => {
    serveObjectMock.mockRejectedValue(new ObjectNotFoundError());
    const res = await request(makeApp()).get("/objects/uploads/missing");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Object not found");
  });

  it("requires authentication", async () => {
    isAuthed = false;
    const res = await request(makeApp()).get("/objects/uploads/abc");
    expect(res.status).toBe(401);
  });
});

// Task #416 — non-admin sessions may only fetch objects referenced by a
// job they submitted; everything else is a 404 that never confirms the
// object exists. Admins skip the lookup entirely.
describe("GET /objects/* entitlement", () => {
  it("admins bypass the ownership lookup", async () => {
    serveObjectMock.mockImplementation(async (_path: string, res: Response) => {
      res.status(200).send("file-bytes");
    });
    const res = await request(makeApp()).get("/objects/uploads/abc");
    expect(res.status).toBe(200);
    expect(entitlement.listObjectPathSubmittersMock).not.toHaveBeenCalled();
  });

  it("serves a non-admin their own uploaded object", async () => {
    currentUser = { id: "u-1", username: "alice", role: "viewer" };
    entitlement.listObjectPathSubmittersMock.mockResolvedValue({
      matched: true,
      submitters: ["alice"],
    });
    serveObjectMock.mockImplementation(async (_path: string, res: Response) => {
      res.status(200).send("file-bytes");
    });
    const res = await request(makeApp()).get("/objects/uploads/abc");
    expect(res.status).toBe(200);
    expect(entitlement.listObjectPathSubmittersMock).toHaveBeenCalledWith(
      "/objects/uploads/abc",
    );
  });

  it("denies (404) a non-admin fetching someone else's object, with a deny audit", async () => {
    currentUser = { id: "u-2", username: "mallory", role: "analyst" };
    entitlement.listObjectPathSubmittersMock.mockResolvedValue({
      matched: true,
      submitters: ["alice"],
    });
    const res = await request(makeApp()).get("/objects/uploads/abc");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Object not found");
    expect(serveObjectMock).not.toHaveBeenCalled();
    expect(entitlement.appendAuditLogMock).toHaveBeenCalledTimes(1);
    const payload = entitlement.appendAuditLogMock.mock.calls[0][0] as Record<
      string,
      unknown
    >;
    expect(payload.action).toBe("abac_scope_denied");
    expect(payload.details).toMatchObject({
      op: "object_access_denied",
      objectPath: "/objects/uploads/abc",
    });
  });

  it("denies (404) paths not referenced by any job", async () => {
    currentUser = { id: "u-2", username: "bob", role: "viewer" };
    entitlement.listObjectPathSubmittersMock.mockResolvedValue({
      matched: false,
      submitters: [],
    });
    const res = await request(makeApp()).get("/objects/uploads/unreferenced");
    expect(res.status).toBe(404);
    expect(serveObjectMock).not.toHaveBeenCalled();
  });

  it("denies (404) ownerless objects to non-admins", async () => {
    currentUser = { id: "u-2", username: "bob", role: "viewer" };
    entitlement.listObjectPathSubmittersMock.mockResolvedValue({
      matched: true,
      submitters: [],
    });
    const res = await request(makeApp()).get("/objects/uploads/ownerless");
    expect(res.status).toBe(404);
    expect(serveObjectMock).not.toHaveBeenCalled();
  });

  it("still denies with 404 when the deny-audit append fails", async () => {
    currentUser = { id: "u-2", username: "bob", role: "viewer" };
    entitlement.listObjectPathSubmittersMock.mockResolvedValue({
      matched: true,
      submitters: ["alice"],
    });
    entitlement.appendAuditLogMock.mockRejectedValueOnce(new Error("chain down"));
    const res = await request(makeApp()).get("/objects/uploads/abc");
    expect(res.status).toBe(404);
    expect(serveObjectMock).not.toHaveBeenCalled();
  });
});

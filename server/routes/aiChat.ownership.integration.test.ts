/**
 * Task #246 — end-to-end proof that AI chat ownership holds at every layer
 * (validation → route policy → storage guards → audit chain).
 *
 * The sibling unit suite (aiChat.test.ts) mocks storage, validate() and the
 * audit chain, so it can only prove handlers CALL the right things. This
 * suite runs the whole loop against a scratch SQLite file with ONLY the
 * auth middleware mocked (principal injection):
 *
 *   - a client-supplied owner (userId) fails REAL validation with 400
 *     before route logic runs, on create and PATCH;
 *   - non-admin cross-user access gets a uniform 404 (existence never
 *     leaks), writes never land, and nothing is audited;
 *   - admin cross-user READ / LIST / SHARE / DELETE succeed and each lands
 *     a real tamper-evident row on the chain (verified through
 *     GET /api/audit-logs — the exact endpoint the AuditLogs page reads);
 *   - admin cross-user WRITES (message post, feedback edit, conversation
 *     update) are refused 403 and the refusal itself is audited;
 *   - the storage guards hold even when called directly, without any route
 *     middleware in front of them.
 *
 * Task #533 extends the same proof to the sibling chat surfaces: chat
 * wizards (create/list/get/update + cross-parent conversation linking) and
 * user preferences (owner always pinned to the authenticated actor; the
 * upsert is keyed by a server-supplied owner).
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

// Real user rows are created in beforeAll (chat_conversations.user_id is a
// real foreign key) — ids are filled in from the database there.
const ALICE = { id: "", username: "alice", role: "analyst" as const };
const BOB = { id: "", username: "bob", role: "analyst" as const };
const MIA = { id: "", username: "mia", role: "admin" as const };

// ONLY auth is mocked (principal injection) — validation, storage, the
// audit chain and the database run for real. That is the point of this
// suite.
vi.mock("../middleware/auth", () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) => {
    if (!mocks.user) return res.status(401).json({ error: "Authentication required" });
    (req as any).user = mocks.user;
    (req as any).isAuthenticated = () => true;
    next();
  },
  getEffectiveUser: (req: Request) => (req as any).user ?? mocks.user,
  requireMinRole:
    (minRole: "admin" | "analyst" | "viewer") =>
    (req: Request, res: Response, next: NextFunction) => {
      const order = { viewer: 1, analyst: 2, admin: 3 } as const;
      const u = ((req as any).user ?? mocks.user) as { role: keyof typeof order } | null;
      if (!u) return res.status(401).json({ error: "Authentication required" });
      if (order[u.role] < order[minRole]) {
        return res.status(403).json({ error: "Insufficient permissions" });
      }
      next();
    },
  requireRole:
    (..._roles: string[]) =>
    (_req: Request, _res: Response, next: NextFunction) =>
      next(),
  // Mirrors the real middleware: 401 unauthenticated, 403 when a non-admin
  // targets a different user via the URL param. Needed by the
  // user-preferences routes (admin.ts).
  requireSelfOrAdmin:
    (param = "userId") =>
    (req: Request, res: Response, next: NextFunction) => {
      const u = ((req as any).user ?? mocks.user) as { id: string; role: string } | null;
      if (!u) return res.status(401).json({ error: "Authentication required" });
      if (u.role !== "admin" && u.id !== String(req.params[param])) {
        return res.status(403).json({ error: "Insufficient permissions" });
      }
      next();
    },
}));

// aiChat.ts and jobs.ts (home of GET /api/audit-logs) import { log } from
// "../index" — mock just that helper so the server-bootstrap module graph
// stays out of this suite.
vi.mock("../index", () => ({ log: vi.fn() }));

let tmp: string;
let app: Express;
let storage: typeof import("../storage").storage;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-chat-ownership-it-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  const { __resetDbProviderCacheForTests } = await import("../db/provider");
  const { ensureSqliteReady, __resetSqliteBootForTests } = await import("../db/sqliteBoot");
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady(); // real baseline migration into the scratch file

  storage = (await import("../storage")).storage;

  // chat_conversations.user_id is a real FK — the principals must exist.
  for (const principal of [ALICE, BOB, MIA]) {
    const created = await storage.createUser({
      username: principal.username,
      password: "irrelevant-test-password",
      role: principal.role,
    });
    principal.id = created.id;
  }

  const { registerAiChatRoutes } = await import("./aiChat");
  const { registerJobRoutes } = await import("./jobs");
  const { registerAdminRoutes } = await import("./admin");
  app = express();
  app.use(express.json());
  registerAiChatRoutes(app);
  registerJobRoutes(app); // registers GET /api/audit-logs
  registerAdminRoutes(app); // registers the /api/user-preferences routes (Task #533)
  // Minimal terminal error handler so a thrown route error surfaces as JSON
  // (and in the test output) instead of Express's default HTML 500 page.
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    // eslint-disable-next-line no-console
    console.error("[integration-suite unhandled route error]", err?.message, err?.stack);
    res.status(500).json({ error: String(err?.message ?? err) });
  });
}, 120_000);

afterAll(async () => {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  const { __resetDbProviderCacheForTests } = await import("../db/provider");
  const { __resetSqliteBootForTests } = await import("../db/sqliteBoot");
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql"; // restore the suite-wide pin
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  mocks.user = { ...ALICE };
});

/** Create a conversation as `who` and return its id. */
async function createConversation(who: typeof ALICE, title: string): Promise<string> {
  const prev = mocks.user;
  mocks.user = { ...who };
  const res = await request(app).post("/api/chat/conversations").send({ title });
  expect(res.status).toBe(201);
  expect(res.body.userId).toBe(who.id); // owner is server-stamped
  mocks.user = prev;
  return res.body.id;
}

/** Post a message as `who` into `conversationId`; returns the message id. */
async function postMessage(who: typeof ALICE, conversationId: string, content: string): Promise<string> {
  const prev = mocks.user;
  mocks.user = { ...who };
  const res = await request(app)
    .post(`/api/chat/conversations/${conversationId}/messages`)
    .send({ role: "user", content });
  expect(res.status).toBe(201);
  mocks.user = prev;
  return res.body.id;
}

/** Create a chat wizard as `who` and return its id. */
async function createWizard(who: typeof ALICE, extra: Record<string, unknown> = {}): Promise<string> {
  const prev = mocks.user;
  mocks.user = { ...who };
  const res = await request(app)
    .post("/api/chat/wizards")
    .send({ wizardType: "upload-workflow", totalSteps: 5, currentStep: 1, ...extra });
  expect(res.status).toBe(201);
  expect(res.body.userId).toBe(who.id); // owner is server-stamped
  mocks.user = prev;
  return res.body.id;
}

/** Read audit rows (as the admin) matching `filter`, via the real endpoint. */
async function auditRows(filter: (r: any) => boolean): Promise<any[]> {
  const prev = mocks.user;
  mocks.user = { ...MIA };
  const res = await request(app).get("/api/audit-logs");
  expect(res.status).toBe(200);
  mocks.user = prev;
  return (res.body as any[]).filter(filter);
}

describe("AI chat ownership hardening (real validation, storage, chain)", () => {
  it("rejects a client-supplied owner at the validation layer, on create and PATCH", async () => {
    // Create carrying userId → 400 from the REAL validate middleware, and
    // nothing is persisted.
    const before = await request(app).get("/api/chat/conversations");
    const res = await request(app)
      .post("/api/chat/conversations")
      .send({ title: "hijack", userId: BOB.id });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain("userId");
    const after = await request(app).get("/api/chat/conversations");
    expect(after.body.length).toBe(before.body.length);

    // Same for userId: null (present key, not just truthy values).
    const resNull = await request(app)
      .post("/api/chat/conversations")
      .send({ title: "hijack", userId: null });
    expect(resNull.status).toBe(400);

    // PATCH carrying userId → 400 before route logic; owner unchanged.
    const convoId = await createConversation(ALICE, "alice keeps this");
    const patch = await request(app)
      .patch(`/api/chat/conversations/${convoId}`)
      .send({ userId: BOB.id });
    expect(patch.status).toBe(400);
    const read = await request(app).get(`/api/chat/conversations/${convoId}`);
    expect(read.body.userId).toBe(ALICE.id);
  }, 30_000);

  it("gives non-admins a uniform 404 on cross-user access — nothing written, nothing audited", async () => {
    const convoId = await createConversation(ALICE, "alice private");
    const messageId = await postMessage(ALICE, convoId, "alice message");

    mocks.user = { ...BOB };
    const attempts = [
      request(app).get(`/api/chat/conversations/${convoId}`),
      request(app).get(`/api/chat/conversations/${convoId}/messages`),
      request(app).patch(`/api/chat/conversations/${convoId}`).send({ title: "bob was here" }),
      request(app).post(`/api/chat/conversations/${convoId}/messages`).send({ role: "user", content: "bob injects" }),
      request(app).delete(`/api/chat/conversations/${convoId}`),
      request(app).post("/api/chat/share").send({ conversationId: convoId }),
      request(app).post(`/api/chat/conversations/${convoId}/share`).send({ isPublic: true }),
      request(app).patch(`/api/chat/messages/${messageId}/feedback`).send({ rating: 1 }),
    ];
    for (const attempt of attempts) {
      const res = await attempt;
      expect(res.status).toBe(404); // never 403 — existence must not leak
    }

    // Nothing landed: the owner still sees exactly one intact message.
    mocks.user = { ...ALICE };
    const messages = await request(app).get(`/api/chat/conversations/${convoId}/messages`);
    expect(messages.body).toHaveLength(1);
    expect(messages.body[0].content).toBe("alice message");
    const convo = await request(app).get(`/api/chat/conversations/${convoId}`);
    expect(convo.body.title).toBe("alice private");

    // And none of it was audited — denial audits are for ADMIN attempts;
    // non-admin probes must not let an attacker populate the chain.
    const rows = await auditRows((r) => r.details?.conversationId === convoId);
    expect(rows).toHaveLength(0);
  }, 30_000);

  it("audits admin cross-user reads on the real chain; owner reads stay silent", async () => {
    const convoId = await createConversation(ALICE, "alice readable");
    await postMessage(ALICE, convoId, "phi-adjacent content");

    mocks.user = { ...MIA };
    const convo = await request(app).get(`/api/chat/conversations/${convoId}`);
    expect(convo.status).toBe(200);
    const messages = await request(app).get(`/api/chat/conversations/${convoId}/messages`);
    expect(messages.status).toBe(200);
    expect(messages.body).toHaveLength(1);

    const rows = await auditRows(
      (r) => r.action === "file_downloaded" && r.details?.op === "chat_admin_read" && r.details?.conversationId === convoId,
    );
    expect(rows.map((r) => r.details.surface).sort()).toEqual(["conversation_get", "messages_get"]);
    for (const row of rows) {
      expect(row.details.ownerUserId).toBe(ALICE.id);
      expect(row.username).toBe(MIA.username);
      // Real tamper-evident chain writer, not a shortcut insert.
      expect(row.rowHash).toMatch(/^[0-9a-f]{64}$/);
      // Audit rows carry pointers, never chat content.
      expect(JSON.stringify(row.details)).not.toContain("phi-adjacent");
    }

    // The owner's own reads above produced no rows at all.
    const aliceRows = await auditRows(
      (r) => r.details?.conversationId === convoId && r.userId === ALICE.id,
    );
    expect(aliceRows).toHaveLength(0);
  }, 30_000);

  it("refuses admin cross-user writes with 403 and audits each denial", async () => {
    const convoId = await createConversation(ALICE, "alice write-protected");
    const messageId = await postMessage(ALICE, convoId, "original");

    mocks.user = { ...MIA };
    const post = await request(app)
      .post(`/api/chat/conversations/${convoId}/messages`)
      .send({ role: "assistant", content: "admin injects" });
    expect(post.status).toBe(403);
    expect(post.body.code).toBe("CHAT_ADMIN_WRITE_BLOCKED");

    const patch = await request(app)
      .patch(`/api/chat/conversations/${convoId}`)
      .send({ title: "admin renames" });
    expect(patch.status).toBe(403);

    const feedback = await request(app)
      .patch(`/api/chat/messages/${messageId}/feedback`)
      .send({ rating: 1 });
    expect(feedback.status).toBe(403);

    // Nothing changed for the owner.
    mocks.user = { ...ALICE };
    const messages = await request(app).get(`/api/chat/conversations/${convoId}/messages`);
    expect(messages.body).toHaveLength(1);
    expect(messages.body[0].feedbackRating ?? null).toBeNull();
    const convo = await request(app).get(`/api/chat/conversations/${convoId}`);
    expect(convo.body.title).toBe("alice write-protected");

    // Each refusal is a real chain row.
    const denials = await auditRows(
      (r) => r.action === "abac_scope_denied" && r.details?.op === "chat_admin_write_denied" && r.details?.conversationId === convoId,
    );
    expect(denials.map((r) => r.details.surface).sort()).toEqual([
      "conversation_update",
      "feedback_edit",
      "message_post",
    ]);
    for (const row of denials) {
      expect(row.userId).toBe(MIA.id);
      expect(row.rowHash).toMatch(/^[0-9a-f]{64}$/);
    }
  }, 30_000);

  it("pins admin lists to their own chats unless a target user is explicit — and audits that", async () => {
    const aliceConvo = await createConversation(ALICE, "alice listed");
    const miaConvo = await createConversation(MIA, "mia's own");

    mocks.user = { ...MIA };
    // No param → own conversations only, unaudited.
    const own = await request(app).get("/api/chat/conversations");
    expect(own.status).toBe(200);
    const ownIds = own.body.map((c: any) => c.id);
    expect(ownIds).toContain(miaConvo);
    expect(ownIds).not.toContain(aliceConvo);

    // Explicit target → that user's conversations, audited.
    const cross = await request(app).get("/api/chat/conversations").query({ userId: ALICE.id });
    expect(cross.status).toBe(200);
    expect(cross.body.map((c: any) => c.id)).toContain(aliceConvo);

    const listRows = await auditRows(
      (r) => r.action === "file_downloaded" && r.details?.op === "chat_admin_list" && r.details?.requestedUserId === ALICE.id,
    );
    expect(listRows.length).toBeGreaterThanOrEqual(1);
    expect(listRows[0].userId).toBe(MIA.id);
    expect(typeof listRows[0].details.count).toBe("number");

    // Non-admins stay pinned to themselves even with the param.
    mocks.user = { ...BOB };
    const pinned = await request(app).get("/api/chat/conversations").query({ userId: ALICE.id });
    expect(pinned.status).toBe(200);
    expect(pinned.body.map((c: any) => c.id)).not.toContain(aliceConvo);
  }, 30_000);

  it("audits the admin share support path without ever recording the bearer token", async () => {
    const convoId = await createConversation(ALICE, "alice shared by support");

    mocks.user = { ...MIA };
    const share = await request(app).post("/api/chat/share").send({ conversationId: convoId });
    expect(share.status).toBe(201);
    const token: string = share.body.shareToken;
    expect(token).toBeTruthy();

    const rows = await auditRows(
      (r) => r.details?.op === "chat_admin_share_created" && r.details?.conversationId === convoId,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe("file_downloaded");
    expect(rows[0].details.ownerUserId).toBe(ALICE.id);
    expect(rows[0].details.sharedConversationId).toBeTruthy();
    // The token is a bearer capability — it must never land on the chain.
    expect(JSON.stringify(rows[0].details)).not.toContain(token);
  }, 30_000);

  it("keeps admin delete available for moderation and audits it after success", async () => {
    const convoId = await createConversation(ALICE, "alice to-be-moderated");
    await postMessage(ALICE, convoId, "to be removed");

    mocks.user = { ...MIA };
    const del = await request(app).delete(`/api/chat/conversations/${convoId}`);
    expect(del.status).toBe(204);

    // Gone for the owner too (404, same shape as never-existed).
    mocks.user = { ...ALICE };
    const read = await request(app).get(`/api/chat/conversations/${convoId}`);
    expect(read.status).toBe(404);

    const rows = await auditRows(
      (r) => r.action === "file_deleted" && r.details?.op === "chat_admin_delete" && r.details?.conversationId === convoId,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].details.ownerUserId).toBe(ALICE.id);
    expect(rows[0].details.messageCount).toBe(1);
    expect(rows[0].userId).toBe(MIA.id);
    expect(rows[0].rowHash).toMatch(/^[0-9a-f]{64}$/);
  }, 30_000);

  it("enforces the storage guards even without any route middleware", async () => {
    const convoId = await createConversation(ALICE, "storage-guarded");

    // Ownership reassignment refused at the storage layer.
    await expect(
      storage.updateChatConversation(convoId, { userId: "attacker" } as any),
    ).rejects.toThrow(/ownership is immutable/);

    // Message into a nonexistent parent refused.
    await expect(
      storage.createChatMessage({ conversationId: "ghost-conversation", role: "user", content: "x" } as any),
    ).rejects.toThrow(/does not exist/);

    // Message into a parent owned by someone else (caller asserts owner).
    await expect(
      storage.createChatMessage(
        { conversationId: convoId, role: "user", content: "x" } as any,
        { expectOwnerUserId: BOB.id },
      ),
    ).rejects.toThrow(/belongs to a different user/);

    // Matching assertion still works, and the owner is intact end-to-end.
    const ok = await storage.createChatMessage(
      { conversationId: convoId, role: "user", content: "legit" } as any,
      { expectOwnerUserId: ALICE.id },
    );
    expect(ok.id).toBeTruthy();
    const convo = await storage.getChatConversation(convoId);
    expect(convo?.userId).toBe(ALICE.id);
  }, 30_000);

  it("moderation mutation + audit are atomic: a failed chain append rolls the mutation back", async () => {
    const convoId = await createConversation(ALICE, "atomicity probe");

    // An action outside the audit_logs CHECK constraint makes the chain
    // append fail INSIDE the transaction — real failure injection against
    // the real sqlite chain, no mocks.
    const poisonedAudit = {
      jobId: null,
      action: "not_a_real_audit_action",
      details: { op: "chat_admin_delete", conversationId: convoId },
      ipAddress: null,
      userAgent: null,
      userId: MIA.id,
      username: MIA.username,
    };

    // Delete: append fails → the delete itself must roll back.
    await expect(
      storage.deleteChatConversation(convoId, { audit: poisonedAudit }),
    ).rejects.toThrow();
    const stillThere = await storage.getChatConversation(convoId);
    expect(stillThere?.id).toBe(convoId);

    // Share mint: append fails → no share capability may survive.
    const token = "atomicity-probe-token";
    await expect(
      storage.createSharedConversation(
        {
          conversationId: convoId,
          shareToken: token,
          sharedBy: MIA.id,
          expiresAt: new Date(Date.now() + 86_400_000),
          isPublic: 0,
          accessCount: 0,
        } as any,
        { audit: () => poisonedAudit },
      ),
    ).rejects.toThrow();
    expect(await storage.getSharedConversation(token)).toBeUndefined();

    // Control: the same transaction with a VALID payload commits both the
    // delete and its chain row.
    await storage.deleteChatConversation(convoId, {
      audit: {
        ...poisonedAudit,
        action: "file_deleted",
        details: { op: "chat_admin_delete", conversationId: convoId, ownerUserId: ALICE.id },
      },
    });
    expect(await storage.getChatConversation(convoId)).toBeUndefined();
    const chained = await auditRows(
      (r) =>
        r.action === "file_deleted" &&
        r.details?.op === "chat_admin_delete" &&
        r.details?.conversationId === convoId,
    );
    expect(chained.length).toBe(1);
    expect(chained[0].rowHash).toMatch(/^[0-9a-f]{64}$/);
  }, 30_000);

  // ── Task #532: share-link visibility is enforced end-to-end — the REAL
  // validation middleware, storage layer and chain, with anonymous callers
  // simulated by mocks.user = null (the token endpoints are public, so
  // getEffectiveUser is the only identity source there).

  it("enforces share visibility: private links need a session, public links do not; refused reads don't count", async () => {
    const convoId = await createConversation(ALICE, "alice shareable");
    await postMessage(ALICE, convoId, "shared content");

    // ALICE mints a PRIVATE share (default) and a PUBLIC one.
    mocks.user = { ...ALICE };
    const priv = await request(app).post("/api/chat/share").send({ conversationId: convoId });
    expect(priv.status).toBe(201);
    expect(priv.body.isPublic).toBe(0);
    const pub = await request(app)
      .post(`/api/chat/conversations/${convoId}/share`)
      .send({ isPublic: true, allowComments: true });
    expect(pub.status).toBe(201);
    expect(pub.body.isPublic).toBe(1);
    // allowComments is retired: the REAL validate() strips it, storage
    // never writes it, and the row no longer carries the field.
    expect(pub.body.allowComments).toBeUndefined();

    // Anonymous caller: private → 401 with a sign-in code on BOTH
    // endpoints (never content), public → 200.
    mocks.user = null;
    const anonPriv = await request(app).get(`/api/chat/shared/${priv.body.shareToken}`);
    expect(anonPriv.status).toBe(401);
    expect(anonPriv.body.code).toBe("SHARE_SIGNIN_REQUIRED");
    expect(anonPriv.body.messages).toBeUndefined();
    expect((await request(app).get(`/api/shared/chat/${priv.body.shareToken}`)).status).toBe(401);
    const anonPub = await request(app).get(`/api/shared/chat/${pub.body.shareToken}`);
    expect(anonPub.status).toBe(200);
    expect(anonPub.body.messages).toHaveLength(1);

    // Any signed-in user holding the private link may read it (BOB is not
    // the owner — the link itself is the grant, the session is the gate).
    mocks.user = { ...BOB };
    const bobPriv = await request(app).get(`/api/chat/shared/${priv.body.shareToken}`);
    expect(bobPriv.status).toBe(200);
    expect(bobPriv.body.messages[0].content).toBe("shared content");

    // The two refused anonymous reads did NOT bump the access counter —
    // only BOB's served read did.
    mocks.user = { ...ALICE };
    const listed = await request(app).get(`/api/chat/conversations/${convoId}/shares`);
    expect(listed.status).toBe(200);
    expect(listed.body).toHaveLength(2);
    const privRow = listed.body.find((s: any) => s.id === priv.body.id);
    expect(privRow.accessCount).toBe(1);
  }, 30_000);

  it("share listing: owner sees the inventory, non-owner gets 404, admin cross-user listing is audited (shares_list)", async () => {
    const convoId = await createConversation(ALICE, "alice share inventory");
    mocks.user = { ...ALICE };
    const a = await request(app).post("/api/chat/share").send({ conversationId: convoId });
    const b = await request(app).post(`/api/chat/conversations/${convoId}/share`).send({ isPublic: true });

    const mine = await request(app).get(`/api/chat/conversations/${convoId}/shares`);
    expect(mine.status).toBe(200);
    expect(mine.body.map((s: any) => s.id).sort()).toEqual([a.body.id, b.body.id].sort());

    mocks.user = { ...BOB };
    expect((await request(app).get(`/api/chat/conversations/${convoId}/shares`)).status).toBe(404);

    mocks.user = { ...MIA };
    expect((await request(app).get(`/api/chat/conversations/${convoId}/shares`)).status).toBe(200);
    const rows = await auditRows(
      (r) =>
        r.details?.op === "chat_admin_read" &&
        r.details?.surface === "shares_list" &&
        r.details?.conversationId === convoId,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(MIA.id);
  }, 30_000);

  it("revocation: sharer + owner self-service (unaudited), admin moderation chained, everyone else uniform 404", async () => {
    const convoId = await createConversation(ALICE, "alice revocable");

    // Three links: revoked below by (1) the sharer, (2) the conversation
    // owner — cleaning up an admin support mint — and (3) an admin.
    mocks.user = { ...ALICE };
    const own = await request(app).post("/api/chat/share").send({ conversationId: convoId });
    mocks.user = { ...MIA };
    const supportMint = await request(app).post("/api/chat/share").send({ conversationId: convoId });
    expect(supportMint.status).toBe(201);
    mocks.user = { ...ALICE };
    const forAdmin = await request(app)
      .post(`/api/chat/conversations/${convoId}/share`)
      .send({ isPublic: true });

    // BOB (neither sharer, owner nor admin): uniform 404, row survives.
    mocks.user = { ...BOB };
    expect((await request(app).delete(`/api/chat/shares/${own.body.id}`)).status).toBe(404);
    expect((await request(app).get(`/api/chat/shared/${own.body.shareToken}`)).status).toBe(200);

    // (1) Sharer revokes their own link; the dead token stops resolving
    // even for a signed-in caller.
    mocks.user = { ...ALICE };
    expect((await request(app).delete(`/api/chat/shares/${own.body.id}`)).status).toBe(204);
    expect((await request(app).get(`/api/chat/shared/${own.body.shareToken}`)).status).toBe(404);

    // (2) Conversation owner revokes the admin-minted support link.
    expect((await request(app).delete(`/api/chat/shares/${supportMint.body.id}`)).status).toBe(204);

    // (3) Admin revokes ALICE's public link — audited, atomically.
    mocks.user = { ...MIA };
    expect((await request(app).delete(`/api/chat/shares/${forAdmin.body.id}`)).status).toBe(204);
    mocks.user = null;
    expect((await request(app).get(`/api/shared/chat/${forAdmin.body.shareToken}`)).status).toBe(404);

    // Exactly ONE revocation row on the chain (the admin one); pointers
    // only — the bearer token never lands on the chain.
    const revoked = await auditRows(
      (r) => r.action === "file_deleted" && r.details?.op === "chat_admin_share_revoked",
    );
    expect(revoked).toHaveLength(1);
    expect(revoked[0].userId).toBe(MIA.id);
    expect(revoked[0].details.sharedConversationId).toBe(forAdmin.body.id);
    expect(revoked[0].details.conversationId).toBe(convoId);
    expect(revoked[0].details.ownerUserId).toBe(ALICE.id);
    expect(revoked[0].details.sharedBy).toBe(ALICE.id);
    expect(revoked[0].rowHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(revoked[0].details)).not.toContain(forAdmin.body.shareToken);
  }, 30_000);

  it("admin share revocation + chain row are atomic: a failed append keeps the share alive", async () => {
    const convoId = await createConversation(ALICE, "revocation atomicity");
    mocks.user = { ...ALICE };
    const share = await request(app).post("/api/chat/share").send({ conversationId: convoId });
    expect(share.status).toBe(201);

    const poisonedAudit = {
      jobId: null,
      action: "not_a_real_audit_action" as any,
      details: { op: "chat_admin_share_revoked", sharedConversationId: share.body.id },
      ipAddress: null,
      userAgent: null,
      userId: MIA.id,
      username: MIA.username,
    };
    // CHECK-violating action → the whole transaction rolls back and the
    // capability keeps working.
    await expect(
      storage.deleteSharedConversation(share.body.id, { audit: poisonedAudit }),
    ).rejects.toThrow();
    expect(await storage.getSharedConversation(share.body.shareToken)).toBeDefined();

    // Control: a VALID payload commits the delete and its chain row together.
    await storage.deleteSharedConversation(share.body.id, {
      audit: { ...poisonedAudit, action: "file_deleted" },
    });
    expect(await storage.getSharedConversation(share.body.shareToken)).toBeUndefined();
    const chained = await auditRows(
      (r) =>
        r.action === "file_deleted" &&
        r.details?.op === "chat_admin_share_revoked" &&
        r.details?.sharedConversationId === share.body.id,
    );
    expect(chained).toHaveLength(1);
  }, 30_000);
});

describe("chat wizard ownership hardening (Task #533)", () => {
  it("rejects a client-supplied owner at the validation layer, on create and PATCH", async () => {
    const before = await request(app).get("/api/chat/wizards");
    const res = await request(app)
      .post("/api/chat/wizards")
      .send({ wizardType: "upload-workflow", totalSteps: 5, userId: BOB.id });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain("userId");

    // userId: null is a PRESENT key and must be rejected too.
    const resNull = await request(app)
      .post("/api/chat/wizards")
      .send({ wizardType: "upload-workflow", totalSteps: 5, userId: null });
    expect(resNull.status).toBe(400);

    const after = await request(app).get("/api/chat/wizards");
    expect(after.body.length).toBe(before.body.length); // nothing persisted

    // PATCH carrying userId → 400 before route logic; owner unchanged.
    const wizardId = await createWizard(ALICE);
    const patch = await request(app)
      .patch(`/api/chat/wizards/${wizardId}`)
      .send({ userId: BOB.id });
    expect(patch.status).toBe(400);
    const read = await request(app).get(`/api/chat/wizards/${wizardId}`);
    expect(read.body.userId).toBe(ALICE.id);
  }, 30_000);

  it("gives non-admins a uniform 404 on cross-user wizard access — nothing written, nothing audited", async () => {
    const wizardId = await createWizard(ALICE);

    mocks.user = { ...BOB };
    const get = await request(app).get(`/api/chat/wizards/${wizardId}`);
    expect(get.status).toBe(404); // never 403 — existence must not leak
    const patch = await request(app)
      .patch(`/api/chat/wizards/${wizardId}`)
      .send({ currentStep: 4 });
    expect(patch.status).toBe(404);

    // The list stays pinned to Bob even with an explicit param.
    const pinned = await request(app).get("/api/chat/wizards").query({ userId: ALICE.id });
    expect(pinned.status).toBe(200);
    expect(pinned.body.map((w: any) => w.id)).not.toContain(wizardId);

    // Nothing changed for the owner…
    mocks.user = { ...ALICE };
    const read = await request(app).get(`/api/chat/wizards/${wizardId}`);
    expect(read.body.currentStep).toBe(1);
    // …and non-admin probes never populate the chain.
    const rows = await auditRows((r) => r.details?.wizardId === wizardId);
    expect(rows).toHaveLength(0);
  }, 30_000);

  it("audits admin cross-user wizard reads and lists on the real chain; owner access stays silent", async () => {
    const wizardId = await createWizard(ALICE);

    mocks.user = { ...MIA };
    const get = await request(app).get(`/api/chat/wizards/${wizardId}`);
    expect(get.status).toBe(200);
    expect(get.body.userId).toBe(ALICE.id);

    const readRows = await auditRows(
      (r) => r.action === "file_downloaded" && r.details?.op === "chat_admin_read" && r.details?.wizardId === wizardId,
    );
    expect(readRows).toHaveLength(1);
    expect(readRows[0].details.surface).toBe("wizard_get");
    expect(readRows[0].details.ownerUserId).toBe(ALICE.id);
    expect(readRows[0].username).toBe(MIA.username);
    expect(readRows[0].rowHash).toMatch(/^[0-9a-f]{64}$/); // real chain writer

    // No param → the admin's OWN wizards, unaudited.
    const own = await request(app).get("/api/chat/wizards");
    expect(own.status).toBe(200);
    expect(own.body.map((w: any) => w.id)).not.toContain(wizardId);

    // Explicit target → that user's wizards, audited.
    const cross = await request(app).get("/api/chat/wizards").query({ userId: ALICE.id });
    expect(cross.status).toBe(200);
    expect(cross.body.map((w: any) => w.id)).toContain(wizardId);
    const listRows = await auditRows(
      (r) =>
        r.action === "file_downloaded" &&
        r.details?.op === "chat_admin_list" &&
        r.details?.surface === "wizard_list" &&
        r.details?.requestedUserId === ALICE.id,
    );
    expect(listRows.length).toBeGreaterThanOrEqual(1);
    expect(listRows[0].userId).toBe(MIA.id);
    expect(typeof listRows[0].details.count).toBe("number");

    // The owner's own accesses above produced no rows at all.
    const aliceRows = await auditRows(
      (r) => r.details?.wizardId === wizardId && r.userId === ALICE.id,
    );
    expect(aliceRows).toHaveLength(0);
  }, 30_000);

  it("refuses admin cross-user wizard writes with 403 and audits the denial", async () => {
    const wizardId = await createWizard(ALICE);

    mocks.user = { ...MIA };
    const patch = await request(app)
      .patch(`/api/chat/wizards/${wizardId}`)
      .send({ currentStep: 3 });
    expect(patch.status).toBe(403);
    expect(patch.body.code).toBe("CHAT_ADMIN_WRITE_BLOCKED");

    // Nothing changed for the owner.
    mocks.user = { ...ALICE };
    const read = await request(app).get(`/api/chat/wizards/${wizardId}`);
    expect(read.body.currentStep).toBe(1);

    const denials = await auditRows(
      (r) =>
        r.action === "abac_scope_denied" &&
        r.details?.op === "chat_admin_write_denied" &&
        r.details?.wizardId === wizardId,
    );
    expect(denials).toHaveLength(1);
    expect(denials[0].details.surface).toBe("wizard_update");
    expect(denials[0].details.ownerUserId).toBe(ALICE.id);
    expect(denials[0].userId).toBe(MIA.id);
    expect(denials[0].rowHash).toMatch(/^[0-9a-f]{64}$/);
  }, 30_000);

  it("refuses linking a wizard to another user's conversation, at the route and in storage", async () => {
    const bobConvo = await createConversation(BOB, "bob's conversation");
    const aliceConvo = await createConversation(ALICE, "alice's conversation");

    // Create linked to Bob's conversation → uniform 404, nothing persisted.
    const before = await request(app).get("/api/chat/wizards");
    const cross = await request(app)
      .post("/api/chat/wizards")
      .send({ wizardType: "upload-workflow", totalSteps: 5, conversationId: bobConvo });
    expect(cross.status).toBe(404);
    const ghost = await request(app)
      .post("/api/chat/wizards")
      .send({ wizardType: "upload-workflow", totalSteps: 5, conversationId: "ghost-conversation" });
    expect(ghost.status).toBe(404);
    const after = await request(app).get("/api/chat/wizards");
    expect(after.body.length).toBe(before.body.length);

    // Re-parenting an existing wizard onto Bob's conversation → 404, unchanged.
    const wizardId = await createWizard(ALICE);
    const repoint = await request(app)
      .patch(`/api/chat/wizards/${wizardId}`)
      .send({ conversationId: bobConvo });
    expect(repoint.status).toBe(404);
    const read = await request(app).get(`/api/chat/wizards/${wizardId}`);
    expect(read.body.conversationId ?? null).toBeNull();

    // Linking to the caller's OWN conversation works end-to-end.
    const linked = await request(app)
      .post("/api/chat/wizards")
      .send({ wizardType: "upload-workflow", totalSteps: 5, conversationId: aliceConvo });
    expect(linked.status).toBe(201);
    expect(linked.body.conversationId).toBe(aliceConvo);
    expect(linked.body.userId).toBe(ALICE.id);
  }, 30_000);

  it("enforces the wizard storage guards even without any route middleware", async () => {
    const bobConvo = await createConversation(BOB, "bob storage-guard convo");
    const wizardId = await createWizard(ALICE);

    // Ownership reassignment refused at the storage layer.
    await expect(
      storage.updateChatWizard(wizardId, { userId: "attacker" } as any),
    ).rejects.toThrow(/ownership is immutable/);

    // Create under a nonexistent parent conversation refused.
    await expect(
      storage.createChatWizard({
        wizardType: "upload-workflow",
        totalSteps: 5,
        conversationId: "ghost-conversation",
        userId: ALICE.id,
      }),
    ).rejects.toThrow(/does not exist/);

    // Create under a parent owned by someone else refused (strict compare).
    await expect(
      storage.createChatWizard({
        wizardType: "upload-workflow",
        totalSteps: 5,
        conversationId: bobConvo,
        userId: ALICE.id,
      }),
    ).rejects.toThrow(/belongs to a different user/);

    // Update with a mismatched owner assertion refused; matching works.
    await expect(
      storage.updateChatWizard(wizardId, { currentStep: 9 }, { expectOwnerUserId: BOB.id }),
    ).rejects.toThrow(/belongs to a different user/);

    // Re-parenting onto someone else's conversation refused even WITHOUT an
    // owner assertion — the check runs against the persisted owner.
    await expect(
      storage.updateChatWizard(wizardId, { conversationId: bobConvo }),
    ).rejects.toThrow(/belongs to a different user/);

    const ok = await storage.updateChatWizard(
      wizardId,
      { currentStep: 9 },
      { expectOwnerUserId: ALICE.id },
    );
    expect(ok?.currentStep).toBe(9);

    // Missing wizard resolves undefined (route 404), never a throw.
    await expect(
      storage.updateChatWizard("ghost-wizard", { currentStep: 1 }, { expectOwnerUserId: ALICE.id }),
    ).resolves.toBeUndefined();

    // Owner intact end-to-end.
    const wizard = await storage.getChatWizard(wizardId);
    expect(wizard?.userId).toBe(ALICE.id);
  }, 30_000);
});

describe("user preferences ownership hardening (Task #533)", () => {
  it("rejects a client-supplied owner at the validation layer — for admins too", async () => {
    // Non-admin naming someone else.
    const asOther = await request(app)
      .post("/api/user-preferences")
      .send({ chatbotVoiceEnabled: 1, userId: BOB.id });
    expect(asOther.status).toBe(400);
    expect(JSON.stringify(asOther.body)).toContain("userId");

    // Even naming YOURSELF is rejected — the key itself is forbidden.
    const asSelf = await request(app)
      .post("/api/user-preferences")
      .send({ chatbotVoiceEnabled: 1, userId: ALICE.id });
    expect(asSelf.status).toBe(400);

    // Present-but-null is rejected too.
    const asNull = await request(app)
      .post("/api/user-preferences")
      .send({ chatbotVoiceEnabled: 1, userId: null });
    expect(asNull.status).toBe(400);

    // Admin body-targeting is gone: the :userId routes are the only
    // admin path to another user's preferences.
    mocks.user = { ...MIA };
    const adminTargeted = await request(app)
      .post("/api/user-preferences")
      .send({ chatbotVoiceEnabled: 1, userId: ALICE.id });
    expect(adminTargeted.status).toBe(400);

    // None of the rejected writes persisted anything for Bob.
    mocks.user = { ...BOB };
    const bobPrefs = await request(app).get(`/api/user-preferences/${BOB.id}`);
    expect(bobPrefs.status).toBe(200);
    expect(bobPrefs.body.chatbotVoiceEnabled).toBe(0); // pristine defaults
  }, 30_000);

  it("writes preferences under the authenticated actor and upserts in place", async () => {
    const created = await request(app)
      .post("/api/user-preferences")
      .send({ chatbotVoiceEnabled: 1 });
    expect(created.status).toBe(201);
    expect(created.body.userId).toBe(ALICE.id); // owner is server-stamped

    // Second write updates the SAME row (keyed by owner), no duplicate.
    const updated = await request(app)
      .post("/api/user-preferences")
      .send({ chatbotVoiceEnabled: 0, chatbotProactiveAlerts: 0 });
    expect(updated.status).toBe(201);
    expect(updated.body.userId).toBe(ALICE.id);
    expect(updated.body.id).toBe(created.body.id);
    expect(updated.body.chatbotVoiceEnabled).toBe(0);

    const read = await request(app).get(`/api/user-preferences/${ALICE.id}`);
    expect(read.body.chatbotVoiceEnabled).toBe(0);
    expect(read.body.chatbotProactiveAlerts).toBe(0);
  }, 30_000);

  it("keeps non-admins out of other users' preferences via the URL-scoped routes", async () => {
    mocks.user = { ...BOB };
    const read = await request(app).get(`/api/user-preferences/${ALICE.id}`);
    expect(read.status).toBe(403); // route guard: target comes from the URL

    const terminology = await request(app)
      .patch(`/api/user-preferences/${ALICE.id}/terminology`)
      .send({ QVD: "bob's rewrite" });
    expect(terminology.status).toBe(403);

    const recent = await request(app)
      .patch(`/api/user-preferences/${ALICE.id}/recent-pages`)
      .send({ page: "/bob-was-here" });
    expect(recent.status).toBe(403);

    // Nothing landed on Alice's row.
    mocks.user = { ...ALICE };
    const alice = await request(app).get(`/api/user-preferences/${ALICE.id}`);
    expect(JSON.stringify(alice.body.customTerminology ?? {})).not.toContain("bob's rewrite");
    expect(JSON.stringify(alice.body.recentPages ?? [])).not.toContain("/bob-was-here");

    // Admin support access through the URL-scoped route remains available.
    mocks.user = { ...MIA };
    const support = await request(app).get(`/api/user-preferences/${ALICE.id}`);
    expect(support.status).toBe(200);
  }, 30_000);

  it("keys the storage upsert by the server-supplied owner — cross-account writes cannot collide", async () => {
    const alice = await storage.upsertUserPreferences({
      userId: ALICE.id,
      chatbotAutoSuggestions: 0,
    });
    expect(alice.userId).toBe(ALICE.id);

    const bob = await storage.upsertUserPreferences({
      userId: BOB.id,
      chatbotVoiceEnabled: 1,
    });
    expect(bob.userId).toBe(BOB.id);
    expect(bob.id).not.toBe(alice.id);

    // Bob's write did not leak into Alice's row.
    const aliceAfter = await storage.getUserPreferences(ALICE.id);
    expect(aliceAfter?.chatbotAutoSuggestions).toBe(0);
    expect(aliceAfter?.id).toBe(alice.id);
  }, 30_000);
});

describe("notification preferences ownership hardening (Task #536)", () => {
  it("rejects a client-supplied owner at the validation layer — for admins too", async () => {
    const asOther = await request(app)
      .post("/api/notification-preferences")
      .send({ emailEnabled: "true", userId: BOB.id });
    expect(asOther.status).toBe(400);
    expect(JSON.stringify(asOther.body)).toContain("userId");

    // Present-but-null is rejected too — the key itself is forbidden.
    const asNull = await request(app)
      .post("/api/notification-preferences")
      .send({ emailEnabled: "true", userId: null });
    expect(asNull.status).toBe(400);

    // Admin body-targeting is equally rejected: per-user admin writes go
    // through the URL-scoped route, where the target is middleware-checked
    // evidence rather than a body field.
    mocks.user = { ...MIA };
    const adminTargeted = await request(app)
      .post("/api/notification-preferences")
      .send({ emailEnabled: "true", userId: ALICE.id });
    expect(adminTargeted.status).toBe(400);

    // None of the rejected writes persisted anything.
    expect(await storage.getNotificationPreferences(ALICE.id)).toBeUndefined();
    expect(await storage.getNotificationPreferences(BOB.id)).toBeUndefined();
  }, 30_000);

  it("pins a non-admin body write to the authenticated actor", async () => {
    const created = await request(app)
      .post("/api/notification-preferences")
      .send({ emailEnabled: "true", emailAddress: "alice@example.org" });
    expect(created.status).toBe(201);
    expect(created.body.userId).toBe(ALICE.id); // owner is server-stamped

    const row = await storage.getNotificationPreferences(ALICE.id);
    expect(row?.emailAddress).toBe("alice@example.org");
    // Nothing leaked into the shared default bucket.
    expect(await storage.getNotificationPreferences("default")).toBeUndefined();
  }, 30_000);

  it("routes an admin body write to the shared default bucket (symmetric with GET)", async () => {
    mocks.user = { ...MIA };
    const res = await request(app)
      .post("/api/notification-preferences")
      .send({ emailEnabled: "false" });
    expect(res.status).toBe(201);
    expect(res.body.userId).toBe("default");
    expect(await storage.getNotificationPreferences("default")).toBeDefined();
  }, 30_000);

  it("URL-scoped writes: self allowed; cross-user and the default bucket 403 for non-admins; admin support path works", async () => {
    mocks.user = { ...BOB };
    const self = await request(app)
      .post(`/api/notification-preferences/${BOB.id}`)
      .send({ emailEnabled: "true" });
    expect(self.status).toBe(201);
    expect(self.body.userId).toBe(BOB.id);

    const cross = await request(app)
      .post(`/api/notification-preferences/${ALICE.id}`)
      .send({ emailEnabled: "true", emailAddress: "bob-was-here@example.org" });
    expect(cross.status).toBe(403);

    const sharedBucket = await request(app)
      .post("/api/notification-preferences/default")
      .send({ emailEnabled: "true" });
    expect(sharedBucket.status).toBe(403);

    // Alice's row is untouched by the refused writes.
    const alice = await storage.getNotificationPreferences(ALICE.id);
    expect(alice?.emailAddress ?? "").not.toContain("bob-was-here");

    // Admin support access through the URL-scoped route stays available.
    mocks.user = { ...MIA };
    const support = await request(app)
      .post(`/api/notification-preferences/${ALICE.id}`)
      .send({ emailEnabled: "false" });
    expect(support.status).toBe(201);
    expect(support.body.userId).toBe(ALICE.id);
  }, 30_000);
});

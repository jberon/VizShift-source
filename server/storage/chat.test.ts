/**
 * SQL Server / Kysely-shape unit tests for `createChatMethods`.
 * Re-platformed from Drizzle mocks — see `server/storage/__test__/kyselyMock.ts`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createKyselyMockDb, buildSqlMock } from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("kysely");
  return buildSqlMock(actual);
});

import { createChatMethods } from "./chat";

function createMockStorage() {
  return {
    getUserPreferences: vi.fn(),
  } as any;
}

describe("createChatMethods", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let mockStorage: ReturnType<typeof createMockStorage>;
  let methods: ReturnType<typeof createChatMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    mockStorage = createMockStorage();
    methods = createChatMethods(db as any, () => mockStorage);
  });

  describe("getChatConversations", () => {
    it("returns all conversations when no userId", async () => {
      db.queueExecute([{ id: "1", is_active: true, message_count: 0, created_at: new Date(), updated_at: new Date() }]);
      const result = await methods.getChatConversations();
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("1");
    });

    it("returns conversations filtered by userId", async () => {
      db.queueExecute([{ id: "1", user_id: "u1", is_active: true, message_count: 0, created_at: new Date(), updated_at: new Date() }]);
      const result = await methods.getChatConversations("u1");
      expect(result[0].userId).toBe("u1");
    });
  });

  describe("getChatConversation", () => {
    it("returns a conversation by id", async () => {
      db.queueTakeFirst({ id: "1", title: "Test", is_active: true, message_count: 0, created_at: new Date(), updated_at: new Date() });
      const result = await methods.getChatConversation("1");
      expect(result?.id).toBe("1");
      expect(result?.title).toBe("Test");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getChatConversation("nope")).toBeUndefined();
    });
  });

  describe("createChatConversation", () => {
    it("creates and returns a conversation (owner is an explicit required field — Task #246)", async () => {
      db.queueTakeFirstOrThrow({ id: "1", title: "New Chat", user_id: "u1", is_active: true, message_count: 0, created_at: new Date(), updated_at: new Date() });
      const result = await methods.createChatConversation({ title: "New Chat", userId: "u1" });
      expect(result.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("chat_conversations");
    });

    // Task #534 — the owner is mandatory. Under the strict owner compare a
    // NULL-owner conversation matches no user (invisible zombie data), so
    // creation fails BEFORE any INSERT reaches the table.
    it("rejects userId: null without touching the table", async () => {
      await expect(
        methods.createChatConversation({ title: "zombie", userId: null } as any),
      ).rejects.toThrow(/owner userId is required/);
      expect(db.insertInto).not.toHaveBeenCalled();
    });

    it("rejects a missing/undefined userId", async () => {
      await expect(
        methods.createChatConversation({ title: "zombie" } as any),
      ).rejects.toThrow(/owner userId is required/);
      expect(db.insertInto).not.toHaveBeenCalled();
    });

    it("rejects an empty or whitespace-only userId", async () => {
      await expect(
        methods.createChatConversation({ title: "zombie", userId: "   " } as any),
      ).rejects.toThrow(/owner userId is required/);
      expect(db.insertInto).not.toHaveBeenCalled();
    });
  });

  describe("updateChatConversation", () => {
    it("updates and returns a conversation", async () => {
      db.queueTakeFirst({ id: "1", title: "Updated", is_active: true, message_count: 0, created_at: new Date(), updated_at: new Date() });
      const result = await methods.updateChatConversation("1", { title: "Updated" } as any);
      expect(result?.title).toBe("Updated");
      expect(db.updateTable).toHaveBeenCalledWith("chat_conversations");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.updateChatConversation("x", {} as any)).toBeUndefined();
    });

    // Task #246 — ownership is immutable at the storage layer, even for
    // callers that bypass route middleware entirely.
    it("throws when updates carry a userId, without touching the table", async () => {
      await expect(
        methods.updateChatConversation("1", { userId: "attacker" } as any),
      ).rejects.toThrow(/ownership is immutable/);
      expect(db.updateTable).not.toHaveBeenCalled();
    });

    it("throws for userId: null too (present key, not just truthy values)", async () => {
      await expect(
        methods.updateChatConversation("1", { userId: null } as any),
      ).rejects.toThrow(/ownership is immutable/);
      expect(db.updateTable).not.toHaveBeenCalled();
    });
  });

  describe("deleteChatConversation", () => {
    it("deletes a conversation", async () => {
      await methods.deleteChatConversation("1");
      expect(db.deleteFrom).toHaveBeenCalledWith("chat_conversations");
    });
  });

  describe("getChatMessages", () => {
    it("returns messages for a conversation", async () => {
      db.queueExecute([{ id: "1", conversation_id: "c1", role: "user", content: "hi", created_at: new Date() }]);
      const result = await methods.getChatMessages("c1");
      expect(result[0].conversationId).toBe("c1");
    });
  });

  describe("createChatMessage", () => {
    // Task #246 — the insert is preceded by a parent-conversation lookup
    // (existence + optional owner assertion), so every test queues the
    // parent SELECT first.
    const parentRow = { id: "c1", user_id: "u1", is_active: true, message_count: 0, created_at: new Date(), updated_at: new Date() };

    it("creates a message and updates the conversation message_count", async () => {
      db.queueTakeFirst(parentRow);
      db.queueTakeFirstOrThrow({ id: "1", conversation_id: "c1", role: "user", content: "Hello", created_at: new Date() });
      const result = await methods.createChatMessage({ conversationId: "c1", role: "user", content: "Hello" } as any);
      expect(result.id).toBe("1");
      expect(db.selectFrom).toHaveBeenCalledWith("chat_conversations");
      expect(db.insertInto).toHaveBeenCalledWith("chat_messages");
      expect(db.updateTable).toHaveBeenCalledWith("chat_conversations");
    });

    it("throws when the parent conversation does not exist, inserting nothing", async () => {
      db.queueTakeFirst(undefined);
      await expect(
        methods.createChatMessage({ conversationId: "ghost", role: "user", content: "x" } as any),
      ).rejects.toThrow(/does not exist/);
      expect(db.insertInto).not.toHaveBeenCalled();
    });

    it("throws when expectOwnerUserId does not match the parent owner, inserting nothing", async () => {
      db.queueTakeFirst(parentRow);
      await expect(
        methods.createChatMessage(
          { conversationId: "c1", role: "user", content: "x" } as any,
          { expectOwnerUserId: "someone-else" },
        ),
      ).rejects.toThrow(/belongs to a different user/);
      expect(db.insertInto).not.toHaveBeenCalled();
    });

    it("fails closed for a legacy ownerless parent when an owner is expected", async () => {
      db.queueTakeFirst({ ...parentRow, user_id: null });
      await expect(
        methods.createChatMessage(
          { conversationId: "c1", role: "user", content: "x" } as any,
          { expectOwnerUserId: "u1" },
        ),
      ).rejects.toThrow(/belongs to a different user/);
      expect(db.insertInto).not.toHaveBeenCalled();
    });

    it("inserts when expectOwnerUserId matches the parent owner", async () => {
      db.queueTakeFirst(parentRow);
      db.queueTakeFirstOrThrow({ id: "1", conversation_id: "c1", role: "user", content: "Hello", created_at: new Date() });
      const result = await methods.createChatMessage(
        { conversationId: "c1", role: "user", content: "Hello" } as any,
        { expectOwnerUserId: "u1" },
      );
      expect(result.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("chat_messages");
    });
  });

  describe("updateChatMessageFeedback", () => {
    it("updates message feedback", async () => {
      db.queueTakeFirst({ id: "1", conversation_id: "c1", role: "assistant", content: "x", feedback_rating: 5, feedback_note: "Great", created_at: new Date() });
      const result = await methods.updateChatMessageFeedback("1", 5, "Great");
      expect(result?.feedbackRating).toBe(5);
      expect(db.updateTable).toHaveBeenCalledWith("chat_messages");
    });
  });

  describe("getUserPreferences", () => {
    it("returns mapped preferences for a user", async () => {
      db.queueTakeFirst({ id: "1", user_id: "u1" });
      const result = await methods.getUserPreferences("u1");
      expect(result?.userId).toBe("u1");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getUserPreferences("nope")).toBeUndefined();
    });
  });

  describe("upsertUserPreferences", () => {
    it("creates when no userId", async () => {
      db.queueTakeFirstOrThrow({ id: "1" });
      const result = await methods.upsertUserPreferences({} as any);
      expect(result.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("user_preferences");
    });

    it("updates when existing preferences found", async () => {
      mockStorage.getUserPreferences.mockResolvedValueOnce({ id: "1", userId: "u1" });
      db.queueTakeFirstOrThrow({ id: "1", user_id: "u1" });
      const result = await methods.upsertUserPreferences({ userId: "u1" } as any);
      expect(result.id).toBe("1");
      expect(db.updateTable).toHaveBeenCalledWith("user_preferences");
    });

    it("creates when userId provided but no existing preferences", async () => {
      mockStorage.getUserPreferences.mockResolvedValueOnce(undefined);
      db.queueTakeFirstOrThrow({ id: "1", user_id: "u1" });
      const result = await methods.upsertUserPreferences({ userId: "u1" } as any);
      expect(result.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("user_preferences");
    });
  });

  describe("updateCustomTerminology", () => {
    it("merges terminology with existing preferences", async () => {
      mockStorage.getUserPreferences.mockResolvedValueOnce({ id: "1", userId: "u1", customTerminology: { old: "value" } });
      db.queueTakeFirst({ id: "1", user_id: "u1", custom_terminology: JSON.stringify({ old: "value", new: "term" }) });
      const result = await methods.updateCustomTerminology("u1", { new: "term" });
      expect(result?.id).toBe("1");
      expect(db.updateTable).toHaveBeenCalledWith("user_preferences");
    });

    it("creates new preferences when none exist", async () => {
      mockStorage.getUserPreferences.mockResolvedValueOnce(undefined);
      db.queueTakeFirstOrThrow({ id: "1", user_id: "u1", custom_terminology: JSON.stringify({ key: "val" }) });
      const result = await methods.updateCustomTerminology("u1", { key: "val" });
      expect(result?.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("user_preferences");
    });
  });

  describe("addRecentPage", () => {
    it("adds page to existing preferences", async () => {
      mockStorage.getUserPreferences.mockResolvedValueOnce({ id: "1", userId: "u1", recentPages: ["/old"] });
      db.queueTakeFirst({ id: "1", user_id: "u1", recent_pages: JSON.stringify(["/new", "/old"]) });
      const result = await methods.addRecentPage("u1", "/new");
      expect(result?.id).toBe("1");
      expect(db.updateTable).toHaveBeenCalledWith("user_preferences");
    });

    it("creates preferences when none exist", async () => {
      mockStorage.getUserPreferences.mockResolvedValueOnce(undefined);
      db.queueTakeFirstOrThrow({ id: "1", user_id: "u1", recent_pages: JSON.stringify(["/page"]) });
      const result = await methods.addRecentPage("u1", "/page");
      expect(result?.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("user_preferences");
    });
  });

  describe("getSmartAlerts", () => {
    it("returns all alerts when no status", async () => {
      db.queueExecute([{ id: "1", alert_type: "stalled_job", status: "active", created_at: new Date() }]);
      const result = await methods.getSmartAlerts();
      expect(result[0].id).toBe("1");
    });

    it("returns alerts filtered by status", async () => {
      db.queueExecute([{ id: "1", alert_type: "stalled_job", status: "active", created_at: new Date() }]);
      const result = await methods.getSmartAlerts("active");
      expect(result[0].status).toBe("active");
    });
  });

  describe("getSmartAlertByJobId", () => {
    it("returns alert for job and type", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1", alert_type: "stalled_job", status: "active", created_at: new Date() });
      const result = await methods.getSmartAlertByJobId("j1", "stalled_job");
      expect(result?.id).toBe("1");
    });
  });

  describe("createSmartAlert", () => {
    it("creates and returns an alert", async () => {
      db.queueTakeFirstOrThrow({ id: "1", alert_type: "stalled_job", status: "active", created_at: new Date() });
      const result = await methods.createSmartAlert({ alertType: "stalled_job" } as any);
      expect(result.id).toBe("1");
    });
  });

  describe("acknowledgeSmartAlert", () => {
    it("acknowledges an alert", async () => {
      db.queueTakeFirst({ id: "1", alert_type: "stalled_job", status: "acknowledged", created_at: new Date() });
      const result = await methods.acknowledgeSmartAlert("1", "admin");
      expect(result?.status).toBe("acknowledged");
      expect(db.updateTable).toHaveBeenCalledWith("smart_alerts");
    });
  });

  describe("resolveSmartAlert", () => {
    it("resolves an alert", async () => {
      db.queueTakeFirst({ id: "1", alert_type: "stalled_job", status: "resolved", created_at: new Date() });
      const result = await methods.resolveSmartAlert("1");
      expect(result?.status).toBe("resolved");
    });
  });

  describe("dismissSmartAlert", () => {
    it("dismisses an alert", async () => {
      db.queueTakeFirst({ id: "1", alert_type: "stalled_job", status: "dismissed", created_at: new Date() });
      const result = await methods.dismissSmartAlert("1");
      expect(result?.status).toBe("dismissed");
    });
  });

  describe("getChatWizards", () => {
    it("returns all wizards when no userId", async () => {
      db.queueExecute([{ id: "1", created_at: new Date() }]);
      const result = await methods.getChatWizards();
      expect(result[0].id).toBe("1");
    });

    it("returns wizards filtered by userId", async () => {
      db.queueExecute([{ id: "1", user_id: "u1", created_at: new Date() }]);
      const result = await methods.getChatWizards("u1");
      expect(result[0].userId).toBe("u1");
    });
  });

  describe("getChatWizard", () => {
    it("returns a wizard by id", async () => {
      db.queueTakeFirst({ id: "1", created_at: new Date() });
      const result = await methods.getChatWizard("1");
      expect(result?.id).toBe("1");
    });
  });

  describe("createChatWizard", () => {
    it("creates and returns a wizard", async () => {
      db.queueTakeFirstOrThrow({ id: "1", created_at: new Date() });
      const result = await methods.createChatWizard({} as any);
      expect(result.id).toBe("1");
    });
  });

  describe("updateChatWizard", () => {
    it("updates and returns a wizard", async () => {
      db.queueTakeFirst({ id: "1", status: "completed", created_at: new Date() });
      const result = await methods.updateChatWizard("1", { status: "completed" } as any);
      expect(result?.status).toBe("completed");
    });
  });

  describe("createSharedConversation", () => {
    it("creates and returns a shared conversation", async () => {
      db.queueTakeFirstOrThrow({ id: "1", share_token: "abc123", created_at: new Date() });
      const result = await methods.createSharedConversation({ shareToken: "abc123" } as any);
      expect(result.shareToken).toBe("abc123");
    });
  });

  describe("getSharedConversation", () => {
    it("returns a shared conversation by token", async () => {
      db.queueTakeFirst({ id: "1", share_token: "abc123", created_at: new Date() });
      const result = await methods.getSharedConversation("abc123");
      expect(result?.shareToken).toBe("abc123");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getSharedConversation("nope")).toBeUndefined();
    });
  });

  describe("incrementSharedConversationAccess", () => {
    it("issues an UPDATE on shared_conversations", async () => {
      await methods.incrementSharedConversationAccess("1");
      expect(db.updateTable).toHaveBeenCalledWith("shared_conversations");
    });
  });
});

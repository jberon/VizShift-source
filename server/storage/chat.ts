import { sql } from "kysely";
import type {
  ChatConversation,
  InsertChatConversation,
  ChatMessage,
  InsertChatMessage,
  UserPreferences,
  InsertUserPreferences,
  SmartAlert,
  InsertSmartAlert,
  ChatWizard,
  InsertChatWizard,
  SharedConversation,
  InsertSharedConversation,
} from "@shared/schema";
import type { AppDatabase } from "../db";
import { returnAll } from "../db/sqlCompat";
import { appendAuditLogsInTrx, type AuditWritePayload } from "../audit/chain";
import type { IStorage } from "./types";

type AlertStatus = "active" | "acknowledged" | "resolved" | "dismissed";
type AlertType =
  | "stalled_job"
  | "failed_job"
  | "approaching_deadline"
  | "high_complexity"
  | "data_quality_issue"
  | "performance_degradation"
  | "capacity_warning"
  | "compliance_risk";

// ── JSON helpers ─────────────────────────────────────────────────────
function jsonOut<T = unknown>(s: string | null | undefined): T | null {
  if (s === null || s === undefined) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

function jsonIn(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  return JSON.stringify(v);
}

// ── Mappers ──────────────────────────────────────────────────────────
function toChatConversation(r: any): ChatConversation {
  return {
    id: r.id,
    userId: r.user_id ?? null,
    title: r.title ?? null,
    isActive: r.is_active,
    lastMessageAt: r.last_message_at ?? null,
    messageCount: r.message_count,
    metadata: jsonOut(r.metadata),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function toChatMessage(r: any): ChatMessage {
  return {
    id: r.id,
    conversationId: r.conversation_id,
    role: r.role,
    content: r.content,
    suggestions: jsonOut<string[]>(r.suggestions),
    feedbackRating: r.feedback_rating ?? null,
    feedbackNote: r.feedback_note ?? null,
    metadata: jsonOut(r.metadata),
    createdAt: r.created_at,
  };
}

function toUserPreferences(r: any): UserPreferences {
  return {
    id: r.id,
    userId: r.user_id ?? null,
    chatbotVoiceEnabled: r.chatbot_voice_enabled,
    chatbotAutoSuggestions: r.chatbot_auto_suggestions,
    chatbotProactiveAlerts: r.chatbot_proactive_alerts,
    customTerminology: jsonOut(r.custom_terminology),
    learnedPatterns: jsonOut(r.learned_patterns),
    favoriteActions: jsonOut<string[]>(r.favorite_actions),
    recentPages: jsonOut<string[]>(r.recent_pages),
    dashboardLayout: jsonOut(r.dashboard_layout),
    pinnedMetrics: jsonOut<string[]>(r.pinned_metrics),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function toSmartAlert(r: any): SmartAlert {
  return {
    id: r.id,
    alertType: r.alert_type,
    severity: r.severity,
    status: r.status,
    title: r.title,
    message: r.message,
    actionUrl: r.action_url ?? null,
    actionLabel: r.action_label ?? null,
    jobId: r.job_id ?? null,
    phaseId: r.phase_id ?? null,
    detectedAt: r.detected_at,
    acknowledgedAt: r.acknowledged_at ?? null,
    acknowledgedBy: r.acknowledged_by ?? null,
    resolvedAt: r.resolved_at ?? null,
    metadata: jsonOut(r.metadata),
  };
}

function toChatWizard(r: any): ChatWizard {
  return {
    id: r.id,
    conversationId: r.conversation_id ?? null,
    userId: r.user_id ?? null,
    wizardType: r.wizard_type,
    currentStep: r.current_step,
    totalSteps: r.total_steps,
    status: r.status,
    stepData: jsonOut(r.step_data),
    startedAt: r.started_at,
    completedAt: r.completed_at ?? null,
  };
}

function toSharedConversation(r: any): SharedConversation {
  return {
    id: r.id,
    conversationId: r.conversation_id,
    shareToken: r.share_token,
    sharedBy: r.shared_by ?? null,
    expiresAt: r.expires_at ?? null,
    accessCount: r.access_count,
    isPublic: r.is_public,
    createdAt: r.created_at,
  };
}

// ── camelCase → snake_case insert/update reshapers ───────────────────
function chatConversationInsert(
  c: (InsertChatConversation & { userId?: string | null }) | Partial<ChatConversation>,
): any {
  const out: Record<string, unknown> = {};
  if (c.userId !== undefined) out.user_id = c.userId;
  if (c.title !== undefined) out.title = c.title;
  if (c.isActive !== undefined) out.is_active = c.isActive;
  if (c.lastMessageAt !== undefined) out.last_message_at = c.lastMessageAt;
  if (c.messageCount !== undefined) out.message_count = c.messageCount;
  if (c.metadata !== undefined) out.metadata = jsonIn(c.metadata);
  return out;
}

function chatMessageInsert(m: InsertChatMessage): any {
  const out: Record<string, unknown> = {
    conversation_id: m.conversationId,
    role: m.role,
    content: m.content,
  };
  if (m.suggestions !== undefined) out.suggestions = jsonIn(m.suggestions);
  if (m.feedbackRating !== undefined) out.feedback_rating = m.feedbackRating;
  if (m.feedbackNote !== undefined) out.feedback_note = m.feedbackNote;
  if (m.metadata !== undefined) out.metadata = jsonIn(m.metadata);
  return out;
}

function userPreferencesInsert(
  p: (InsertUserPreferences & { userId?: string | null }) | Partial<UserPreferences>,
): any {
  const out: Record<string, unknown> = {};
  if (p.userId !== undefined) out.user_id = p.userId;
  if ((p as any).chatbotVoiceEnabled !== undefined) out.chatbot_voice_enabled = (p as any).chatbotVoiceEnabled;
  if ((p as any).chatbotAutoSuggestions !== undefined) out.chatbot_auto_suggestions = (p as any).chatbotAutoSuggestions;
  if ((p as any).chatbotProactiveAlerts !== undefined) out.chatbot_proactive_alerts = (p as any).chatbotProactiveAlerts;
  if ((p as any).customTerminology !== undefined) out.custom_terminology = jsonIn((p as any).customTerminology);
  if ((p as any).learnedPatterns !== undefined) out.learned_patterns = jsonIn((p as any).learnedPatterns);
  if ((p as any).favoriteActions !== undefined) out.favorite_actions = jsonIn((p as any).favoriteActions);
  if ((p as any).recentPages !== undefined) out.recent_pages = jsonIn((p as any).recentPages);
  if ((p as any).dashboardLayout !== undefined) out.dashboard_layout = jsonIn((p as any).dashboardLayout);
  if ((p as any).pinnedMetrics !== undefined) out.pinned_metrics = jsonIn((p as any).pinnedMetrics);
  return out;
}

function smartAlertInsert(a: InsertSmartAlert): any {
  const out: Record<string, unknown> = {
    alert_type: a.alertType,
    severity: a.severity,
    title: a.title,
    message: a.message,
  };
  if (a.status !== undefined) out.status = a.status;
  if (a.actionUrl !== undefined) out.action_url = a.actionUrl;
  if (a.actionLabel !== undefined) out.action_label = a.actionLabel;
  if (a.jobId !== undefined) out.job_id = a.jobId;
  if (a.phaseId !== undefined) out.phase_id = a.phaseId;
  if (a.acknowledgedAt !== undefined) out.acknowledged_at = a.acknowledgedAt;
  if (a.acknowledgedBy !== undefined) out.acknowledged_by = a.acknowledgedBy;
  if (a.resolvedAt !== undefined) out.resolved_at = a.resolvedAt;
  if (a.metadata !== undefined) out.metadata = jsonIn(a.metadata);
  return out;
}

function chatWizardInsert(
  w: (InsertChatWizard & { userId?: string | null }) | Partial<ChatWizard>,
): any {
  const out: Record<string, unknown> = {};
  if ((w as any).wizardType !== undefined) out.wizard_type = (w as any).wizardType;
  if ((w as any).totalSteps !== undefined) out.total_steps = (w as any).totalSteps;
  if (w.conversationId !== undefined) out.conversation_id = w.conversationId;
  if (w.userId !== undefined) out.user_id = w.userId;
  if ((w as any).currentStep !== undefined) out.current_step = (w as any).currentStep;
  if (w.status !== undefined) out.status = w.status;
  if ((w as any).stepData !== undefined) out.step_data = jsonIn((w as any).stepData);
  if ((w as any).completedAt !== undefined) out.completed_at = (w as any).completedAt;
  return out;
}

function sharedConversationInsert(s: InsertSharedConversation): any {
  const out: Record<string, unknown> = {
    conversation_id: s.conversationId,
    share_token: s.shareToken,
  };
  if (s.sharedBy !== undefined) out.shared_by = s.sharedBy;
  if (s.expiresAt !== undefined) out.expires_at = s.expiresAt;
  if (s.accessCount !== undefined) out.access_count = s.accessCount;
  if (s.isPublic !== undefined) out.is_public = s.isPublic;
  return out;
}

export function createChatMethods(db: AppDatabase, getStorage: () => IStorage) {
  return {
    async getChatConversations(userId?: string): Promise<ChatConversation[]> {
      let q = db.selectFrom("chat_conversations").selectAll();
      if (userId) q = q.where("user_id", "=", userId);
      const rows = await q.orderBy("updated_at", "desc").execute();
      return rows.map(toChatConversation);
    },

    async getChatConversation(id: string): Promise<ChatConversation | undefined> {
      const row = await db
        .selectFrom("chat_conversations")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toChatConversation(row) : undefined;
    },

    // Task #246 — the owner is a dedicated REQUIRED parameter: it can only
    // come from server code (routes derive it from the session), never from
    // a validated client payload (`InsertChatConversation` has no `userId`).
    // Every caller must decide ownership deliberately.
    //
    // Task #534 — the owner is now MANDATORY, not just deliberate. Under the
    // strict owner compare a NULL-owner conversation matches no user: it is
    // invisible zombie data, reachable only through audited admin
    // moderation. Legacy NULL-owner rows were deleted under the chat
    // retention decision (migrations sqlite/0011 + mssql/0058;
    // docs/changelog.md 2026-08-24), the database now refuses new ones
    // (sqlite triggers / mssql CHECK), and this assertion keeps the failure
    // close to the caller instead of surfacing as a driver error.
    async createChatConversation(
      conversation: InsertChatConversation & { userId: string },
    ): Promise<ChatConversation> {
      if (typeof conversation.userId !== "string" || conversation.userId.trim() === "") {
        throw new Error(
          "chat conversation rejected: an owner userId is required (an ownerless conversation would be invisible to every user)",
        );
      }
      const row = await db
        .insertInto("chat_conversations")
        .values(chatConversationInsert(conversation))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toChatConversation(row);
    },

    async updateChatConversation(id: string, updates: Partial<ChatConversation>): Promise<ChatConversation | undefined> {
      // Task #246 — conversation ownership is immutable at the storage
      // layer. Routes already reject/strip `userId`; this guard holds even
      // for a future caller that bypasses route middleware entirely.
      if ((updates as Record<string, unknown>).userId !== undefined) {
        throw new Error(
          "chat conversation ownership is immutable: refusing to reassign userId via update",
        );
      }
      const set = chatConversationInsert(updates);
      set.updated_at = new Date();
      const row = await db
        .updateTable("chat_conversations")
        .set(set)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return row ? toChatConversation(row) : undefined;
    },

    async deleteChatConversation(
      id: string,
      opts?: { audit?: AuditWritePayload },
    ): Promise<void> {
      if (!opts?.audit) {
        await db.deleteFrom("chat_conversations").where("id", "=", id).execute();
        return;
      }
      // Task #246 — moderation deletes carry an audit payload, and the
      // delete + chain append COMMIT OR ROLL BACK TOGETHER: a failed chain
      // write must not leave an unaudited deletion, and a recorded deletion
      // must actually have happened.
      await db.transaction().execute(async (trx) => {
        const result = await trx.deleteFrom("chat_conversations").where("id", "=", id).execute();
        const deleted = result.reduce((n, r) => n + Number(r.numDeletedRows ?? 0), 0);
        // Only chain the audit row when THIS transaction deleted something —
        // a concurrent prior delete must not be re-recorded as ours.
        if (deleted > 0) {
          await appendAuditLogsInTrx(trx, [opts.audit!]);
        }
      });
    },

    async getChatMessages(conversationId: string): Promise<ChatMessage[]> {
      const rows = await db
        .selectFrom("chat_messages")
        .selectAll()
        .where("conversation_id", "=", conversationId)
        .orderBy("created_at", "asc")
        .execute();
      return rows.map(toChatMessage);
    },

    async getChatMessage(id: string): Promise<ChatMessage | undefined> {
      const row = await db
        .selectFrom("chat_messages")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toChatMessage(row) : undefined;
    },

    async createChatMessage(
      message: InsertChatMessage,
      opts?: { expectOwnerUserId?: string | null },
    ): Promise<ChatMessage> {
      // Task #246 — a message can only land in an EXISTING parent
      // conversation, and (when the caller asserts an owner) only in one
      // that belongs to that exact owner. Strict comparison: an ownerless
      // (null-owner legacy) conversation never matches a real user id, so
      // this fails closed even for callers that skip the route guards.
      const parent = await db
        .selectFrom("chat_conversations")
        .selectAll()
        .where("id", "=", message.conversationId)
        .executeTakeFirst();
      if (!parent) {
        throw new Error(
          `chat message rejected: parent conversation ${message.conversationId} does not exist`,
        );
      }
      if (opts?.expectOwnerUserId !== undefined) {
        const parentOwner = (parent as { user_id?: string | null }).user_id ?? null;
        if (parentOwner !== opts.expectOwnerUserId) {
          throw new Error(
            "chat message rejected: parent conversation belongs to a different user",
          );
        }
      }
      const row = await db
        .insertInto("chat_messages")
        .values(chatMessageInsert(message))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      await db
        .updateTable("chat_conversations")
        .set({
          message_count: sql`message_count + 1` as any,
          last_message_at: new Date(),
          updated_at: new Date(),
        } as any)
        .where("id", "=", message.conversationId)
        .execute();
      return toChatMessage(row);
    },

    async updateChatMessageFeedback(id: string, rating: number, note?: string): Promise<ChatMessage | undefined> {
      const row = await db
        .updateTable("chat_messages")
        .set({ feedback_rating: rating, feedback_note: note ?? null } as any)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return row ? toChatMessage(row) : undefined;
    },

    async getUserPreferences(userId: string): Promise<UserPreferences | undefined> {
      const row = await db
        .selectFrom("user_preferences")
        .selectAll()
        .where("user_id", "=", userId)
        .executeTakeFirst();
      return row ? toUserPreferences(row) : undefined;
    },

    // Task #533 — the owner is a dedicated REQUIRED parameter (same rule as
    // createChatConversation, Task #246): it can only come from server code,
    // never from a validated client payload (`InsertUserPreferences` has no
    // `userId`). The upsert is KEYED by that owner, so ownership can never be
    // reassigned through this method — a different owner addresses a
    // different row.
    async upsertUserPreferences(
      prefs: InsertUserPreferences & { userId: string | null },
    ): Promise<UserPreferences> {
      if (!prefs.userId) {
        const row = await db
          .insertInto("user_preferences")
          .values(userPreferencesInsert(prefs))
          .$call(returnAll)
          .executeTakeFirstOrThrow();
        return toUserPreferences(row);
      }
      const s = getStorage();
      const existing = await s.getUserPreferences(prefs.userId);
      if (existing) {
        const set = userPreferencesInsert(prefs);
        set.updated_at = new Date();
        const row = await db
          .updateTable("user_preferences")
          .set(set)
          .where("user_id", "=", prefs.userId)
          .$call(returnAll)
          .executeTakeFirstOrThrow();
        return toUserPreferences(row);
      }
      const row = await db
        .insertInto("user_preferences")
        .values(userPreferencesInsert(prefs))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toUserPreferences(row);
    },

    async updateCustomTerminology(userId: string, terminology: Record<string, string>): Promise<UserPreferences | undefined> {
      const s = getStorage();
      const existing = await s.getUserPreferences(userId);
      if (existing) {
        const currentTerms = (existing.customTerminology as Record<string, string>) || {};
        const merged = { ...currentTerms, ...terminology };
        const row = await db
          .updateTable("user_preferences")
          .set({ custom_terminology: jsonIn(merged), updated_at: new Date() } as any)
          .where("user_id", "=", userId)
          .$call(returnAll)
          .executeTakeFirst();
        return row ? toUserPreferences(row) : undefined;
      }
      const row = await db
        .insertInto("user_preferences")
        .values({ user_id: userId, custom_terminology: jsonIn(terminology) } as any)
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toUserPreferences(row);
    },

    async addRecentPage(userId: string, page: string): Promise<UserPreferences | undefined> {
      const s = getStorage();
      const existing = await s.getUserPreferences(userId);
      const recentPages = existing?.recentPages || [];
      const updatedPages = [page, ...recentPages.filter((p: string) => p !== page)].slice(0, 10);

      if (existing) {
        const row = await db
          .updateTable("user_preferences")
          .set({ recent_pages: jsonIn(updatedPages), updated_at: new Date() } as any)
          .where("user_id", "=", userId)
          .$call(returnAll)
          .executeTakeFirst();
        return row ? toUserPreferences(row) : undefined;
      }
      const row = await db
        .insertInto("user_preferences")
        .values({ user_id: userId, recent_pages: jsonIn(updatedPages) } as any)
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toUserPreferences(row);
    },

    async getSmartAlerts(status?: string): Promise<SmartAlert[]> {
      let q = db.selectFrom("smart_alerts").selectAll();
      if (status) q = q.where("status", "=", status as AlertStatus);
      const rows = await q.orderBy("detected_at", "desc").execute();
      return rows.map(toSmartAlert);
    },

    async getSmartAlertByJobId(jobId: string, alertType: string): Promise<SmartAlert | undefined> {
      const row = await db
        .selectFrom("smart_alerts")
        .selectAll()
        .where("job_id", "=", jobId)
        .where("alert_type", "=", alertType as AlertType)
        .executeTakeFirst();
      return row ? toSmartAlert(row) : undefined;
    },

    async createSmartAlert(alert: InsertSmartAlert): Promise<SmartAlert> {
      const row = await db
        .insertInto("smart_alerts")
        .values(smartAlertInsert(alert))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toSmartAlert(row);
    },

    async acknowledgeSmartAlert(id: string, acknowledgedBy: string): Promise<SmartAlert | undefined> {
      const row = await db
        .updateTable("smart_alerts")
        .set({
          status: "acknowledged" as AlertStatus,
          acknowledged_at: new Date(),
          acknowledged_by: acknowledgedBy,
        } as any)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return row ? toSmartAlert(row) : undefined;
    },

    async resolveSmartAlert(id: string): Promise<SmartAlert | undefined> {
      const row = await db
        .updateTable("smart_alerts")
        .set({
          status: "resolved" as AlertStatus,
          resolved_at: new Date(),
        } as any)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return row ? toSmartAlert(row) : undefined;
    },

    async dismissSmartAlert(id: string): Promise<SmartAlert | undefined> {
      const row = await db
        .updateTable("smart_alerts")
        .set({ status: "dismissed" as AlertStatus } as any)
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return row ? toSmartAlert(row) : undefined;
    },

    async getChatWizards(userId?: string): Promise<ChatWizard[]> {
      let q = db.selectFrom("chat_wizards").selectAll();
      if (userId) q = q.where("user_id", "=", userId);
      const rows = await q.orderBy("started_at", "desc").execute();
      return rows.map(toChatWizard);
    },

    async getChatWizard(id: string): Promise<ChatWizard | undefined> {
      const row = await db
        .selectFrom("chat_wizards")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toChatWizard(row) : undefined;
    },

    // Task #533 — the owner is a dedicated REQUIRED parameter (same rule as
    // createChatConversation, Task #246): it can only come from server code,
    // never from a validated client payload (`InsertChatWizard` has no
    // `userId`). When the wizard is linked to a conversation, that parent
    // must exist and belong to the SAME owner — the cross-parent-insert
    // guard that createChatMessage applies to messages. Strict comparison:
    // an ownerless (null-owner) conversation only matches a null-owner
    // wizard, so this fails closed even for callers that skip route guards.
    async createChatWizard(
      wizard: InsertChatWizard & { userId: string | null },
    ): Promise<ChatWizard> {
      if (wizard.conversationId !== undefined && wizard.conversationId !== null) {
        const parent = await db
          .selectFrom("chat_conversations")
          .selectAll()
          .where("id", "=", wizard.conversationId)
          .executeTakeFirst();
        if (!parent) {
          throw new Error(
            `chat wizard rejected: parent conversation ${wizard.conversationId} does not exist`,
          );
        }
        const parentOwner = (parent as { user_id?: string | null }).user_id ?? null;
        if (parentOwner !== wizard.userId) {
          throw new Error(
            "chat wizard rejected: parent conversation belongs to a different user",
          );
        }
      }
      const row = await db
        .insertInto("chat_wizards")
        .values(chatWizardInsert(wizard))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toChatWizard(row);
    },

    async updateChatWizard(
      id: string,
      updates: Partial<ChatWizard>,
      opts?: { expectOwnerUserId?: string | null },
    ): Promise<ChatWizard | undefined> {
      // Task #533 — wizard ownership is immutable at the storage layer
      // (same guard as updateChatConversation, Task #246). Routes already
      // reject/strip `userId`; this holds even for a future caller that
      // bypasses route middleware entirely.
      if ((updates as Record<string, unknown>).userId !== undefined) {
        throw new Error(
          "chat wizard ownership is immutable: refusing to reassign userId via update",
        );
      }
      // Load the current row when the caller asserts an owner or wants to
      // re-parent — both checks compare against the PERSISTED owner, not
      // anything client-supplied.
      if (opts?.expectOwnerUserId !== undefined || updates.conversationId != null) {
        const existing = await db
          .selectFrom("chat_wizards")
          .selectAll()
          .where("id", "=", id)
          .executeTakeFirst();
        if (!existing) return undefined;
        const owner = (existing as { user_id?: string | null }).user_id ?? null;
        if (opts?.expectOwnerUserId !== undefined && owner !== opts.expectOwnerUserId) {
          throw new Error("chat wizard rejected: wizard belongs to a different user");
        }
        if (updates.conversationId != null) {
          const parent = await db
            .selectFrom("chat_conversations")
            .selectAll()
            .where("id", "=", updates.conversationId)
            .executeTakeFirst();
          if (!parent) {
            throw new Error(
              `chat wizard rejected: parent conversation ${updates.conversationId} does not exist`,
            );
          }
          const parentOwner = (parent as { user_id?: string | null }).user_id ?? null;
          if (parentOwner !== owner) {
            throw new Error(
              "chat wizard rejected: parent conversation belongs to a different user",
            );
          }
        }
      }
      const row = await db
        .updateTable("chat_wizards")
        .set(chatWizardInsert(updates))
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return row ? toChatWizard(row) : undefined;
    },

    async createSharedConversation(
      shared: InsertSharedConversation,
      opts?: { audit?: (created: SharedConversation) => AuditWritePayload },
    ): Promise<SharedConversation> {
      if (!opts?.audit) {
        const row = await db
          .insertInto("shared_conversations")
          .values(sharedConversationInsert(shared))
          .$call(returnAll)
          .executeTakeFirstOrThrow();
        return toSharedConversation(row);
      }
      // Task #246 — an audited share mint (admin support path) is atomic
      // with its chain row: a failed append rolls the capability back, so a
      // share token can never exist without its audit trail.
      return await db.transaction().execute(async (trx) => {
        const row = await trx
          .insertInto("shared_conversations")
          .values(sharedConversationInsert(shared))
          .$call(returnAll)
          .executeTakeFirstOrThrow();
        const created = toSharedConversation(row);
        await appendAuditLogsInTrx(trx, [opts.audit!(created)]);
        return created;
      });
    },

    async getSharedConversationById(id: string): Promise<SharedConversation | undefined> {
      const row = await db
        .selectFrom("shared_conversations")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toSharedConversation(row) : undefined;
    },

    async getSharedConversationsForConversation(conversationId: string): Promise<SharedConversation[]> {
      const rows = await db
        .selectFrom("shared_conversations")
        .selectAll()
        .where("conversation_id", "=", conversationId)
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toSharedConversation);
    },

    async deleteSharedConversation(
      id: string,
      opts?: { audit?: AuditWritePayload },
    ): Promise<void> {
      if (!opts?.audit) {
        // Sharer/owner self-service revocation — plain delete, idempotent.
        await db.deleteFrom("shared_conversations").where("id", "=", id).execute();
        return;
      }
      // Task #532 — admin revocation of someone else's share carries an
      // audit payload; the delete and its chain row COMMIT OR ROLL BACK
      // TOGETHER (same contract as deleteChatConversation above). The
      // chain row is appended only when a row was actually deleted, so a
      // lost race cannot fabricate a moderation event.
      await db.transaction().execute(async (trx) => {
        const result = await trx
          .deleteFrom("shared_conversations")
          .where("id", "=", id)
          .execute();
        const deleted = result.reduce((n, r) => n + Number(r.numDeletedRows ?? 0), 0);
        if (deleted > 0) {
          await appendAuditLogsInTrx(trx, [opts.audit!]);
        }
      });
    },

    async getSharedConversation(token: string): Promise<SharedConversation | undefined> {
      const row = await db
        .selectFrom("shared_conversations")
        .selectAll()
        .where("share_token", "=", token)
        .executeTakeFirst();
      return row ? toSharedConversation(row) : undefined;
    },

    async incrementSharedConversationAccess(id: string): Promise<void> {
      await db
        .updateTable("shared_conversations")
        .set({ access_count: sql`access_count + 1` as any } as any)
        .where("id", "=", id)
        .execute();
    },
  };
}

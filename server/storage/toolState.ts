/**
 * Task #286 — per-user persisted tool state (planners / calculators / wizards).
 *
 * One row per (user_key, tool_key), unique-indexed. `state` is an opaque JSON
 * document owned by the client tool; the ROUTE layer validates shape + size
 * and derives `userKey` from the session (never from client input) — this
 * module is a thin keyed store.
 *
 * `user_key` is a plain string, not a users FK: under the AUTH_DISABLED /
 * PORTAL_ONLY bypass the synthetic user id is the string "anonymous" (not a
 * GUID), and a scratchpad row must never block or cascade with user deletion.
 */
import type { UserToolState } from "@shared/schema";
import type { AppDatabase } from "../db";
import { returnAll } from "../db/sqlCompat";

function toToolState(r: {
  user_key: string;
  tool_key: string;
  state: string;
  revision: number;
  updated_at: Date;
}): UserToolState {
  return {
    userKey: r.user_key,
    toolKey: r.tool_key,
    state: r.state,
    revision: r.revision,
    updatedAt: r.updated_at,
  };
}

export function createToolStateMethods(db: AppDatabase) {
  const getUserToolState = async (
    userKey: string,
    toolKey: string,
  ): Promise<UserToolState | undefined> => {
    const row = await db
      .selectFrom("user_tool_state")
      .selectAll()
      .where("user_key", "=", userKey)
      .where("tool_key", "=", toolKey)
      .executeTakeFirst();
    return row ? toToolState(row) : undefined;
  };

  return {
    getUserToolState,

    async upsertUserToolState(
      userKey: string,
      toolKey: string,
      state: string,
      expectedRevision: number,
    ): Promise<{ saved: UserToolState } | { conflict: UserToolState }> {
      const now = new Date();

      const updated = await db
        .updateTable("user_tool_state")
        .set({ state, revision: expectedRevision + 1, updated_at: now })
        .where("user_key", "=", userKey)
        .where("tool_key", "=", toolKey)
        .where("revision", "=", expectedRevision)
        .$call(returnAll)
        .executeTakeFirst();
      if (updated) return { saved: toToolState(updated as any) };

      if (expectedRevision > 0) {
        const current = await getUserToolState(userKey, toolKey);
        if (!current) {
          // A row cannot legitimately disappear through this API. Treat this
          // as a conflict rather than converting a stale update into a create.
          throw new Error("Tool state disappeared during compare-and-swap");
        }
        return { conflict: current };
      }

      try {
        const inserted = await db
          .insertInto("user_tool_state")
          .values({ user_key: userKey, tool_key: toolKey, state, revision: 1 })
          .$call(returnAll)
          .executeTakeFirstOrThrow();
        return { saved: toToolState(inserted as any) };
      } catch (err) {
        // A concurrent creator won the unique key. Never retry as an UPDATE:
        // that would let this stale expectedRevision=0 request overwrite it.
        const current = await getUserToolState(userKey, toolKey);
        if (current) return { conflict: current };
        throw err;
      }
    },
  };
}

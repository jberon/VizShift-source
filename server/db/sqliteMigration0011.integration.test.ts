import { describe, it, expect, beforeAll, afterAll } from "vitest";
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Task #534 — sqlite migration 0011 (chat owner required) against a REAL
 * better-sqlite3 database, mirroring the boot runner's semantics: PRAGMA
 * foreign_keys=ON on the connection, each file applied in ONE transaction.
 *
 * What must hold:
 *   * Legacy NULL-owner conversations (both explicit NULL and omitted
 *     user_id) are DELETED, and the delete CASCADES through every child
 *     table (chat_messages, shared_conversations, chat_wizards) — retention
 *     removes the content, share links and wizard state, not just the row.
 *   * Owned conversations and ALL their children survive untouched.
 *   * Afterwards the trigger pair blocks any new NULL-owner row: INSERT
 *     with explicit NULL, INSERT omitting user_id, and UPDATE nulling an
 *     existing owner all abort; normal owned inserts/updates still work.
 */

const MIG_DIR = join(process.cwd(), "migrations", "sqlite");
const FILES_BEFORE = [
  "0001_initial.sql",
  "0002_job_qvd_index.sql",
  "0003_job_qvd_index_fidelity.sql",
  "0004_qvd_collision_signals.sql",
  "0005_probe_verification.sql",
  "0006_qvd_composite_identity.sql",
  "0007_qvd_inventory_reviews.sql",
  "0008_qvd_rest_kind.sql",
  "0009_fabric_movement_items.sql",
  "0010_movement_phi_acks.sql",
];

function applyFile(db: Database.Database, name: string) {
  db.exec("BEGIN");
  db.exec(readFileSync(join(MIG_DIR, name), "utf8"));
  db.exec("COMMIT");
}

describe("sqlite migration 0011 — chat owner required (Task #534)", () => {
  let db: Database.Database;

  beforeAll(() => {
    db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys=ON");
    for (const f of FILES_BEFORE) applyFile(db, f);

    // Seed BEFORE 0011 — a real pre-cleanup layout.
    db.prepare(
      "INSERT INTO users (id, username, password, role) VALUES ('u-owner','alice','x','analyst')",
    ).run();

    // Owned conversation with one of every child row — must all survive.
    db.prepare(
      "INSERT INTO chat_conversations (id, user_id, title) VALUES ('c-owned','u-owner','mine')",
    ).run();
    db.prepare(
      "INSERT INTO chat_messages (id, conversation_id, role, content) VALUES ('m-owned','c-owned','user','hello')",
    ).run();
    db.prepare(
      "INSERT INTO shared_conversations (id, conversation_id, share_token) VALUES ('sh-owned','c-owned','tok-owned')",
    ).run();
    db.prepare(
      "INSERT INTO chat_wizards (id, conversation_id, user_id, wizard_type, total_steps) VALUES ('w-owned','c-owned','u-owner','migration',3)",
    ).run();

    // Zombie #1: explicit NULL owner, with messages + share link + wizard.
    db.prepare(
      "INSERT INTO chat_conversations (id, user_id, title) VALUES ('c-zombie-1',NULL,'legacy one')",
    ).run();
    db.prepare(
      "INSERT INTO chat_messages (id, conversation_id, role, content) VALUES ('m-z1a','c-zombie-1','user','old question')",
    ).run();
    db.prepare(
      "INSERT INTO chat_messages (id, conversation_id, role, content) VALUES ('m-z1b','c-zombie-1','assistant','old answer')",
    ).run();
    db.prepare(
      "INSERT INTO shared_conversations (id, conversation_id, share_token) VALUES ('sh-z1','c-zombie-1','tok-z1')",
    ).run();
    db.prepare(
      "INSERT INTO chat_wizards (id, conversation_id, wizard_type, total_steps) VALUES ('w-z1','c-zombie-1','migration',3)",
    ).run();

    // Zombie #2: user_id simply omitted (defaults to NULL) — the other way
    // legacy rows were born.
    db.prepare(
      "INSERT INTO chat_conversations (id, title) VALUES ('c-zombie-2','legacy two')",
    ).run();

    applyFile(db, "0011_chat_owner_required.sql");
  });

  afterAll(() => {
    db.close();
  });

  it("deletes every ownerless conversation and cascades through all three child tables", () => {
    const zombies = db
      .prepare("SELECT COUNT(*) AS n FROM chat_conversations WHERE user_id IS NULL")
      .get() as { n: number };
    expect(zombies.n).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM chat_conversations WHERE id IN ('c-zombie-1','c-zombie-2')").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE conversation_id='c-zombie-1'").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM shared_conversations WHERE id='sh-z1'").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM chat_wizards WHERE id='w-z1'").get()).toEqual({ n: 0 });
  });

  it("preserves owned conversations and every one of their children", () => {
    const owned = db
      .prepare("SELECT user_id, title FROM chat_conversations WHERE id='c-owned'")
      .get() as { user_id: string; title: string } | undefined;
    expect(owned).toEqual({ user_id: "u-owner", title: "mine" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE id='m-owned'").get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM shared_conversations WHERE id='sh-owned'").get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM chat_wizards WHERE id='w-owned'").get()).toEqual({ n: 1 });
  });

  it("blocks INSERT with an explicit NULL owner", () => {
    expect(() =>
      db
        .prepare("INSERT INTO chat_conversations (id, user_id, title) VALUES ('c-new-null',NULL,'nope')")
        .run(),
    ).toThrow(/user_id is required/);
  });

  it("blocks INSERT that simply omits user_id (default NULL)", () => {
    expect(() =>
      db.prepare("INSERT INTO chat_conversations (id, title) VALUES ('c-new-omit','nope')").run(),
    ).toThrow(/user_id is required/);
  });

  it("blocks UPDATE that nulls an existing owner", () => {
    expect(() =>
      db.prepare("UPDATE chat_conversations SET user_id=NULL WHERE id='c-owned'").run(),
    ).toThrow(/user_id is required/);
    const still = db
      .prepare("SELECT user_id FROM chat_conversations WHERE id='c-owned'")
      .get() as { user_id: string };
    expect(still.user_id).toBe("u-owner");
  });

  it("still admits owned inserts and unrelated updates", () => {
    db.prepare(
      "INSERT INTO chat_conversations (id, user_id, title) VALUES ('c-new-owned','u-owner','fresh')",
    ).run();
    expect(db.prepare("SELECT COUNT(*) AS n FROM chat_conversations WHERE id='c-new-owned'").get()).toEqual({ n: 1 });
    // Trigger is scoped to UPDATE OF user_id — a title-only update passes.
    db.prepare("UPDATE chat_conversations SET title='renamed' WHERE id='c-new-owned'").run();
    const row = db
      .prepare("SELECT title, user_id FROM chat_conversations WHERE id='c-new-owned'")
      .get() as { title: string; user_id: string };
    expect(row).toEqual({ title: "renamed", user_id: "u-owner" });
    // Re-stamping the SAME owner is also fine (NEW.user_id is non-NULL).
    db.prepare("UPDATE chat_conversations SET user_id='u-owner' WHERE id='c-new-owned'").run();
  });
});

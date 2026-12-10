/**
 * SQL Server / Kysely-shape unit tests for `createAdminMethods`.
 * Re-platformed from Drizzle mocks — see `server/storage/__test__/kyselyMock.ts`.
 * `setAppSetting` uses a raw `sql\`MERGE INTO ...\``.execute(db)` call which
 * resolves through the shared `queueRawSql` FIFO.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createKyselyMockDb,
  buildSqlMock,
  queueRawSql,
} from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("kysely");
  return buildSqlMock(actual);
});

import { createAdminMethods } from "./admin";

function createMockStorage() {
  return {
    getNotificationPreferences: vi.fn(),
  } as any;
}

describe("createAdminMethods", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let mockStorage: ReturnType<typeof createMockStorage>;
  let methods: ReturnType<typeof createAdminMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    mockStorage = createMockStorage();
    methods = createAdminMethods(db as any, () => mockStorage);
  });

  describe("getNotificationPreferences", () => {
    it("returns mapped preferences for a user", async () => {
      db.queueTakeFirst({ id: "1", user_id: "u1", email_enabled: true, email_address: "a@b.c" });
      const result = await methods.getNotificationPreferences("u1");
      expect(result?.id).toBe("1");
      expect(result?.userId).toBe("u1");
      expect(result?.emailEnabled).toBe(true);
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      const result = await methods.getNotificationPreferences("nope");
      expect(result).toBeUndefined();
    });
  });

  describe("upsertNotificationPreferences", () => {
    // Task #536: the ownerless insert branch is GONE — userId is a required
    // parameter (routes derive it from the session/URL guard), so every row
    // lands in an explicit bucket and the upsert always checks for an
    // existing row first.
    it("updates when existing preferences found", async () => {
      mockStorage.getNotificationPreferences.mockResolvedValueOnce({ id: "1", userId: "u1" });
      db.queueTakeFirstOrThrow({ id: "1", user_id: "u1", email_enabled: true });
      const result = await methods.upsertNotificationPreferences("u1", { emailEnabled: true } as any);
      expect(result.id).toBe("1");
      expect(result.emailEnabled).toBe(true);
      expect(db.updateTable).toHaveBeenCalledWith("notification_preferences");
    });

    it("creates when userId provided but no existing preferences", async () => {
      mockStorage.getNotificationPreferences.mockResolvedValueOnce(undefined);
      db.queueTakeFirstOrThrow({ id: "1", user_id: "u1" });
      const result = await methods.upsertNotificationPreferences("u1", {} as any);
      expect(result.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("notification_preferences");
    });
  });

  describe("getExportHistory", () => {
    it("returns mapped export history", async () => {
      db.queueExecute([{ id: "1", export_type: "pbix", file_name: "a", download_count: 0, created_at: new Date() }]);
      const result = await methods.getExportHistory();
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("1");
    });

    it("pushes owner and ABAC restrictions into the joined query", async () => {
      db.queueExecute([]);
      await methods.getExportHistory({
        submittedBy: "alice",
        scope: {
          role: "viewer",
          departmentAllowlist: ["cardiology"],
          dataClassAllowlist: ["limited_dataset"],
        },
      });
      const capture = db.lastCapture();
      expect(capture?.table).toBe("export_history");
      expect(capture?.wheres).toEqual(expect.arrayContaining([
        ["conversion_jobs.submitted_by", "=", "alice"],
        ["conversion_jobs.data_class", "in", ["limited_dataset"]],
      ]));
      expect(capture?.wheres).toHaveLength(3);
    });

    it("fails closed when a non-admin principal has no server-derived username", async () => {
      db.queueExecute([]);
      await methods.getExportHistory({
        submittedBy: null,
        scope: {
          role: "viewer",
          departmentAllowlist: null,
          dataClassAllowlist: null,
        },
      });
      expect(db.lastCapture()?.wheres).toHaveLength(1);
    });
  });

  describe("getExportHistoryById", () => {
    it("returns export history by id", async () => {
      db.queueTakeFirst({ id: "1", export_type: "pbix", file_name: "a", download_count: 0, created_at: new Date() });
      const result = await methods.getExportHistoryById("1");
      expect(result?.id).toBe("1");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      const result = await methods.getExportHistoryById("nope");
      expect(result).toBeUndefined();
    });
  });

  describe("createExportHistory", () => {
    it("creates and returns export history", async () => {
      db.queueTakeFirstOrThrow({ id: "1", export_type: "pbix", file_name: "f", download_count: 0, created_at: new Date() });
      const result = await methods.createExportHistory({ exportType: "pbix", fileName: "f" } as any);
      expect(result.id).toBe("1");
    });
  });

  describe("incrementExportDownloadCount", () => {
    it("issues an UPDATE on export_history", async () => {
      await methods.incrementExportDownloadCount("1");
      expect(db.updateTable).toHaveBeenCalledWith("export_history");
    });
  });

  describe("getAppSetting", () => {
    it("returns the mapped setting when present", async () => {
      const now = new Date();
      db.queueTakeFirst({ key: "k", value: "enc", updated_at: now, updated_by: "admin" });
      const result = await methods.getAppSetting("k");
      expect(result?.key).toBe("k");
      expect(result?.value).toBe("enc");
      expect(result?.updatedBy).toBe("admin");
    });

    it("returns undefined when missing", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getAppSetting("k")).toBeUndefined();
    });
  });

  describe("setAppSetting", () => {
    it("issues a MERGE via raw SQL", async () => {
      queueRawSql({ rows: [] });
      await methods.setAppSetting("k", "enc", "admin");
      // No throw == success; the raw SQL queue absorbed the call.
    });
  });

  describe("createAppSettingIfAbsent", () => {
    it("uses one insert and reports creation", async () => {
      db.queueTakeFirstOrThrow({});
      await expect(
        methods.createAppSettingIfAbsent("k", "enc", "admin"),
      ).resolves.toBe(true);
      expect(db.insertInto).toHaveBeenCalledTimes(1);
      expect(db.lastCapture()).toMatchObject({
        table: "app_settings",
        op: "insert",
        values: { key: "k", value: "enc", updated_by: "admin" },
      });
    });

    it.each([2601, 2627])(
      "returns false only for SQL Server duplicate error %s",
      async (number) => {
        db.insertInto.mockImplementationOnce(() => ({
          values: () => ({
            executeTakeFirstOrThrow: async () => {
              throw Object.assign(new Error("duplicate"), { number });
            },
          }),
        }));
        await expect(
          methods.createAppSettingIfAbsent("k", "enc", null),
        ).resolves.toBe(false);
      },
    );

    it("rethrows non-duplicate insert failures", async () => {
      const failure = Object.assign(new Error("permission denied"), {
        number: 229,
      });
      db.insertInto.mockImplementationOnce(() => ({
        values: () => ({
          executeTakeFirstOrThrow: async () => {
            throw failure;
          },
        }),
      }));
      await expect(
        methods.createAppSettingIfAbsent("k", "enc", null),
      ).rejects.toBe(failure);
    });
  });

  describe("deleteAppSetting", () => {
    it("deletes the setting", async () => {
      await methods.deleteAppSetting("k");
      expect(db.deleteFrom).toHaveBeenCalledWith("app_settings");
    });
  });
});

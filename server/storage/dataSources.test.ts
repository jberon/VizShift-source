/**
 * SQL Server / Kysely-shape unit tests for `createDataSourceMethods`.
 * Re-platformed from Drizzle mocks — see `server/storage/__test__/kyselyMock.ts`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createKyselyMockDb, buildSqlMock } from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("kysely");
  return buildSqlMock(actual);
});

import { createDataSourceMethods } from "./dataSources";

describe("createDataSourceMethods", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createDataSourceMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createDataSourceMethods(db as any);
  });

  describe("getDataSources", () => {
    it("returns all data sources", async () => {
      db.queueExecute([{ id: "1", name: "Source1" }]);
      const result = await methods.getDataSources();
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("1");
      expect(db.selectFrom).toHaveBeenCalledWith("data_sources");
    });
  });

  describe("getDataSource", () => {
    it("returns a data source by id", async () => {
      db.queueTakeFirst({ id: "1", name: "Source1" });
      const result = await methods.getDataSource("1");
      expect(result?.id).toBe("1");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getDataSource("nope")).toBeUndefined();
    });
  });

  describe("createDataSource", () => {
    it("creates and returns a data source", async () => {
      db.queueTakeFirstOrThrow({ id: "1", name: "New Source" });
      const result = await methods.createDataSource({ name: "New Source" } as any);
      expect(result.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("data_sources");
    });
  });

  describe("updateDataSource", () => {
    it("updates and returns a data source", async () => {
      db.queueTakeFirst({ id: "1", name: "Updated" });
      const result = await methods.updateDataSource("1", { name: "Updated" } as any);
      expect(result?.name).toBe("Updated");
      expect(db.updateTable).toHaveBeenCalledWith("data_sources");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.updateDataSource("x", {} as any)).toBeUndefined();
    });
  });

  describe("deleteDataSource", () => {
    it("deletes a data source", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteDataSource("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("data_sources");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteDataSource("missing")).toBe(false);
    });
  });

  describe("getDependencies", () => {
    it("returns all dependencies", async () => {
      db.queueExecute([{ id: "1" }]);
      const result = await methods.getDependencies();
      expect(result).toHaveLength(1);
    });
  });

  describe("getDependenciesByJob", () => {
    it("returns dependencies for a job", async () => {
      db.queueExecute([{ id: "1", job_id: "job1" }]);
      const result = await methods.getDependenciesByJob("job1");
      expect(result[0].jobId).toBe("job1");
    });
  });

  describe("getDependenciesBySource", () => {
    it("returns dependencies for a data source", async () => {
      db.queueExecute([{ id: "1", data_source_id: "src1" }]);
      const result = await methods.getDependenciesBySource("src1");
      expect(result[0].dataSourceId).toBe("src1");
    });
  });

  describe("createDependency", () => {
    it("creates and returns a dependency", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "job1" });
      const result = await methods.createDependency({ jobId: "job1" } as any);
      expect(result.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("dependencies");
    });
  });

  describe("deleteDependency", () => {
    it("deletes a dependency", async () => {
      db.queueTakeFirst({ numDeletedRows: 1 });
      expect(await methods.deleteDependency("1")).toBe(true);
      expect(db.deleteFrom).toHaveBeenCalledWith("dependencies");
    });

    it("returns false when no row matched (no-op delete)", async () => {
      db.queueTakeFirst({ numDeletedRows: 0 });
      expect(await methods.deleteDependency("missing")).toBe(false);
    });
  });
});

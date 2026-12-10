/**
 * SQL Server / Kysely-shape unit tests for `createMigrationMethods`.
 * Re-platformed from Drizzle mocks — see `server/storage/__test__/kyselyMock.ts`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createKyselyMockDb, buildSqlMock } from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("kysely");
  return buildSqlMock(actual);
});

import { createMigrationMethods } from "./migration";

describe("createMigrationMethods", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createMigrationMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createMigrationMethods(db as any);
  });

  // ── migration_phases ──────────────────────────────────────────────────────
  describe("getMigrationPhases", () => {
    it("returns mapped phases ordered by wave_number", async () => {
      db.queueExecute([{ id: "1", name: "Phase 1", wave_number: 1, status: "pending" }]);
      const result = await methods.getMigrationPhases();
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("1");
      expect(db.selectFrom).toHaveBeenCalledWith("migration_phases");
    });
  });

  describe("getMigrationPhase", () => {
    it("returns a phase by id", async () => {
      db.queueTakeFirst({ id: "1", name: "P", wave_number: 1, status: "pending" });
      const result = await methods.getMigrationPhase("1");
      expect(result?.id).toBe("1");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getMigrationPhase("nope")).toBeUndefined();
    });
  });

  describe("createMigrationPhase", () => {
    it("creates and returns a phase", async () => {
      db.queueTakeFirstOrThrow({ id: "1", name: "New", wave_number: 1, status: "pending" });
      const result = await methods.createMigrationPhase({ name: "New", waveNumber: 1, status: "pending" } as any);
      expect(result.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("migration_phases");
    });
  });

  describe("updateMigrationPhase", () => {
    it("updates and returns a phase", async () => {
      db.queueTakeFirst({ id: "1", name: "Updated", wave_number: 1, status: "in_progress" });
      const result = await methods.updateMigrationPhase("1", { name: "Updated" } as any);
      expect(result?.name).toBe("Updated");
      expect(db.updateTable).toHaveBeenCalledWith("migration_phases");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.updateMigrationPhase("x", {} as any)).toBeUndefined();
    });
  });

  describe("deleteMigrationPhase", () => {
    it("deletes a phase", async () => {
      await methods.deleteMigrationPhase("1");
      expect(db.deleteFrom).toHaveBeenCalledWith("migration_phases");
    });
  });

  // ── phase_assignments ─────────────────────────────────────────────────────
  describe("getPhaseAssignments", () => {
    it("returns all phase assignments", async () => {
      db.queueExecute([{ id: "1", job_id: "j1", phase_id: "p1" }]);
      const result = await methods.getPhaseAssignments();
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("1");
    });
  });

  describe("getPhaseAssignmentsByPhase", () => {
    it("returns assignments for a phase", async () => {
      db.queueExecute([{ id: "1", phase_id: "p1", job_id: "j1" }]);
      const result = await methods.getPhaseAssignmentsByPhase("p1");
      expect(result[0].phaseId).toBe("p1");
    });
  });

  describe("getPhaseAssignmentByJob", () => {
    it("returns assignment for a job", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1", phase_id: "p1" });
      const result = await methods.getPhaseAssignmentByJob("j1");
      expect(result?.jobId).toBe("j1");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getPhaseAssignmentByJob("nope")).toBeUndefined();
    });
  });

  describe("createPhaseAssignment", () => {
    it("creates and returns an assignment", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1", phase_id: "p1" });
      const result = await methods.createPhaseAssignment({ jobId: "j1", phaseId: "p1" } as any);
      expect(result.id).toBe("1");
    });
  });

  describe("updatePhaseAssignment", () => {
    it("updates and returns an assignment", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1", phase_id: "p1", signoff_status: "signed" });
      const result = await methods.updatePhaseAssignment("1", { signoffStatus: "signed" } as any);
      expect(result?.signoffStatus).toBe("signed");
    });
  });

  describe("deletePhaseAssignment", () => {
    it("deletes an assignment", async () => {
      await methods.deletePhaseAssignment("1");
      expect(db.deleteFrom).toHaveBeenCalledWith("phase_assignments");
    });
  });

  // ── integration_connections ───────────────────────────────────────────────
  describe("getIntegrationConnections", () => {
    it("returns all connections", async () => {
      db.queueExecute([{ id: "1", name: "Conn", type: "qlik_cloud", status: "active" }]);
      const result = await methods.getIntegrationConnections();
      expect(result).toHaveLength(1);
    });
  });

  describe("getIntegrationConnection", () => {
    it("returns connection by id", async () => {
      db.queueTakeFirst({ id: "1", type: "qlik_cloud", status: "active" });
      const result = await methods.getIntegrationConnection("1");
      expect(result?.id).toBe("1");
    });
  });

  describe("getIntegrationConnectionByType", () => {
    it("returns connection by type", async () => {
      db.queueTakeFirst({ id: "1", type: "qlik_cloud", status: "active" });
      const result = await methods.getIntegrationConnectionByType("qlik_cloud");
      expect(result?.type).toBe("qlik_cloud");
    });
  });

  describe("createIntegrationConnection", () => {
    it("creates and returns a connection", async () => {
      db.queueTakeFirstOrThrow({ id: "1", type: "qlik_cloud", status: "active" });
      const result = await methods.createIntegrationConnection({ type: "qlik_cloud", status: "active", name: "Conn" } as any);
      expect(result.id).toBe("1");
    });
  });

  describe("updateIntegrationConnection", () => {
    it("updates and returns a connection", async () => {
      db.queueTakeFirst({ id: "1", type: "qlik_cloud", status: "active" });
      const result = await methods.updateIntegrationConnection("1", { status: "active" } as any);
      expect(result?.status).toBe("active");
    });
  });

  describe("deleteIntegrationConnection", () => {
    it("deletes a connection (with FK-cascade transaction)", async () => {
      await methods.deleteIntegrationConnection("1");
      // Cascade deletes qlik_apps + powerbi_workspaces + the connection itself.
      const tables = db.captures.filter((c) => c.op === "delete").map((c) => c.table);
      expect(tables).toContain("qlik_apps");
      expect(tables).toContain("powerbi_workspaces");
      expect(tables).toContain("integration_connections");
    });
  });

  // ── qlik_apps ─────────────────────────────────────────────────────────────
  describe("getQlikApps", () => {
    it("returns qlik apps for a connection", async () => {
      db.queueExecute([{ id: "1", connection_id: "c1", qlik_app_id: "qa1", name: "App" }]);
      const result = await methods.getQlikApps("c1");
      expect(result[0].connectionId).toBe("c1");
    });
  });

  describe("createQlikApp", () => {
    it("creates and returns a qlik app", async () => {
      db.queueTakeFirstOrThrow({ id: "1", connection_id: "c1", qlik_app_id: "qa1", name: "App" });
      const result = await methods.createQlikApp({ connectionId: "c1", qlikAppId: "qa1", name: "App" } as any);
      expect(result.id).toBe("1");
    });
  });

  describe("deleteQlikAppsByConnection", () => {
    it("deletes qlik apps by connection", async () => {
      await methods.deleteQlikAppsByConnection("c1");
      expect(db.deleteFrom).toHaveBeenCalledWith("qlik_apps");
    });
  });

  // ── powerbi_workspaces ────────────────────────────────────────────────────
  describe("getPowerbiWorkspaces", () => {
    it("returns workspaces for a connection", async () => {
      db.queueExecute([{ id: "1", connection_id: "c1", workspace_id: "w1", name: "WS" }]);
      const result = await methods.getPowerbiWorkspaces("c1");
      expect(result[0].connectionId).toBe("c1");
    });
  });

  describe("createPowerbiWorkspace", () => {
    it("creates and returns a workspace", async () => {
      db.queueTakeFirstOrThrow({ id: "1", connection_id: "c1", workspace_id: "w1", name: "WS" });
      const result = await methods.createPowerbiWorkspace({ connectionId: "c1", workspaceId: "w1", name: "WS" } as any);
      expect(result.id).toBe("1");
    });
  });

  describe("deletePowerbiWorkspacesByConnection", () => {
    it("deletes workspaces by connection", async () => {
      await methods.deletePowerbiWorkspacesByConnection("c1");
      expect(db.deleteFrom).toHaveBeenCalledWith("powerbi_workspaces");
    });
  });

  // ── deployments ───────────────────────────────────────────────────────────
  describe("getDeployments", () => {
    it("returns all deployments", async () => {
      db.queueExecute([{ id: "1", job_id: "j1", connection_id: "c1", workspace_id: "w1", status: "deployed" }]);
      const result = await methods.getDeployments();
      expect(result[0].id).toBe("1");
    });
  });

  describe("getDeploymentsByJob", () => {
    it("returns deployments for a job", async () => {
      db.queueExecute([{ id: "1", job_id: "j1", connection_id: "c1", workspace_id: "w1", status: "deployed" }]);
      const result = await methods.getDeploymentsByJob("j1");
      expect(result[0].jobId).toBe("j1");
    });
  });

  describe("createDeployment", () => {
    it("creates and returns a deployment", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "j1", connection_id: "c1", workspace_id: "w1", status: "deployed" });
      const result = await methods.createDeployment({ jobId: "j1", connectionId: "c1", workspaceId: "w1", status: "deployed" } as any);
      expect(result.id).toBe("1");
    });
  });

  describe("updateDeployment", () => {
    it("updates and returns a deployment", async () => {
      db.queueTakeFirst({ id: "1", job_id: "j1", connection_id: "c1", workspace_id: "w1", status: "deployed" });
      const result = await methods.updateDeployment("1", { status: "deployed" } as any);
      expect(result?.status).toBe("deployed");
    });
  });
});

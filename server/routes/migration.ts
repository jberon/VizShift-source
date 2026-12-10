import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { requireScope, scopeFromRequest } from "../middleware/scope";
import { validate } from "../middleware/validate";
import { insertMigrationPhaseSchema, insertPhaseAssignmentSchema, insertIntegrationConnectionSchema, insertDeploymentSchema } from "@shared/schema";
import { log } from "../index";
import { getClientInfo } from "./clientInfo";

export function registerMigrationRoutes(app: Express): void {
  app.get("/api/migration-phases", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const [phases, assignments] = await Promise.all([
      storage.getMigrationPhases(),
      storage.getPhaseAssignments(),
    ]);
    const dashboardCountMap = new Map<string, number>();
    const approvedCountMap = new Map<string, number>();
    for (const a of assignments) {
      dashboardCountMap.set(a.phaseId, (dashboardCountMap.get(a.phaseId) || 0) + 1);
      if (a.signoffStatus === "approved") {
        approvedCountMap.set(a.phaseId, (approvedCountMap.get(a.phaseId) || 0) + 1);
      }
    }
    const phasesWithCounts = phases.map((phase) => ({
      ...phase,
      dashboardCount: dashboardCountMap.get(phase.id) || 0,
      approvedCount: approvedCountMap.get(phase.id) || 0,
    }));
    res.json(phasesWithCounts);
  }));

  app.get("/api/migration-phases/:id", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const phase = await storage.getMigrationPhase(String(req.params.id));
    if (!phase) {
      return res.status(404).json({ error: "Migration phase not found" });
    }
    // Task #77 — scope-filter the embedded job rows so a phase view
    // never leaks dashboards outside the caller's department/data-class
    // allowlist. Assignments referencing out-of-scope jobs come back
    // with `dashboard: undefined`, which the client renders as
    // "restricted" rather than the full row.
    const scope = scopeFromRequest(req);
    const [assignments, jobs] = await Promise.all([
      storage.getPhaseAssignmentsByPhase(phase.id),
      storage.getConversionJobs({ scope }),
    ]);
    const jobMap = new Map(jobs.map((j) => [j.id, j]));
    const dashboards = assignments.map((a) => ({
      ...a,
      dashboard: jobMap.get(a.jobId),
    }));
    res.json({ ...phase, dashboards });
  }));

  app.post("/api/migration-phases", requireAuth, validate(insertMigrationPhaseSchema), asyncHandler(async (req: Request, res: Response) => {
    const { targetStartDate, targetEndDate, ...rest } = req.body;
    const phaseData = {
      ...rest,
      targetStartDate: targetStartDate ? new Date(targetStartDate) : null,
      targetEndDate: targetEndDate ? new Date(targetEndDate) : null,
    };
    const phase = await storage.createMigrationPhase(phaseData);
    res.status(201).json(phase);
  }));

  app.patch("/api/migration-phases/:id", requireAuth, validate(insertMigrationPhaseSchema.partial()), asyncHandler(async (req: Request, res: Response) => {
    const phase = await storage.updateMigrationPhase(String(req.params.id), req.body);
    if (!phase) {
      return res.status(404).json({ error: "Migration phase not found" });
    }
    res.json(phase);
  }));

  app.delete("/api/migration-phases/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    await storage.deleteMigrationPhase(String(req.params.id));
    res.status(204).send();
  }));

  app.post("/api/phase-assignments", requireAuth, validate(insertPhaseAssignmentSchema), asyncHandler(async (req: Request, res: Response) => {
    const assignment = await storage.createPhaseAssignment(req.body);
    res.status(201).json(assignment);
  }));

  app.patch("/api/phase-assignments/:id", requireAuth, validate(insertPhaseAssignmentSchema.partial()), asyncHandler(async (req: Request, res: Response) => {
    const assignment = await storage.updatePhaseAssignment(String(req.params.id), req.body);
    if (!assignment) {
      return res.status(404).json({ error: "Phase assignment not found" });
    }
    res.json(assignment);
  }));

  app.delete("/api/phase-assignments/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    await storage.deletePhaseAssignment(String(req.params.id));
    res.status(204).send();
  }));

  app.get("/api/integrations", asyncHandler(async (req: Request, res: Response) => {
    const connections = await storage.getIntegrationConnections();
    res.json(connections);
  }));

  app.get("/api/integrations/:id", asyncHandler(async (req: Request, res: Response) => {
    const connection = await storage.getIntegrationConnection(String(req.params.id));
    if (!connection) {
      return res.status(404).json({ error: "Integration not found" });
    }
    res.json(connection);
  }));

  app.post("/api/integrations", requireAuth, validate(insertIntegrationConnectionSchema), asyncHandler(async (req: Request, res: Response) => {
    const connection = await storage.createIntegrationConnection(req.body);
    res.status(201).json(connection);
  }));

  app.patch("/api/integrations/:id", requireAuth, validate(insertIntegrationConnectionSchema.partial()), asyncHandler(async (req: Request, res: Response) => {
    const connection = await storage.updateIntegrationConnection(String(req.params.id), req.body);
    if (!connection) {
      return res.status(404).json({ error: "Integration not found" });
    }
    res.json(connection);
  }));

  app.delete("/api/integrations/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    await storage.deleteIntegrationConnection(String(req.params.id));
    res.status(204).send();
  }));

  app.post("/api/integrations/:id/test", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const connection = await storage.getIntegrationConnection(String(req.params.id));
    if (!connection) {
      return res.status(404).json({ error: "Integration not found" });
    }

    await storage.updateIntegrationConnection(String(req.params.id), { status: "testing" });

    let success = false;
    let errorMessage = "";

    try {
      if (connection.type === "qlik_cloud" || connection.type === "qlik_sense_enterprise") {
        if (!connection.qlikTenantUrl || !connection.qlikApiKey) {
          throw new Error("Missing Qlik credentials");
        }
        const response = await fetch(`${connection.qlikTenantUrl}/api/v1/users/me`, {
          headers: {
            "Authorization": `Bearer ${connection.qlikApiKey}`,
            "Content-Type": "application/json",
          },
        });
        success = response.ok;
        if (!success) {
          errorMessage = `Qlik API returned ${response.status}`;
        }
      } else if (connection.type === "power_bi") {
        if (!connection.powerbiTenantId || !connection.powerbiClientId || !connection.powerbiClientSecret) {
          throw new Error("Missing Power BI credentials");
        }
        const tokenResponse = await fetch(
          `https://login.microsoftonline.com/${connection.powerbiTenantId}/oauth2/v2.0/token`,
          {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: connection.powerbiClientId,
              client_secret: connection.powerbiClientSecret,
              scope: "https://analysis.windows.net/powerbi/api/.default",
              grant_type: "client_credentials",
            }),
          }
        );
        success = tokenResponse.ok;
        if (!success) {
          const data = await tokenResponse.json();
          errorMessage = data.error_description || `Auth failed with status ${tokenResponse.status}`;
        }
      }
    } catch (error) {
      success = false;
      errorMessage = error instanceof Error ? error.message : "Connection test failed";
    }

    await storage.updateIntegrationConnection(String(req.params.id), {
      status: success ? "connected" : "error",
      lastConnectedAt: success ? new Date() : undefined,
      lastError: success ? null : errorMessage,
    });

    res.json({ success, error: errorMessage || undefined });
  }));

  app.post("/api/integrations/:id/sync", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const connection = await storage.getIntegrationConnection(String(req.params.id));
    if (!connection) {
      return res.status(404).json({ error: "Integration not found" });
    }

    let count = 0;

    if (connection.type === "qlik_cloud" || connection.type === "qlik_sense_enterprise") {
      await storage.deleteQlikAppsByConnection(connection.id);

      try {
        const response = await fetch(`${connection.qlikTenantUrl}/api/v1/apps`, {
          headers: {
            "Authorization": `Bearer ${connection.qlikApiKey}`,
            "Content-Type": "application/json",
          },
        });

        if (response.ok) {
          const data = await response.json();
          const apps = data.data || data || [];

          for (const app of apps) {
            await storage.createQlikApp({
              connectionId: connection.id,
              qlikAppId: app.id || app.resourceId,
              name: app.name || "Untitled",
              description: app.description || null,
              owner: app.owner?.name || app.ownerId || null,
              lastReloadTime: app.lastReloadTime ? new Date(app.lastReloadTime) : null,
              publishTime: app.publishTime ? new Date(app.publishTime) : null,
              spaceId: app.spaceId || null,
              spaceName: app.spaceName || null,
              thumbnail: app.thumbnail || null,
              metadata: app,
            });
            count++;
          }
        }
      } catch (error) {
        log("Error syncing Qlik apps: " + (error instanceof Error ? error.message : String(error)), "error");
      }
    } else if (connection.type === "power_bi") {
      await storage.deletePowerbiWorkspacesByConnection(connection.id);

      try {
        const tokenResponse = await fetch(
          `https://login.microsoftonline.com/${connection.powerbiTenantId}/oauth2/v2.0/token`,
          {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: connection.powerbiClientId!,
              client_secret: connection.powerbiClientSecret!,
              scope: "https://analysis.windows.net/powerbi/api/.default",
              grant_type: "client_credentials",
            }),
          }
        );

        if (tokenResponse.ok) {
          const tokenData = await tokenResponse.json();
          const accessToken = tokenData.access_token;

          const workspacesResponse = await fetch(
            "https://api.powerbi.com/v1.0/myorg/groups",
            {
              headers: {
                "Authorization": `Bearer ${accessToken}`,
                "Content-Type": "application/json",
              },
            }
          );

          if (workspacesResponse.ok) {
            const workspacesData = await workspacesResponse.json();
            const workspaces = workspacesData.value || [];

            for (const ws of workspaces) {
              await storage.createPowerbiWorkspace({
                connectionId: connection.id,
                workspaceId: ws.id,
                name: ws.name,
                type: ws.type || "Workspace",
                isReadOnly: ws.isReadOnly ? 1 : 0,
                isOnDedicatedCapacity: ws.isOnDedicatedCapacity ? 1 : 0,
                metadata: ws,
              });
              count++;
            }
          }
        }
      } catch (error) {
        log("Error syncing Power BI workspaces: " + (error instanceof Error ? error.message : String(error)), "error");
      }
    }

    await storage.updateIntegrationConnection(String(req.params.id), {
      lastConnectedAt: new Date(),
    });

    res.json({ success: true, count });
  }));

  app.post("/api/jobs/import-qlik", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const { connectionId, qlikAppId, name } = req.body;

    if (!connectionId || !qlikAppId || !name) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const job = await storage.createConversionJob({
      name,
      status: "pending",
      priority: "normal",
      progress: 0,
      sourceFileName: `${name}.qvf`,
      sourceFileSize: 0,
      sourceFileType: "qvf",
      sourceFilePath: `/qlik-import/${connectionId}/${qlikAppId}`,
      department: null,
      submittedBy: "Qlik Import",
      category: "Qlik Import",
      tags: ["imported", "qlik"],
    });

    const clientInfo = getClientInfo(req);
    await storage.createAuditLog({
      jobId: job.id,
      action: "file_uploaded",
      details: {
        source: "qlik_import",
        connectionId,
        qlikAppId,
      },
      ...clientInfo,
    });

    res.status(201).json(job);
  }));

  app.get("/api/qlik-apps/:connectionId", asyncHandler(async (req: Request, res: Response) => {
    const apps = await storage.getQlikApps(String(req.params.connectionId));
    res.json(apps);
  }));

  app.get("/api/powerbi-workspaces/:connectionId", asyncHandler(async (req: Request, res: Response) => {
    const workspaces = await storage.getPowerbiWorkspaces(String(req.params.connectionId));
    res.json(workspaces);
  }));

  app.get("/api/deployments", asyncHandler(async (req: Request, res: Response) => {
    const deployments = await storage.getDeployments();
    res.json(deployments);
  }));

  app.get("/api/deployments/job/:jobId", asyncHandler(async (req: Request, res: Response) => {
    const deployments = await storage.getDeploymentsByJob(String(req.params.jobId));
    res.json(deployments);
  }));

  // Task #77 — promotion to a Power BI workspace must be ABAC-scoped
  // AND gated on `approval_state = 'approved'`. Custom resolver so the
  // ABAC predicate runs against the *target* job (request body carries
  // `jobId`), not a `:id` URL param.
  app.post(
    "/api/deployments",
    requireAuth,
    requireMinRole("analyst"),
    validate(insertDeploymentSchema),
    requireScope({
      action: "abac_scope_denied",
      resolveJob: async (r) => {
        const jobId = r.body?.jobId ? String(r.body.jobId) : "";
        if (!jobId) return null;
        const job = await storage.getConversionJob(jobId);
        if (!job) return null;
        return { id: job.id, department: job.department, dataClass: job.dataClass };
      },
    }),
    asyncHandler(async (req: Request, res: Response) => {
      const job = await storage.getConversionJob(String(req.body.jobId));
      if (!job) return res.status(404).json({ error: "Job not found" });
      if (job.approvalState !== "approved") {
        return res.status(409).json({
          error: "Conversion must be approved before promotion to a workspace",
          code: "APPROVAL_STATE_REQUIRED",
          currentState: job.approvalState,
          requiredStates: ["approved"],
        });
      }
      const deployment = await storage.createDeployment(req.body);
      res.status(201).json(deployment);
    }),
  );

  app.get("/api/impact-analysis/source/:sourceId", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const source = await storage.getDataSource(String(req.params.sourceId));
    if (!source) {
      return res.status(404).json({ error: "Data source not found" });
    }
    // Task #77 — scope-filter affected-dashboard list.
    const scope = scopeFromRequest(req);
    const [deps, jobs] = await Promise.all([
      storage.getDependenciesBySource(source.id),
      storage.getConversionJobs({ scope }),
    ]);
    const jobMap = new Map(jobs.map((j) => [j.id, j]));
    const affectedDashboards = deps.map((d) => jobMap.get(d.jobId)).filter(Boolean);
    res.json({
      source,
      affectedDashboards,
      totalAffected: affectedDashboards.length,
    });
  }));

  app.get("/api/impact-analysis/dashboard/:jobId", requireAuth, requireScope({
    action: "abac_scope_denied",
    resolveJob: async (req) => {
      const job = await storage.getConversionJob(String(req.params.jobId));
      if (!job) return null;
      return { id: job.id, department: job.department ?? null, dataClass: job.dataClass };
    },
  }), asyncHandler(async (req: Request, res: Response) => {
    const job = await storage.getConversionJob(String(req.params.jobId));
    if (!job) {
      return res.status(404).json({ error: "Dashboard not found" });
    }
    const [deps, sources, allDeps] = await Promise.all([
      storage.getDependenciesByJob(job.id),
      storage.getDataSources(),
      storage.getDependencies(),
    ]);
    const sourceMap = new Map(sources.map((s) => [s.id, s]));
    const usedSources = deps.map((d) => sourceMap.get(d.dataSourceId)).filter(Boolean);

    const mySourceIds = new Set(deps.map((d) => d.dataSourceId));
    const relatedJobIds = new Set<string>();
    for (const otherDep of allDeps) {
      if (mySourceIds.has(otherDep.dataSourceId) && otherDep.jobId !== job.id) {
        relatedJobIds.add(otherDep.jobId);
      }
    }
    // Task #77 — scope-filter related-dashboard list.
    const scope = scopeFromRequest(req);
    const jobs = await storage.getConversionJobs({ scope });
    const jobMap = new Map(jobs.map((j) => [j.id, j]));
    const relatedDashboards = Array.from(relatedJobIds).map((id) => jobMap.get(id)).filter(Boolean);

    res.json({
      dashboard: job,
      dataSources: usedSources,
      relatedDashboards,
      totalRelated: relatedDashboards.length,
    });
  }));
}

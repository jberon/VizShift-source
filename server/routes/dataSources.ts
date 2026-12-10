import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { insertDataSourceSchema, insertDependencySchema } from "@shared/schema";
import { auditedGovernanceMutation } from "./governanceAudit";

export function registerDataSourceRoutes(app: Express): void {
  app.get("/api/data-sources", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const [sources, deps] = await Promise.all([
      storage.getDataSources(),
      storage.getDependencies(),
    ]);
    const depCountBySource = new Map<string, number>();
    for (const d of deps) {
      depCountBySource.set(d.dataSourceId, (depCountBySource.get(d.dataSourceId) || 0) + 1);
    }
    const sourcesWithCounts = sources.map((source) => ({
      ...source,
      linkedDashboardsCount: depCountBySource.get(source.id) || 0,
    }));
    res.json(sourcesWithCounts);
  }));

  app.get("/api/data-sources/:id", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const source = await storage.getDataSource(String(req.params.id));
    if (!source) {
      return res.status(404).json({ error: "Data source not found" });
    }
    const [deps, jobs] = await Promise.all([
      storage.getDependenciesBySource(source.id),
      storage.getConversionJobs(),
    ]);
    const jobMap = new Map(jobs.map((j) => [j.id, j.name]));
    const linkedDashboards = deps.map((d) => ({
      ...d,
      dashboardName: jobMap.get(d.jobId) || d.jobId,
    }));
    res.json({ ...source, linkedDashboards });
  }));

  app.post("/api/data-sources", requireMinRole("analyst"), validate(insertDataSourceSchema), asyncHandler(async (req: Request, res: Response) => {
    const source = await auditedGovernanceMutation(
      req,
      (s) => s.createDataSource(req.body),
      (source) => ({
        action: "governance_record_created",
        recordType: "data_source",
        recordId: source.id,
        details: { name: source.name },
      }),
    );
    res.status(201).json(source);
  }));

  app.patch("/api/data-sources/:id", requireMinRole("analyst"), validate(insertDataSourceSchema.partial()), asyncHandler(async (req: Request, res: Response) => {
    const source = await auditedGovernanceMutation(
      req,
      (s) => s.updateDataSource(String(req.params.id), req.body),
      (source) => source
        ? {
            action: "governance_record_updated",
            recordType: "data_source",
            recordId: source.id,
            details: { name: source.name },
          }
        : null,
    );
    if (!source) {
      return res.status(404).json({ error: "Data source not found" });
    }
    res.json(source);
  }));

  app.delete("/api/data-sources/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteDataSource(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "data_source",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Data source not found" });
    }
    res.status(204).send();
  }));

  // Deliberate exception (Task #291): the connectivity "test" mutates nothing
  // (honesty policy — it can't probe without stored credentials), so it stays
  // at requireAuth with no audit row.
  app.post("/api/data-sources/:id/test-connection", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const source = await storage.getDataSource(String(req.params.id));
    if (!source) {
      return res.status(404).json({ error: "Data source not found" });
    }

    // Honesty policy: VizShift does not store live credentials on the data-source
    // record, so this endpoint cannot perform a real connectivity probe — and it
    // MUST NOT fabricate one. (Previously this slept a random delay, returned a
    // `Math.random() > 0.3` coin-flip "success" with a made-up latency, and even
    // flipped credentialStatus to "configured" on that fake success.) Live
    // source-DB probing runs in the QVD Registry ingestion path
    // (server/services/qvdRegistryDbProbe.ts), which is supplied real credentials.
    res.json({
      success: false,
      verified: false,
      message: `Connectivity to ${source.name} was not verified`,
      error:
        "VizShift can't automatically test this connection from here — source credentials aren't stored on the data source. Verify connectivity with your DBA tooling, or ingest via the QVD Registry, which probes the live source.",
    });
  }));

  app.get("/api/dependencies", asyncHandler(async (req: Request, res: Response) => {
    const [deps, jobs, sources] = await Promise.all([
      storage.getDependencies(),
      storage.getConversionJobs(),
      storage.getDataSources(),
    ]);
    const jobMap = new Map(jobs.map((j) => [j.id, j.name]));
    const sourceMap = new Map(sources.map((s) => [s.id, s.name]));
    const enrichedDeps = deps.map((d) => ({
      ...d,
      dashboardName: jobMap.get(d.jobId) || "Unknown",
      dataSourceName: sourceMap.get(d.dataSourceId) || "Unknown",
    }));
    res.json(enrichedDeps);
  }));

  app.get("/api/dependencies/by-job/:jobId", asyncHandler(async (req: Request, res: Response) => {
    const [deps, sources] = await Promise.all([
      storage.getDependenciesByJob(String(req.params.jobId)),
      storage.getDataSources(),
    ]);
    const sourceMap = new Map(sources.map((s) => [s.id, s.name]));
    const enrichedDeps = deps.map((d) => ({
      ...d,
      dataSourceName: sourceMap.get(d.dataSourceId) || "Unknown",
    }));
    res.json(enrichedDeps);
  }));

  app.get("/api/dependencies/by-source/:sourceId", asyncHandler(async (req: Request, res: Response) => {
    const [deps, jobs] = await Promise.all([
      storage.getDependenciesBySource(String(req.params.sourceId)),
      storage.getConversionJobs(),
    ]);
    const jobMap = new Map(jobs.map((j) => [j.id, j.name]));
    const enrichedDeps = deps.map((d) => ({
      ...d,
      dashboardName: jobMap.get(d.jobId) || "Unknown",
    }));
    res.json(enrichedDeps);
  }));

  app.post("/api/dependencies", requireMinRole("analyst"), validate(insertDependencySchema), asyncHandler(async (req: Request, res: Response) => {
    const dep = await auditedGovernanceMutation(
      req,
      (s) => s.createDependency(req.body),
      (dep) => ({
        action: "governance_record_created",
        recordType: "dependency",
        recordId: dep.id,
        jobId: dep.jobId,
        details: { dataSourceId: dep.dataSourceId },
      }),
    );
    res.status(201).json(dep);
  }));

  app.delete("/api/dependencies/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteDependency(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "dependency",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Dependency not found" });
    }
    res.status(204).send();
  }));
}

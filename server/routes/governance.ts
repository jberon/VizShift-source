import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireMinRole } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { auditedGovernanceMutation } from "./governanceAudit";
import {
  insertRoiTrackingSchema,
  insertAdoptionAnalyticsSchema,
  insertComplianceCertificationSchema,
  insertRiskScoreSchema,
  insertCommunicationSchema,
  insertTrainingScheduleSchema,
} from "@shared/schema";
import { log } from "../index";

export function registerGovernanceRoutes(app: Express): void {
  app.get("/api/migration-metrics", asyncHandler(async (req: Request, res: Response) => {
    const metrics = await storage.getMigrationMetrics();
    res.json(metrics);
  }));

  app.get("/api/migration-metrics/latest", asyncHandler(async (req: Request, res: Response) => {
    const metrics = await storage.getLatestMigrationMetrics();
    res.json(metrics || {});
  }));

  app.post("/api/migration-metrics/calculate", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const metrics = await auditedGovernanceMutation(
      req,
      (s) => s.calculateMigrationMetrics(),
      (metrics) => ({
        action: "governance_record_created",
        recordType: "migration_metrics",
        recordId: metrics.id,
        details: { source: "calculate" },
      }),
    );
    res.status(201).json(metrics);
  }));

  app.get("/api/roi-tracking", asyncHandler(async (req: Request, res: Response) => {
    const tracking = await storage.getRoiTracking();
    res.json(tracking);
  }));

  app.get("/api/roi-tracking/summary", asyncHandler(async (req: Request, res: Response) => {
    const summary = await storage.getRoiSummary();
    res.json(summary);
  }));

  app.get("/api/roi-tracking/job/:jobId", asyncHandler(async (req: Request, res: Response) => {
    const tracking = await storage.getRoiTrackingByJob(String(req.params.jobId));
    res.json(tracking);
  }));

  app.post("/api/roi-tracking", requireMinRole("analyst"), validate(insertRoiTrackingSchema), asyncHandler(async (req: Request, res: Response) => {
    const tracking = await auditedGovernanceMutation(
      req,
      (s) => s.createRoiTracking(req.body),
      (tracking) => ({
        action: "governance_record_created",
        recordType: "roi_tracking",
        recordId: tracking.id,
        jobId: tracking.jobId,
      }),
    );
    res.status(201).json(tracking);
  }));

  app.patch("/api/roi-tracking/:id", requireMinRole("analyst"), validate(insertRoiTrackingSchema.partial()), asyncHandler(async (req: Request, res: Response) => {
    const tracking = await auditedGovernanceMutation(
      req,
      (s) => s.updateRoiTracking(String(req.params.id), req.body),
      (tracking) => tracking
        ? {
            action: "governance_record_updated",
            recordType: "roi_tracking",
            recordId: tracking.id,
            jobId: tracking.jobId,
          }
        : null,
    );
    if (!tracking) {
      return res.status(404).json({ error: "ROI tracking not found" });
    }
    res.json(tracking);
  }));

  app.delete("/api/roi-tracking/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteRoiTracking(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "roi_tracking",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "ROI tracking not found" });
    }
    res.status(204).send();
  }));

  app.get("/api/adoption-analytics", asyncHandler(async (req: Request, res: Response) => {
    const analytics = await storage.getAdoptionAnalytics();
    res.json(analytics);
  }));

  app.get("/api/adoption-analytics/summary", asyncHandler(async (req: Request, res: Response) => {
    const summary = await storage.getAdoptionSummary();
    res.json(summary);
  }));

  app.get("/api/adoption-analytics/job/:jobId", asyncHandler(async (req: Request, res: Response) => {
    const analytics = await storage.getAdoptionAnalyticsByJob(String(req.params.jobId));
    res.json(analytics || {});
  }));

  app.post("/api/adoption-analytics", requireMinRole("analyst"), validate(insertAdoptionAnalyticsSchema), asyncHandler(async (req: Request, res: Response) => {
    const analytics = await auditedGovernanceMutation(
      req,
      (s) => s.createAdoptionAnalytics(req.body),
      (analytics) => ({
        action: "governance_record_created",
        recordType: "adoption_analytics",
        recordId: analytics.id,
        jobId: analytics.jobId,
      }),
    );
    res.status(201).json(analytics);
  }));

  app.patch("/api/adoption-analytics/:id", requireMinRole("analyst"), validate(insertAdoptionAnalyticsSchema.partial()), asyncHandler(async (req: Request, res: Response) => {
    const analytics = await auditedGovernanceMutation(
      req,
      (s) => s.updateAdoptionAnalytics(String(req.params.id), req.body),
      (analytics) => analytics
        ? {
            action: "governance_record_updated",
            recordType: "adoption_analytics",
            recordId: analytics.id,
            jobId: analytics.jobId,
          }
        : null,
    );
    if (!analytics) {
      return res.status(404).json({ error: "Adoption analytics not found" });
    }
    res.json(analytics);
  }));

  app.delete("/api/adoption-analytics/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteAdoptionAnalytics(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "adoption_analytics",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Adoption analytics not found" });
    }
    res.status(204).send();
  }));

  app.get("/api/compliance-certifications", asyncHandler(async (req: Request, res: Response) => {
    const certifications = await storage.getComplianceCertifications();
    res.json(certifications);
  }));

  app.get("/api/compliance-certifications/:id", asyncHandler(async (req: Request, res: Response) => {
    const certification = await storage.getComplianceCertification(String(req.params.id));
    if (!certification) {
      return res.status(404).json({ error: "Compliance certification not found" });
    }
    res.json(certification);
  }));

  app.post("/api/compliance-certifications", requireMinRole("analyst"), validate(insertComplianceCertificationSchema), asyncHandler(async (req: Request, res: Response) => {
    const certification = await auditedGovernanceMutation(
      req,
      (s) => s.createComplianceCertification(req.body),
      (certification) => ({
        action: "governance_record_created",
        recordType: "compliance_certification",
        recordId: certification.id,
        jobId: certification.jobId,
      }),
    );
    res.status(201).json(certification);
  }));

  app.patch("/api/compliance-certifications/:id", requireMinRole("analyst"), validate(insertComplianceCertificationSchema.partial()), asyncHandler(async (req: Request, res: Response) => {
    const certification = await auditedGovernanceMutation(
      req,
      (s) => s.updateComplianceCertification(String(req.params.id), req.body),
      (certification) => certification
        ? {
            action: "governance_record_updated",
            recordType: "compliance_certification",
            recordId: certification.id,
            jobId: certification.jobId,
          }
        : null,
    );
    if (!certification) {
      return res.status(404).json({ error: "Compliance certification not found" });
    }
    res.json(certification);
  }));

  app.delete("/api/compliance-certifications/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteComplianceCertification(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "compliance_certification",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Compliance certification not found" });
    }
    res.status(204).send();
  }));

  app.get("/api/risk-scores", asyncHandler(async (req: Request, res: Response) => {
    const scores = await storage.getRiskScores();
    res.json(scores);
  }));

  app.get("/api/risk-scores/job/:jobId", asyncHandler(async (req: Request, res: Response) => {
    const score = await storage.getRiskScoreByJob(String(req.params.jobId));
    res.json(score || {});
  }));

  app.post("/api/risk-scores/calculate-all", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    // The whole recompute batch + its single summary audit row commit as ONE
    // transaction (Task #550). Risk scores are derived, re-runnable records,
    // so all-or-nothing is safe: if the audit append fails, the recompute
    // rolls back and the operator simply retries. The per-job try/catch
    // still skips jobs whose score computation fails at the JS level; a
    // 0-score pass persists nothing and audits nothing (bulk convention).
    const { scores } = await auditedGovernanceMutation(
      req,
      async (s) => {
        const jobs = await s.getConversionJobs();
        const scores = [];
        for (const job of jobs) {
          try {
            const score = await s.calculateRiskScore(job.id);
            if (score) scores.push(score);
          } catch (error) {
            log(`Error calculating risk score for job ${job.id}: ` + (error instanceof Error ? error.message : String(error)), "error");
          }
        }
        return { scores };
      },
      ({ scores }) => scores.length > 0
        ? {
            action: "governance_record_created",
            recordType: "risk_score",
            recordId: null,
            details: {
              bulk: true,
              source: "calculate-all",
              scoresCalculated: scores.length,
              recordIds: scores.map((s) => s.id),
            },
          }
        : null,
    );
    res.json({ calculated: scores.length, scores });
  }));

  app.post("/api/risk-scores/calculate/:jobId", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const score = await auditedGovernanceMutation(
      req,
      (s) => s.calculateRiskScore(String(req.params.jobId)),
      (score) => ({
        action: "governance_record_created",
        recordType: "risk_score",
        recordId: score.id,
        jobId: String(req.params.jobId),
        details: { source: "calculate" },
      }),
    );
    res.status(201).json(score);
  }));

  app.post("/api/risk-scores", requireMinRole("analyst"), validate(insertRiskScoreSchema), asyncHandler(async (req: Request, res: Response) => {
    const score = await auditedGovernanceMutation(
      req,
      (s) => s.createRiskScore(req.body),
      (score) => ({
        action: "governance_record_created",
        recordType: "risk_score",
        recordId: score.id,
        jobId: score.jobId,
      }),
    );
    res.status(201).json(score);
  }));

  app.delete("/api/risk-scores/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteRiskScore(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "risk_score",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Risk score not found" });
    }
    res.status(204).send();
  }));

  app.get("/api/communications", asyncHandler(async (req: Request, res: Response) => {
    const communications = await storage.getCommunications();
    res.json(communications);
  }));

  app.get("/api/communications/:id", asyncHandler(async (req: Request, res: Response) => {
    const communication = await storage.getCommunication(String(req.params.id));
    if (!communication) {
      return res.status(404).json({ error: "Communication not found" });
    }
    res.json(communication);
  }));

  app.post("/api/communications", requireMinRole("analyst"), validate(insertCommunicationSchema), asyncHandler(async (req: Request, res: Response) => {
    const communication = await auditedGovernanceMutation(
      req,
      (s) => s.createCommunication(req.body),
      (communication) => ({
        action: "governance_record_created",
        recordType: "communication",
        recordId: communication.id,
        details: { phaseId: communication.phaseId },
      }),
    );
    res.status(201).json(communication);
  }));

  app.patch("/api/communications/:id", requireMinRole("analyst"), validate(insertCommunicationSchema.partial()), asyncHandler(async (req: Request, res: Response) => {
    const communication = await auditedGovernanceMutation(
      req,
      (s) => s.updateCommunication(String(req.params.id), req.body),
      (communication) => communication
        ? {
            action: "governance_record_updated",
            recordType: "communication",
            recordId: communication.id,
            details: { phaseId: communication.phaseId },
          }
        : null,
    );
    if (!communication) {
      return res.status(404).json({ error: "Communication not found" });
    }
    res.json(communication);
  }));

  app.delete("/api/communications/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteCommunication(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "communication",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Communication not found" });
    }
    res.status(204).send();
  }));

  app.get("/api/checklist-items", asyncHandler(async (req: Request, res: Response) => {
    const { communicationId, phaseId, department } = req.query;
    const items = await storage.getChecklistItems(
      communicationId as string | undefined,
      phaseId as string | undefined,
      department as string | undefined
    );
    res.json(items);
  }));

  app.post("/api/checklist-items", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const data = {
      ...req.body,
      isCompleted: typeof req.body.isCompleted === 'boolean' ? (req.body.isCompleted ? 1 : 0) : req.body.isCompleted,
      dueDate: req.body.dueDate ? new Date(req.body.dueDate) : undefined,
    };
    const item = await auditedGovernanceMutation(
      req,
      (s) => s.createChecklistItem(data),
      (item) => ({
        action: "governance_record_created",
        recordType: "checklist_item",
        recordId: item.id,
        details: { phaseId: item.phaseId, communicationId: item.communicationId },
      }),
    );
    res.status(201).json(item);
  }));

  app.patch("/api/checklist-items/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const data = {
      ...req.body,
      isCompleted: typeof req.body.isCompleted === 'boolean' ? (req.body.isCompleted ? 1 : 0) : req.body.isCompleted,
      dueDate: req.body.dueDate ? new Date(req.body.dueDate) : undefined,
    };
    const item = await auditedGovernanceMutation(
      req,
      (s) => s.updateChecklistItem(String(req.params.id), data),
      (item) => item
        ? {
            action: "governance_record_updated",
            recordType: "checklist_item",
            recordId: item.id,
            details: { phaseId: item.phaseId, communicationId: item.communicationId },
          }
        : null,
    );
    if (!item) {
      return res.status(404).json({ error: "Checklist item not found" });
    }
    res.json(item);
  }));

  app.delete("/api/checklist-items/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteChecklistItem(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "checklist_item",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Checklist item not found" });
    }
    res.status(204).send();
  }));

  app.get("/api/training-schedules", asyncHandler(async (req: Request, res: Response) => {
    const schedules = await storage.getTrainingSchedules();
    res.json(schedules);
  }));

  app.get("/api/training-schedules/:id", asyncHandler(async (req: Request, res: Response) => {
    const schedule = await storage.getTrainingSchedule(String(req.params.id));
    if (!schedule) {
      return res.status(404).json({ error: "Training schedule not found" });
    }
    res.json(schedule);
  }));

  app.post("/api/training-schedules", requireMinRole("analyst"), validate(insertTrainingScheduleSchema), asyncHandler(async (req: Request, res: Response) => {
    const data = {
      ...req.body,
      scheduledAt: req.body.scheduledAt ? new Date(req.body.scheduledAt) : undefined,
    };
    const schedule = await auditedGovernanceMutation(
      req,
      (s) => s.createTrainingSchedule(data),
      (schedule) => ({
        action: "governance_record_created",
        recordType: "training_schedule",
        recordId: schedule.id,
        details: { phaseId: schedule.phaseId },
      }),
    );
    res.status(201).json(schedule);
  }));

  app.patch("/api/training-schedules/:id", requireMinRole("analyst"), validate(insertTrainingScheduleSchema.partial()), asyncHandler(async (req: Request, res: Response) => {
    const data = {
      ...req.body,
      scheduledAt: req.body.scheduledAt ? new Date(req.body.scheduledAt) : undefined,
    };
    const schedule = await auditedGovernanceMutation(
      req,
      (s) => s.updateTrainingSchedule(String(req.params.id), data),
      (schedule) => schedule
        ? {
            action: "governance_record_updated",
            recordType: "training_schedule",
            recordId: schedule.id,
            details: { phaseId: schedule.phaseId },
          }
        : null,
    );
    if (!schedule) {
      return res.status(404).json({ error: "Training schedule not found" });
    }
    res.json(schedule);
  }));

  app.delete("/api/training-schedules/:id", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    const deleted = await auditedGovernanceMutation(
      req,
      (s) => s.deleteTrainingSchedule(String(req.params.id)),
      (deleted) =>
        deleted
          ? {
              action: "governance_record_deleted",
              recordType: "training_schedule",
              recordId: String(req.params.id),
            }
          : null,
    );
    if (!deleted) {
      return res.status(404).json({ error: "Training schedule not found" });
    }
    res.status(204).send();
  }));
}

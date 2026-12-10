import type { Express, Request, Response } from "express";
import { requireAuth, requireMinRole } from "../../middleware/auth";
import { asyncHandler } from "../../middleware/errorHandler";
import { auditedRegistryMutation, reject } from "./shared";

export function registerDeletionRoutes(app: Express): void {
  app.delete(
    "/api/admin/qvd-registry/:id",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const existing = await auditedRegistryMutation(
        req,
        async (s) => {
          const found = await s.getQvdRegistryEntry(id);
          if (!found) return null;
          const deleted = await s.deleteQvdRegistryEntry(id);
          return deleted ? found : null;
        },
        (found) =>
          found
            ? { op: "delete", id: found.id, pattern: found.filenamePattern }
            : null,
      );
      if (!existing) return reject(res, 404, "registry entry not found");
      res.json({ ok: true });
    }),
  );
}

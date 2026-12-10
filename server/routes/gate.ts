import type { Express, Request, Response } from "express";
import { z } from "zod";
import { getSharedGatePassword, isGateUnlocked } from "../middleware/gate";

const unlockSchema = z.object({ password: z.string().min(1).max(200) });

export function registerGateRoutes(app: Express): void {
  app.get("/api/gate/status", (req: Request, res: Response) => {
    res.json({ unlocked: isGateUnlocked(req) });
  });

  app.post("/api/gate/unlock", (req: Request, res: Response) => {
    const parsed = unlockSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Password required" });
      return;
    }
    if (parsed.data.password !== getSharedGatePassword()) {
      res.status(401).json({ error: "Incorrect password" });
      return;
    }
    if (req.session) {
      req.session.gatePassed = true;
    }
    res.json({ unlocked: true });
  });

  app.post("/api/gate/lock", (req: Request, res: Response) => {
    if (req.session) {
      req.session.gatePassed = false;
    }
    res.json({ unlocked: false });
  });

  // Public probe so the SPA knows whether it's running on the public
  // download portal (Replit autoscale, PORTAL_ONLY=true) vs a real
  // on-prem install. The portal flow auto-routes "/" to /local-setup
  // and pre-opens the gate password dialog.
  //
  // `demoData` reports whether admin-loaded sample data is present
  // (Settings → Sample data). It drives the client's demo-mode banner
  // and sample-data badges on ANY install. Cached (30s) and fail-open to
  // `false`: the public probe must never break or slow down because the
  // DB is unavailable.
  app.get("/api/portal-status", async (_req: Request, res: Response) => {
    let demoData = false;
    try {
      const { demoDataPresent } = await import("../demo/demoData");
      demoData = await demoDataPresent();
    } catch {
      // DB down or storage unavailable — report no demo data.
    }
    res.json({ portalOnly: process.env.PORTAL_ONLY === "true", demoData });
  });
}

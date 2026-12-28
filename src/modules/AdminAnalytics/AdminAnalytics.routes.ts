import { Router } from "express";

import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { getAdminAnalytics } from "./AdminAnalytics.service.ts";

const router = Router();

// Mounted at /api/v1/analytics. Admin only, and it reads no input at all.
router.get("/admin", requireAuth, requireRole("ADMIN"), async (_req, res) => {
  res.status(200).json(await getAdminAnalytics());
});

export default router;

import { Router } from "express";

import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { getOperatorAnalytics } from "./OperatorAnalytics.service.ts";

const router = Router();

// Mounted at /api/v1/analytics. Reads no input: the operator comes from the JWT.
router.get("/operator", requireAuth, requireRole("OPERATOR"), async (req, res) => {
  res.status(200).json(await getOperatorAnalytics(req.user!.userId));
});

export default router;

import { Router } from "express";

import { createConsultationSlotSchema } from "../../lib/validation/consultation-slots.schema.ts";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import { createConsultationSlotHandler } from "./ConsultationSlot.controller.ts";

const router = Router();

// Mounted at /api/v1/operator/slots in routes/index.ts.
// Order matters: verify JWT first, then check role, then validate the body.
router.post(
  "/",
  requireAuth,
  requireRole("OPERATOR"),
  validate(createConsultationSlotSchema),
  createConsultationSlotHandler,
);

export default router;

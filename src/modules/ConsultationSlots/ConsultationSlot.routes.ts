import { Router } from "express";

import {
  createConsultationSlotSchema,
  listOperatorConsultationSlotsQuerySchema,
} from "../../lib/validation/consultation-slots.schema.ts";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import {
  createConsultationSlotHandler,
  getOperatorConsultationSlotsHandler,
} from "./ConsultationSlot.controller.ts";

const router = Router();

// Mounted at /api/v1/operator/slots in routes/index.ts.
// Order matters: verify JWT first, then check role, then validate the request.
router.post(
  "/",
  requireAuth,
  requireRole("OPERATOR"),
  validate(createConsultationSlotSchema),
  createConsultationSlotHandler,
);

// Returns only the authenticated operator's own slots. Query params are rejected
// so a client cannot ask for another operator's/doctor's data.
router.get(
  "/",
  requireAuth,
  requireRole("OPERATOR"),
  validate({ query: listOperatorConsultationSlotsQuerySchema }),
  getOperatorConsultationSlotsHandler,
);

export default router;

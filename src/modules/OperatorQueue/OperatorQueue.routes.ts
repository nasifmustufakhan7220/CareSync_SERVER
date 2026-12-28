import { Router } from "express";

import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import {
  appointmentIdParamsSchema,
  updateConsultationProgressSchema,
} from "../../lib/validation/operator-queue.schema.ts";
import {
  getOperatorQueueHandler,
  updateConsultationProgressHandler,
} from "./OperatorQueue.controller.ts";

const router = Router();

// Every route here: valid JWT (401 otherwise) + OPERATOR role (403 otherwise).
router.get("/", requireAuth, requireRole("OPERATOR"), getOperatorQueueHandler);

router.patch(
  "/:appointmentId/progress",
  requireAuth,
  requireRole("OPERATOR"),
  validate({ params: appointmentIdParamsSchema, body: updateConsultationProgressSchema }),
  updateConsultationProgressHandler,
);

export default router;

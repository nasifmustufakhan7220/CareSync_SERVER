import { Router } from "express";

import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import {
  appointmentIdParamsSchema,
  updateAttendanceSchema,
  updateConsultationProgressSchema,
  type AppointmentIdParams,
  type UpdateAttendanceInput,
} from "../../lib/validation/operator-queue.schema.ts";
import {
  getOperatorQueueHandler,
  updateConsultationProgressHandler,
} from "./OperatorQueue.controller.ts";
import { getQueuePatientDetails, updateAttendance } from "./OperatorQueue.service.ts";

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

// Mark whether the patient attended one own Confirmed or Completed appointment.
router.patch(
  "/:appointmentId/attendance",
  requireAuth,
  requireRole("OPERATOR"),
  validate({ params: appointmentIdParamsSchema, body: updateAttendanceSchema }),
  async (req, res) => {
    const { appointmentId } = req.params as AppointmentIdParams;
    const { attendance } = req.body as UpdateAttendanceInput;
    const saved = await updateAttendance(req.user!.userId, appointmentId, attendance);
    res.status(200).json({ appointmentId, ...saved });
  },
);

// Symptoms and medical history of the patient of one own appointment (D-021).
router.get(
  "/:appointmentId/patient",
  requireAuth,
  requireRole("OPERATOR"),
  validate({ params: appointmentIdParamsSchema }),
  async (req, res) => {
    const { appointmentId } = req.params as AppointmentIdParams;
    res.status(200).json({ patient: await getQueuePatientDetails(req.user!.userId, appointmentId) });
  },
);

export default router;

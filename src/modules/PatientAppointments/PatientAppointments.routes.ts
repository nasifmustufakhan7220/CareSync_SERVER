import { Router } from "express";

import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import { appointmentIdParamsSchema } from "../../lib/validation/operator-queue.schema.ts";
import {
  cancelPatientAppointmentHandler,
  getPatientAppointmentsHandler,
  getPatientCancelledAppointmentsHandler,
} from "./PatientAppointments.controller.ts";

const router = Router();

// Mounted at /api/v1/patient/appointments in routes/index.ts.
// Order matters: verify JWT (401) → check PATIENT role (403) → validate → handler.
router.get("/", requireAuth, requireRole("PATIENT"), getPatientAppointmentsHandler);

// Only the logged-in patient's own Cancelled appointments. No user input is read.
router.get(
  "/cancelled",
  requireAuth,
  requireRole("PATIENT"),
  getPatientCancelledAppointmentsHandler,
);

router.patch(
  "/:appointmentId/cancel",
  requireAuth,
  requireRole("PATIENT"),
  validate({ params: appointmentIdParamsSchema }),
  cancelPatientAppointmentHandler,
);

export default router;

import { Router } from "express";

import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import { appointmentIdParamsSchema } from "../../lib/validation/operator-queue.schema.ts";
import { createReviewSchema } from "../../lib/validation/reviews.schema.ts";
import { createReviewHandler } from "../Reviews/Reviews.controller.ts";
import { createCheckoutHandler } from "../Payments/Payments.controller.ts";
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

// Starts an SSLCommerz payment for the patient's own unpaid appointment.
router.post(
  "/:appointmentId/payment",
  requireAuth,
  requireRole("PATIENT"),
  validate({ params: appointmentIdParamsSchema }),
  createCheckoutHandler,
);

// One rating per Completed appointment (D-012, D-044).
router.post(
  "/:appointmentId/review",
  requireAuth,
  requireRole("PATIENT"),
  validate({ params: appointmentIdParamsSchema, body: createReviewSchema }),
  createReviewHandler,
);

export default router;

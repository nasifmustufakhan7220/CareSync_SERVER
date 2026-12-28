import { Router } from "express";

import {
  appointmentIdParamsSchema,
  type AppointmentIdParams,
} from "../../lib/validation/operator-queue.schema.ts";
import {
  savePrescriptionSchema,
  type SavePrescriptionInput,
} from "../../lib/validation/prescriptions.schema.ts";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import { getPrescription, savePrescription } from "./Prescriptions.service.ts";

// Mounted at /api/v1/operator/queue. The operator reads and writes the
// prescription of an own appointment.
export const operatorPrescriptionRoutes = Router();

operatorPrescriptionRoutes.get(
  "/:appointmentId/prescription",
  requireAuth,
  requireRole("OPERATOR"),
  validate({ params: appointmentIdParamsSchema }),
  async (req, res) => {
    const { appointmentId } = req.params as AppointmentIdParams;
    const viewer = { role: "OPERATOR" as const, userId: req.user!.userId };
    res.status(200).json({ prescription: await getPrescription(viewer, appointmentId) });
  },
);

operatorPrescriptionRoutes.put(
  "/:appointmentId/prescription",
  requireAuth,
  requireRole("OPERATOR"),
  validate({ params: appointmentIdParamsSchema, body: savePrescriptionSchema }),
  async (req, res) => {
    const { appointmentId } = req.params as AppointmentIdParams;
    const prescription = await savePrescription(
      req.user!.userId,
      appointmentId,
      req.body as SavePrescriptionInput,
    );
    res.status(200).json({ prescription });
  },
);

// Mounted at /api/v1/patient/appointments. The patient reads the prescription
// of an own appointment. Admins have no prescription route at all (D-015).
export const patientPrescriptionRoutes = Router();

patientPrescriptionRoutes.get(
  "/:appointmentId/prescription",
  requireAuth,
  requireRole("PATIENT"),
  validate({ params: appointmentIdParamsSchema }),
  async (req, res) => {
    const { appointmentId } = req.params as AppointmentIdParams;
    const viewer = { role: "PATIENT" as const, userId: req.user!.userId };
    res.status(200).json({ prescription: await getPrescription(viewer, appointmentId) });
  },
);

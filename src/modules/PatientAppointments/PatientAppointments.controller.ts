import type { NextFunction, Request, Response } from "express";

import type { AppointmentIdParams } from "../../lib/validation/operator-queue.schema.ts";
import {
  cancelPatientAppointment,
  getPatientAppointments,
  getPatientCancelledAppointments,
} from "./PatientAppointments.service.ts";

// GET /patient/appointments
export const getPatientAppointmentsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }

    const appointments = await getPatientAppointments(req.user.userId);
    res.status(200).json({ appointments });
  } catch (error) {
    next(error);
  }
};

// GET /patient/appointments/cancelled
export const getPatientCancelledAppointmentsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }

    // Same response shape as the active list, so the client can reuse its schema.
    const appointments = await getPatientCancelledAppointments(req.user.userId);
    res.status(200).json({ appointments });
  } catch (error) {
    next(error);
  }
};

// PATCH /patient/appointments/:appointmentId/cancel
export const cancelPatientAppointmentHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }

    // Already checked by the validate() middleware before this handler runs.
    const { appointmentId } = req.params as AppointmentIdParams;

    const result = await cancelPatientAppointment(req.user.userId, appointmentId);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
};

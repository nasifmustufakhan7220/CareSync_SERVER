import type { NextFunction, Request, Response } from "express";

import type { DoctorIdParam } from "../../lib/validation/all-doctors.schema.ts";
import { getDoctorById } from "./DoctorDetails.service.ts";

export async function getDoctorByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    // The route runs the shared Zod validation middleware before this handler.
    const { id } = req.params as unknown as DoctorIdParam;
    const doctor = await getDoctorById(id);

    if (!doctor) {
      res.status(404).json({ message: "Doctor not found" });
      return;
    }

    res.status(200).json(doctor);
  } catch (error) {
    next(error);
  }
}

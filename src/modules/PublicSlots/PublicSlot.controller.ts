import type { NextFunction, Request, Response } from "express";

import type { ListPublicConsultationSlotsQuery } from "../../lib/validation/consultation-slots.schema.ts";
import { getPublicDoctorSlots } from "./PublicSlot.service.ts";

// GET /api/v1/slots?doctorId=<id> (public, D-036).
export async function getPublicDoctorSlotsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    // The route runs the shared Zod validation middleware before this handler,
    // so doctorId is already a validated 24-character hex string.
    const { doctorId } = req.query as unknown as ListPublicConsultationSlotsQuery;
    const result = await getPublicDoctorSlots(doctorId);

    // Unknown or not publicly eligible doctor (D-028).
    if (!result) {
      res.status(404).json({ message: "Doctor not found" });
      return;
    }

    // An eligible doctor with no slots still gets 200 { items: [] }.
    res.status(200).json(result);
  } catch (error) {
    // Unexpected failures go to the global safe error handler (500).
    next(error);
  }
}

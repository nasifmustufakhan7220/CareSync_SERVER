import type { NextFunction, Request, Response } from "express";

import type { AllDoctorsSearchQuery } from "../../lib/validation/all-doctors.schema.ts";
import { getAllDoctors } from "./AllDoctor.service.ts";

export async function getAllDoctorsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    // The route runs the shared Zod validation middleware before this handler.
    const query = req.query as unknown as AllDoctorsSearchQuery;
    const result = await getAllDoctors(query);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

import type { NextFunction, Request, Response } from "express";
import { getFeaturedMedicalSpecialists } from "./MedicalSpecialists.service.ts";

export async function getFeaturedMedicalSpecialistsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  void req;

  try {
    const result = await getFeaturedMedicalSpecialists();
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

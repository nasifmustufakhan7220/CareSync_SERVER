import type { NextFunction, Request, Response } from "express";

import type { CreateConsultationSlotInput } from "../../lib/validation/consultation-slots.schema.ts";
import {
  createConsultationSlot,
  getOperatorConsultationSlots,
} from "./ConsultationSlot.service.ts";

export async function createConsultationSlotHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    // requireAuth has already verified the JWT and placed { userId, role } on req.user.
    if (!req.user) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }

    // req.body was checked by validate(createConsultationSlotSchema).
    const input = req.body as CreateConsultationSlotInput;
    const slot = await createConsultationSlot(req.user.userId, input);

    res.status(201).json(slot);
  } catch (error) {
    next(error);
  }
}

export async function getOperatorConsultationSlotsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    // requireAuth has already verified the JWT and placed { userId, role } on req.user.
    if (!req.user) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }

    const slots = await getOperatorConsultationSlots(req.user.userId);
    res.status(200).json(slots);
  } catch (error) {
    next(error);
  }
}

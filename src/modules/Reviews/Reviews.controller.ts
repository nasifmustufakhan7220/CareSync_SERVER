import type { Request, Response } from "express";

import type { CreateReviewInput } from "../../lib/validation/reviews.schema.ts";
import { createReview, getPublicReviews } from "./Reviews.service.ts";

export async function createReviewHandler(req: Request, res: Response) {
  const { appointmentId } = req.params as { appointmentId: string };
  const input = req.body as CreateReviewInput;
  res.status(201).json(await createReview(req.user!.userId, appointmentId, input));
}

export async function getPublicReviewsHandler(req: Request, res: Response) {
  const { id } = req.params as { id: string };
  const reviews = await getPublicReviews(id);
  if (!reviews) {
    res.status(404).json({ message: "Doctor not found" });
    return;
  }
  res.status(200).json({ reviews });
}

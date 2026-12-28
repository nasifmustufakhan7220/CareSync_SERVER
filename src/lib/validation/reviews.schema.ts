import { z } from "zod";

// D-012: 1 to 5 whole stars and an optional comment. Extra fields are rejected.
export const createReviewSchema = z.strictObject({
  stars: z.number().int().min(1).max(5),
  comment: z.string().trim().max(500).optional(),
});

export type CreateReviewInput = z.infer<typeof createReviewSchema>;

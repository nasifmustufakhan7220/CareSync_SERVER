import { z } from "zod";

const pageNumberSchema = z
  .string()
  .regex(/^\d{1,6}$/, "Value must be a positive whole number")
  .transform(Number)
  .refine((value) => value > 0, "Value must be a positive whole number");

// GET /admin/payments: optional Paid/Unpaid filter plus page/limit (max 50).
export const adminPaymentsQuerySchema = z
  .strictObject({
    status: z.enum(["Paid", "Unpaid"]).optional(),
    page: pageNumberSchema.optional(),
    limit: pageNumberSchema.optional(),
  })
  .transform((query) => ({
    ...query,
    page: query.page ?? 1,
    limit: Math.min(query.limit ?? 20, 50),
  }));

export type AdminPaymentsQuery = z.infer<typeof adminPaymentsQuerySchema>;

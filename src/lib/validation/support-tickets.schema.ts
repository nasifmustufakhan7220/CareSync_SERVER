import { z } from "zod";

export const TICKET_STATUSES = ["Open", "Resolved"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

// POST body. The sender's name and email are NOT accepted here: the server
// reads them from the signed-in account, so nobody can send as someone else.
export const createTicketSchema = z.strictObject({
  subject: z
    .string()
    .trim()
    .min(3, "Subject must be at least 3 characters")
    .max(150, "Subject must be at most 150 characters"),
  message: z
    .string()
    .trim()
    .min(10, "Message must be at least 10 characters")
    .max(2000, "Message must be at most 2000 characters"),
});

const pageNumberSchema = z
  .string()
  .regex(/^\d{1,6}$/, "Value must be a positive whole number")
  .transform(Number)
  .refine((value) => value > 0, "Value must be a positive whole number");

// GET /admin/support-tickets: optional Open/Resolved filter plus page/limit (max 50).
export const adminTicketsQuerySchema = z
  .strictObject({
    status: z.enum(TICKET_STATUSES).optional(),
    page: pageNumberSchema.optional(),
    limit: pageNumberSchema.optional(),
  })
  .transform((query) => ({
    ...query,
    page: query.page ?? 1,
    limit: Math.min(query.limit ?? 20, 50),
  }));

export const ticketIdParamsSchema = z.strictObject({
  ticketId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid ticket ID"),
});

export type CreateTicketInput = z.infer<typeof createTicketSchema>;
export type AdminTicketsQuery = z.infer<typeof adminTicketsQuerySchema>;
export type TicketIdParams = z.infer<typeof ticketIdParamsSchema>;

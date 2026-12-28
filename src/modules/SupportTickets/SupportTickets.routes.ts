import { Router } from "express";
import { rateLimit } from "express-rate-limit";

import {
  adminTicketsQuerySchema,
  createTicketSchema,
  ticketIdParamsSchema,
  type AdminTicketsQuery,
  type CreateTicketInput,
  type TicketIdParams,
} from "../../lib/validation/support-tickets.schema.ts";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import { createTicket, getAdminTickets, resolveTicket } from "./SupportTickets.service.ts";

// Mounted at /api/v1/support-tickets. Any signed-in user can send a ticket (D-014).
export const supportTicketsRoutes = Router();

// Stops one account from flooding the admin's list: 5 tickets in 10 minutes.
const ticketLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user!.userId,
  message: { message: "You have sent several messages. Please wait a few minutes." },
});

supportTicketsRoutes.post("/", requireAuth, ticketLimiter, validate(createTicketSchema), async (req, res) => {
  const ticket = await createTicket(req.user!.userId, req.body as CreateTicketInput);
  res.status(201).json({ ticket });
});

// Mounted at /api/v1/admin/support-tickets. Valid JWT (401) + ADMIN role (403).
export const adminSupportTicketsRoutes = Router();
adminSupportTicketsRoutes.use(requireAuth, requireRole("ADMIN"));

adminSupportTicketsRoutes.get("/", validate({ query: adminTicketsQuerySchema }), async (req, res) => {
  res.status(200).json(await getAdminTickets(req.query as unknown as AdminTicketsQuery));
});

adminSupportTicketsRoutes.patch(
  "/:ticketId/resolve",
  validate({ params: ticketIdParamsSchema }),
  async (req, res) => {
    const { ticketId } = req.params as TicketIdParams;
    res.status(200).json({ ticket: await resolveTicket(ticketId) });
  },
);

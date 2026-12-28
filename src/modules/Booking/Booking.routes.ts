import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import { createBookingSchema } from "../../lib/validation/booking.schema.ts";
import { createBookingHandler } from "./Booking.controller.ts";

const router = Router();

// Order matters: verify JWT (401) → check PATIENT role (403) → validate body (422) → handler.
router.post(
  "/createBooking",
  requireAuth,
  requireRole("PATIENT"),
  validate({ body: createBookingSchema }),
  createBookingHandler,
);

export default router;

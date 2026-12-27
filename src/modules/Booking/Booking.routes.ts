import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { createBookingHandler } from "./Booking.controller.ts";



const router = Router();

router.post("/createBooking", requireAuth, requireRole('PATIENT'), createBookingHandler);

export default router;
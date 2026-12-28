import type { Request, Response } from "express";
import app from "./app.ts";
import { connectToMongoDB } from "./config/db.ts";
import { ensureConsultationSlotIndexes } from "./modules/ConsultationSlots/ConsultationSlot.service.ts";
import { ensureBookingIndexes } from "./modules/Booking/Booking.service.ts";
import { ensurePaymentIndexes } from "./modules/Payments/Payments.service.ts";
import { ensureReviewIndexes } from "./modules/Reviews/Reviews.service.ts";
import { ensureAiChatIndexes } from "./modules/AiAssistant/AiAssistant.service.ts";
import { ensureDepartments } from "./modules/Departments/Departments.service.ts";
import { ensurePrescriptionIndexes } from "./modules/Prescriptions/Prescriptions.service.ts";
import { ensureSupportTicketIndexes } from "./modules/SupportTickets/SupportTickets.service.ts";

// Vercel entry point. Locally, src/server.ts connects to MongoDB and calls
// app.listen(). On Vercel there is no listen(), so this handler connects once
// (on the first request), then passes every request to the Express app.
let ready: Promise<void> | null = null;

async function prepare() {
  await connectToMongoDB();
  await ensureConsultationSlotIndexes();
  await ensureBookingIndexes();
  await ensurePaymentIndexes();
  await ensureReviewIndexes();
  await ensureAiChatIndexes();
  await ensureDepartments();
  await ensurePrescriptionIndexes();
  await ensureSupportTicketIndexes();
}

export default async function handler(req: Request, res: Response) {
  try {
    // Later requests reuse the same promise instead of reconnecting.
    ready ??= prepare();
    await ready;
  } catch {
    // Clear it so the next request tries to connect again.
    ready = null;
    res.status(500).json({ message: "Internal Server Error" });
    return;
  }
  app(req, res);
}

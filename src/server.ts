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

// Connect to the database first; only then accept traffic.
async function start() {
  try {
    await connectToMongoDB();
    await ensureConsultationSlotIndexes();
    await ensureBookingIndexes();
    await ensurePaymentIndexes();
    await ensureReviewIndexes();
    await ensureAiChatIndexes();
    await ensureDepartments();
    await ensurePrescriptionIndexes();
    await ensureSupportTicketIndexes();
    app.listen(5000, () => {
      console.log("Server listening on port 5000");
    });
  } catch {
    console.error("Server failed to start");
    process.exit(1);
  }
}

start();

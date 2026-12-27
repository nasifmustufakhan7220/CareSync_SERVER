import app from "./app.ts";
import { connectToMongoDB } from "./config/db.ts";
import { ensureConsultationSlotIndexes } from "./modules/ConsultationSlots/ConsultationSlot.service.ts";
import { ensureBookingIndexes } from "./modules/Booking/Booking.service.ts";

// Connect to the database first; only then accept traffic.
async function start() {
  try {
    await connectToMongoDB();
    await ensureConsultationSlotIndexes();
    await ensureBookingIndexes();
    app.listen(5000, () => {
      console.log("Server listening on port 5000");
    });
  } catch {
    console.error("Server failed to start");
    process.exit(1);
  }
}

start();

import { MongoServerError, ObjectId } from "mongodb";
import { db } from "../../config/db.ts";
import type { CreateBookingInput } from "./Booking.model.ts";
import { AppError } from "../../lib/errors.ts";
import { getDhakaNow } from "../ConsultationSlots/ConsultationSlot.service.ts";
import { getPaymentDueAt, releaseExpiredBookings } from "../Payments/Payments.service.ts";
import { PUBLIC_DOCTOR_ELIGIBILITY } from "../AllDoctors/AllDoctor.service.ts";

// MongoDB's error code for "this value already exists in a unique index".
const DUPLICATE_KEY_ERROR_CODE = 11000;

// Run once when the server starts.
// Safety net: one slot can have only ONE active (Pending/Confirmed) booking.
// Even if two requests slip through at the same moment, MongoDB itself
// rejects the second insert. Cancelled bookings are not counted, so a
// cancelled slot can be booked again later.
export async function ensureBookingIndexes(): Promise<void> {
  await db.collection("bookings").createIndex(
    { slotId: 1 },
    {
      name: "bookings_one_active_per_slot",
      unique: true,
      partialFilterExpression: { status: { $in: ["Pending", "Confirmed"] } },
    },
  );
}

export const  createBooking = async (patientUserId: string, input:CreateBookingInput) => {
    const slotId = new ObjectId(input.slotId);
    // Free the slot first if an earlier patient did not pay in time.
    await releaseExpiredBookings({ slotId });
    const slotCollection = await db.collection("consultationSlots").findOne({ _id: slotId });
    if(!slotCollection) throw new AppError(404, "Consultation slot not found");

    // D-028: only a publicly eligible doctor's slots can be booked. Knowing a
    // hidden doctor's slot ID is not enough. Same 404 as a missing slot, so
    // nobody learns that the slot exists.
    const eligibleDoctor = await db.collection("user").findOne(
        { ...PUBLIC_DOCTOR_ELIGIBILITY, _id: slotCollection.doctorId },
        { projection: { _id: 1 } },
    );
    if (!eligibleDoctor) throw new AppError(404, "Consultation slot not found");

    const now = getDhakaNow();
    const isPast = slotCollection.date < now.date || (slotCollection.date === now.date && slotCollection.startTime <= now.time);

    if(isPast) throw new AppError(409, "This slot has already started");

    const updated = await db.collection("consultationSlots").findOneAndUpdate(
        {_id: slotId,status: "Available"},
        {$set: {status: "Booked",  updatedAt: new Date()}},
    );

    if (!updated) throw new AppError(409, "This slot was just booked");

    let appointment;
    try {
      appointment = await db.collection("bookings").insertOne({
        patientId: new ObjectId(patientUserId),   // JWT থেকে
        doctorId: slotCollection.doctorId,                  // slot থেকে
        slotId: slotCollection._id,
        consultationMode: slotCollection.consultationMode,  // slot থেকে
        feeBdt: slotCollection.consultationFee,             // slot থেকে
        contactPhone: input.contactPhone,
        symptoms: input.symptoms,
        medicalHistory: input.medicalHistory ?? "",
        status: "Pending",                        // D-009
        paymentStatus: "Unpaid",                  // D-010
        paymentDueAt: getPaymentDueAt(slotCollection.consultationFee), // D-042
        createdAt: new Date(),
      })
    } catch (error) {
      // The unique index found an active booking for this slot already.
      // The slot really is taken, so we keep it "Booked".
      if (error instanceof MongoServerError && error.code === DUPLICATE_KEY_ERROR_CODE) {
        throw new AppError(409, "This slot was just booked");
      }

      // Any other failure: we locked the slot above but saved no booking,
      // so open the slot again instead of leaving it stuck as "Booked".
      await db.collection("consultationSlots").updateOne(
        { _id: slotId, status: "Booked" },
        { $set: { status: "Available", updatedAt: new Date() } },
      )
      throw error
    }

  return { appointmentId: appointment.insertedId.toString(), message: "Booking created successfully" }
}
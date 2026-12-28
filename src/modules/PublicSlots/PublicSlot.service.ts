import { ObjectId } from "mongodb";

import { db } from "../../config/db.ts";
import { releaseExpiredBookings } from "../Payments/Payments.service.ts";
import { PUBLIC_DOCTOR_ELIGIBILITY } from "../AllDoctors/AllDoctor.service.ts";
import { getDhakaNow } from "../ConsultationSlots/ConsultationSlot.service.ts";
import type {
  ConsultationMode,
  ConsultationSlotDocument,
} from "../ConsultationSlots/ConsultationSlot.model.ts";

// One slot as returned by the public GET /api/v1/slots endpoint (D-036).
// Exactly the seven fields the client's availableSlotSchema expects; no doctorId,
// operator data, or patient information.
export interface PublicSlotItem {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  mode: ConsultationMode;
  consultationFeeBdt: number;
  isAvailable: boolean;
}

export interface PublicSlotsResponse {
  items: PublicSlotItem[];
}

// Only the slot fields needed for the public response are read from MongoDB.
const PUBLIC_SLOT_PROJECTION = {
  _id: 1,
  date: 1,
  startTime: 1,
  endTime: 1,
  consultationFee: 1,
  consultationMode: 1,
  status: 1,
} as const;

type PublicSlotRecord = Pick<
  ConsultationSlotDocument,
  "_id" | "date" | "startTime" | "endTime" | "consultationFee" | "consultationMode" | "status"
>;

function toPublicSlotItem(slot: PublicSlotRecord): PublicSlotItem {
  return {
    id: slot._id.toHexString(),
    date: slot.date,
    startTime: slot.startTime,
    endTime: slot.endTime,
    mode: slot.consultationMode,
    // The fee always comes from the stored slot, never from the request.
    consultationFeeBdt: slot.consultationFee,
    // Only the stored "Available" status is selectable; anything else is shown as booked.
    isAvailable: slot.status === "Available",
  };
}

// Returns the current and future slots of one publicly eligible doctor, or null
// when the doctor does not exist or is not eligible (the controller answers 404).
// The caller validates doctorId with listPublicConsultationSlotsQuerySchema first.
export async function getPublicDoctorSlots(
  doctorId: string,
): Promise<PublicSlotsResponse | null> {
  const doctorObjectId = new ObjectId(doctorId);

  // D-028: only OPERATOR + ACCEPTED + VERIFIED doctors are public. Only _id is read.
  const doctor = await db
    .collection("user")
    .findOne(
      { ...PUBLIC_DOCTOR_ELIGIBILITY, _id: doctorObjectId },
      { projection: { _id: 1 } },
    );

  if (!doctor) {
    return null;
  }

  // Slots of bookings that were not paid in time are available again (D-042).
  await releaseExpiredBookings({ doctorId: doctor._id });

  // D-036: exclude past slots in Asia/Dhaka. Dates and times are stored as
  // "YYYY-MM-DD" and "HH:mm" strings, so string comparison follows time order.
  // Kept: any later date, or today with a start time after the current minute.
  const now = getDhakaNow();

  const slots = await db
    .collection<ConsultationSlotDocument>("consultationSlots")
    .find(
      {
        doctorId: doctor._id,
        $or: [
          { date: { $gt: now.date } },
          { date: now.date, startTime: { $gt: now.time } },
        ],
      },
      { projection: PUBLIC_SLOT_PROJECTION, sort: { date: 1, startTime: 1 } },
    )
    .toArray();

  // An eligible doctor with no slots gets an empty list, not an error.
  return { items: slots.map(toPublicSlotItem) };
}

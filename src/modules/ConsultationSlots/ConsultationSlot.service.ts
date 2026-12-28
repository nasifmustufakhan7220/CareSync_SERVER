import { ObjectId } from "mongodb";

import { db } from "../../config/db.ts";
import { AppError } from "../../lib/errors.ts";
import type { CreateConsultationSlotInput } from "../../lib/validation/consultation-slots.schema.ts";
import {
  toConsultationSlotResponse,
  toOperatorConsultationSlotListItem,
  type ConsultationSlotDocument,
  type ConsultationSlotResponse,
  type OperatorConsultationSlotsResponse,
} from "./ConsultationSlot.model.ts";

// Better Auth stores users (including OPERATOR doctors) in the "user" collection.
interface OperatorDoctorRecord {
  _id: ObjectId;
  name: string;
  clinicAffiliation?: string;
  consultationFeeBdt?: number;
  status?: string;
}

// D-030: operator statuses that may view their own slot list.
const SLOT_LIST_ALLOWED_STATUSES: readonly string[] = ["PENDING", "ACCEPTED"];

// D-031 / D-034: operator statuses that may create slots (explicit allowlist).
const SLOT_CREATE_ALLOWED_STATUSES: readonly string[] = ["PENDING", "ACCEPTED"];

// Run once when the server starts. This index makes the overlap check fast.
export async function ensureConsultationSlotIndexes(): Promise<void> {
  await db.collection<ConsultationSlotDocument>("consultationSlots").createIndex(
    { doctorId: 1, date: 1, startTime: 1, endTime: 1 },
    { name: "consultation_slots_doctor_date_range" },
  );
}

// Returns today's date and current time in Asia/Dhaka, for example { date: "2026-12-26", time: "14:30" }.
export function getDhakaNow(): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());

  const values: Record<string, string> = {};
  for (const part of parts) {
    values[part.type] = part.value;
  }

  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

export async function createConsultationSlot(
  operatorUserId: string,
  input: CreateConsultationSlotInput,
): Promise<ConsultationSlotResponse> {
  // Step 1: the user ID comes from the verified JWT, so it must be a valid ObjectId.
  if (!ObjectId.isValid(operatorUserId)) {
    throw new AppError(401, "Unauthorized");
  }
  const operatorId = new ObjectId(operatorUserId);

  // Step 2: find this operator's doctor record in the "user" collection (D-029).
  // Only _id, name, clinicAffiliation, consultationFeeBdt and status are read (never password or email).
  const operator = await db
    .collection<OperatorDoctorRecord>("user")
    .findOne(
      { _id: operatorId, role: "OPERATOR" },
      { projection: { _id: 1, name: 1, clinicAffiliation: 1, consultationFeeBdt: 1, status: 1 } },
    );

  if (!operator) {
    throw new AppError(403, "No linked doctor profile found for this operator");
  }

  // Step 3 (D-031, D-033, D-034, D-035): operator status authorization.
  // Only PENDING and ACCEPTED may create slots. REJECTED, CANCELLED, and any
  // missing or unknown status are blocked with the same 403 response.
  if (!operator.status || !SLOT_CREATE_ALLOWED_STATUSES.includes(operator.status)) {
    throw new AppError(403, "Your operator account is not eligible to create slots.");
  }

  // Step 4: doctor profile eligibility (name and clinic are required).
  const doctorName = operator.name?.trim() ?? "";
  const clinicAffiliation = operator.clinicAffiliation?.trim() ?? "";
  if (!doctorName || !clinicAffiliation) {
    throw new AppError(
      403,
      "Operator doctor profile is missing required clinic information",
    );
  }

  // Step 4b (user decision): the slot fee is always the doctor's profile fee
  // (consultationFeeBdt, BDT). The request body cannot set a fee.
  const consultationFee = operator.consultationFeeBdt;
  if (typeof consultationFee !== "number" || !Number.isInteger(consultationFee) || consultationFee < 1) {
    throw new AppError(403, "Operator doctor profile is missing a valid consultation fee");
  }

  // Step 5a (D-020): past slots are not allowed. Dhaka time is used for every slot.
  const now = getDhakaNow();
  if (input.date < now.date || (input.date === now.date && input.startTime <= now.time)) {
    throw new AppError(409, "Cannot create a consultation slot in the past");
  }

  // Step 5b (D-020): for the same doctor and date, reject overlapping [start, end) ranges.
  // Adjacent slots are allowed because these comparisons are strict (< and >).
  const overlappingCount = await db
    .collection<ConsultationSlotDocument>("consultationSlots")
    .countDocuments(
      {
        doctorId: operator._id,
        date: input.date,
        startTime: { $lt: input.endTime },
        endTime: { $gt: input.startTime },
      },
      { limit: 1 },
    );

  if (overlappingCount > 0) {
    throw new AppError(409, "Slot overlaps an existing consultation slot");
  }

  // Step 6: build and save the slot. Doctor, clinic and operator IDs all come
  // from the server, never from the request body.
  const timestamp = new Date();
  const slot: ConsultationSlotDocument = {
    _id: new ObjectId(),
    doctorId: operator._id,
    doctorName,
    clinicAffiliation,
    date: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
    consultationFee,
    consultationMode: input.consultationMode,
    createdBy: { operatorId },
    status: "Available",
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  await db.collection<ConsultationSlotDocument>("consultationSlots").insertOne(slot);
  return toConsultationSlotResponse(slot);
}

// Projection for the operator's slot list: only the approved public fields.
// createdBy and any other internal fields are never read or returned.
const OPERATOR_SLOT_LIST_PROJECTION = {
  _id: 1,
  doctorId: 1,
  doctorName: 1,
  clinicAffiliation: 1,
  date: 1,
  startTime: 1,
  endTime: 1,
  consultationFee: 1,
  consultationMode: 1,
  status: 1,
  createdAt: 1,
  updatedAt: 1,
} as const;

export async function getOperatorConsultationSlots(
  operatorUserId: string,
): Promise<OperatorConsultationSlotsResponse> {
  // Identity comes only from the verified JWT, never from query parameters.
  if (!ObjectId.isValid(operatorUserId)) {
    throw new AppError(401, "Unauthorized");
  }
  const operatorId = new ObjectId(operatorUserId);

  // Resolve the operator's linked doctor from the "user" collection (D-029):
  // the operator's own user _id is doctorId. Only _id and status are read.
  const operator = await db
    .collection<OperatorDoctorRecord>("user")
    .findOne({ _id: operatorId, role: "OPERATOR" }, { projection: { _id: 1, status: 1 } });

  if (!operator) {
    throw new AppError(403, "No linked doctor profile found for this operator");
  }

  // D-030 / D-032: only PENDING and ACCEPTED operators may view their slots.
  // REJECTED, CANCELLED (and any missing or unknown status) are blocked.
  if (!operator.status || !SLOT_LIST_ALLOWED_STATUSES.includes(operator.status)) {
    throw new AppError(403, "Your operator account is not eligible to access slots.");
  }

  // Only slots whose doctorId equals this operator's _id can be read.
  const slots = await db
    .collection<ConsultationSlotDocument>("consultationSlots")
    .find(
      { doctorId: operator._id },
      { projection: OPERATOR_SLOT_LIST_PROJECTION, sort: { date: 1, startTime: 1 } },
    )
    .toArray();

  // An operator with no slots gets an empty list, not an error.
  const items = slots.map(toOperatorConsultationSlotListItem);
  return { items, total: items.length };
}

// A slot can be changed or removed only while nobody has ever booked it.
// Cancelled appointments still show the slot's date and time, so they count too.
async function findOwnFreeSlot(operatorUserId: string, slotId: string): Promise<ConsultationSlotDocument> {
  if (!ObjectId.isValid(operatorUserId)) {
    throw new AppError(401, "Unauthorized");
  }
  const operatorId = new ObjectId(operatorUserId);

  const operator = await db
    .collection<OperatorDoctorRecord>("user")
    .findOne({ _id: operatorId, role: "OPERATOR" }, { projection: { _id: 1, status: 1 } });
  if (!operator?.status || !SLOT_CREATE_ALLOWED_STATUSES.includes(operator.status)) {
    throw new AppError(403, "Your operator account is not eligible to manage slots.");
  }

  // doctorId is in the filter, so another operator's slot is simply "not found".
  const slot = await db
    .collection<ConsultationSlotDocument>("consultationSlots")
    .findOne({ _id: new ObjectId(slotId), doctorId: operatorId });
  if (!slot) {
    throw new AppError(404, "Consultation slot not found");
  }

  const bookingCount = await db
    .collection("bookings")
    .countDocuments({ slotId: slot._id }, { limit: 1 });
  if (slot.status !== "Available" || bookingCount > 0) {
    throw new AppError(409, "This slot has an appointment, so it cannot be changed or removed");
  }
  return slot;
}

// Changes the date, time or mode of one of the operator's own unbooked slots.
// The fee is not changed here: it was copied from the profile when the slot was made.
export async function updateConsultationSlot(
  operatorUserId: string,
  slotId: string,
  input: CreateConsultationSlotInput,
): Promise<ConsultationSlotResponse> {
  const slot = await findOwnFreeSlot(operatorUserId, slotId);
  const slots = db.collection<ConsultationSlotDocument>("consultationSlots");

  // Same rules as creating a slot (D-020): not in the past, no overlap with another slot.
  const now = getDhakaNow();
  if (input.date < now.date || (input.date === now.date && input.startTime <= now.time)) {
    throw new AppError(409, "Cannot move a consultation slot to the past");
  }
  const overlappingCount = await slots.countDocuments(
    {
      _id: { $ne: slot._id },
      doctorId: slot.doctorId,
      date: input.date,
      startTime: { $lt: input.endTime },
      endTime: { $gt: input.startTime },
    },
    { limit: 1 },
  );
  if (overlappingCount > 0) {
    throw new AppError(409, "Slot overlaps an existing consultation slot");
  }

  // status is in the filter: if a patient booked it a moment ago, nothing changes.
  const updated = await slots.findOneAndUpdate(
    { _id: slot._id, doctorId: slot.doctorId, status: "Available" },
    {
      $set: {
        date: input.date,
        startTime: input.startTime,
        endTime: input.endTime,
        consultationMode: input.consultationMode,
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw new AppError(409, "This slot has an appointment, so it cannot be changed or removed");
  }
  return toConsultationSlotResponse(updated);
}

// Removes one of the operator's own unbooked slots.
export async function deleteConsultationSlot(operatorUserId: string, slotId: string): Promise<void> {
  const slot = await findOwnFreeSlot(operatorUserId, slotId);

  const result = await db
    .collection<ConsultationSlotDocument>("consultationSlots")
    .deleteOne({ _id: slot._id, doctorId: slot.doctorId, status: "Available" });
  if (result.deletedCount === 0) {
    throw new AppError(409, "This slot has an appointment, so it cannot be changed or removed");
  }
}

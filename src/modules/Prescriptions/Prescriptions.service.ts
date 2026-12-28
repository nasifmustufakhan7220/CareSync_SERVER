import { ObjectId } from "mongodb";

import { db } from "../../config/db.ts";
import { AppError } from "../../lib/errors.ts";
import type { SavePrescriptionInput } from "../../lib/validation/prescriptions.schema.ts";

interface PrescriptionDocument {
  _id: ObjectId;
  // One prescription per appointment (unique index).
  bookingId: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  doctorName: string;
  registrationNumber: string;
  medications: SavePrescriptionInput["medications"];
  consultationNotes: string;
  issuedAt: Date;
  updatedAt: Date;
}

export interface PrescriptionResponse {
  appointmentId: string;
  doctorName: string;
  registrationNumber: string;
  medications: SavePrescriptionInput["medications"];
  consultationNotes: string;
  issuedAt: string;
  updatedAt: string;
}

// The doctor can write one once the appointment is paid, and still after it is completed.
const WRITABLE_STATUSES = ["Confirmed", "Completed"];

const prescriptions = () => db.collection<PrescriptionDocument>("prescriptions");

export async function ensurePrescriptionIndexes(): Promise<void> {
  await prescriptions().createIndex({ bookingId: 1 }, { unique: true });
}

function toResponse(document: PrescriptionDocument): PrescriptionResponse {
  return {
    appointmentId: document.bookingId.toString(),
    doctorName: document.doctorName,
    registrationNumber: document.registrationNumber,
    medications: document.medications,
    consultationNotes: document.consultationNotes,
    issuedAt: document.issuedAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  };
}

// Which of these appointments already have a prescription (for the list pages).
export async function getPrescribedAppointmentIds(bookingIds: ObjectId[]): Promise<Set<string>> {
  if (bookingIds.length === 0) return new Set();
  const found = await prescriptions()
    .find({ bookingId: { $in: bookingIds } }, { projection: { bookingId: 1 } })
    .toArray();
  return new Set(found.map((item) => item.bookingId.toString()));
}

// Writes or updates the prescription of one of the operator's own appointments.
// operatorUserId comes from the verified JWT; the patient comes from the booking.
export async function savePrescription(
  operatorUserId: string,
  appointmentId: string,
  input: SavePrescriptionInput,
): Promise<PrescriptionResponse> {
  const doctorId = new ObjectId(operatorUserId);
  const bookingId = new ObjectId(appointmentId);

  // The owner is part of the filter: another operator's appointment is "not found".
  const booking = await db
    .collection("bookings")
    .findOne({ _id: bookingId, doctorId }, { projection: { patientId: 1, status: 1 } });
  if (!booking) throw new AppError(404, "Appointment not found");
  if (!WRITABLE_STATUSES.includes(booking.status)) {
    throw new AppError(409, "A prescription can be written only for a confirmed or completed appointment");
  }

  const doctor = await db
    .collection("user")
    .findOne({ _id: doctorId }, { projection: { name: 1, bmdcLicenseNumber: 1 } });

  const now = new Date();
  const saved = await prescriptions().findOneAndUpdate(
    { bookingId },
    {
      $set: {
        medications: input.medications,
        consultationNotes: input.consultationNotes,
        doctorName: doctor?.name ?? "",
        registrationNumber: doctor?.bmdcLicenseNumber ?? "",
        updatedAt: now,
      },
      $setOnInsert: { bookingId, patientId: booking.patientId, doctorId, issuedAt: now },
    },
    { upsert: true, returnDocument: "after" },
  );
  if (!saved) throw new AppError(500, "Could not save the prescription");
  return toResponse(saved);
}

// Only the issuing operator and the patient of the appointment can read it (D-015).
// The owner is in the filter, so anyone else gets 404.
export async function getPrescription(
  viewer: { role: "OPERATOR" | "PATIENT"; userId: string },
  appointmentId: string,
): Promise<PrescriptionResponse> {
  const owner = new ObjectId(viewer.userId);
  const found = await prescriptions().findOne({
    bookingId: new ObjectId(appointmentId),
    ...(viewer.role === "OPERATOR" ? { doctorId: owner } : { patientId: owner }),
  });
  if (!found) throw new AppError(404, "Prescription not found");
  return toResponse(found);
}

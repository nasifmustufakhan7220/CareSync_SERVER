import { ObjectId } from "mongodb";

import { db } from "../../config/db.ts";
import { AppError } from "../../lib/errors.ts";
import { releaseExpiredBookings } from "../Payments/Payments.service.ts";
import { getPrescribedAppointmentIds } from "../Prescriptions/Prescriptions.service.ts";
import type { Attendance, ConsultationProgress } from "../../lib/validation/operator-queue.schema.ts";

// One row of the operator's patient queue, sent to the dashboard.
export interface OperatorQueueItem {
  appointmentId: string;
  patientName: string;
  doctorName: string;
  appointmentDate: string;
  startTime: string;
  consultationMode: string;
  consultationProgress: ConsultationProgress;
  // Whether the patient came to the consultation. null = not marked yet.
  attendance: Attendance | null;
  // Shown exactly as stored on the booking (for example "Pending", "Unpaid").
  bookingStatus: string;
  paymentStatus: string;
  // True when the operator has already written a prescription or notes.
  hasPrescription: boolean;
}

// Returns the logged-in operator's own booked patients.
// operatorUserId always comes from the verified JWT, never from the client.
export async function getOperatorQueue(operatorUserId: string): Promise<OperatorQueueItem[]> {
  const operatorId = new ObjectId(operatorUserId);
  await releaseExpiredBookings({ doctorId: operatorId });

  // Ownership is part of the query: only bookings for this operator's doctor account.
  const bookings = await db
    .collection("bookings")
    .find({ doctorId: operatorId })
    .toArray();

  if (bookings.length === 0) {
    return [];
  }

  // Load the related patients and slots in two queries (not one query per booking).
  const patientIds = bookings.map((booking) => booking.patientId);
  const slotIds = bookings.map((booking) => booking.slotId);

  const patients = await db
    .collection("user")
    .find({ _id: { $in: patientIds } }, { projection: { name: 1 } })
    .toArray();

  const slots = await db
    .collection("consultationSlots")
    .find(
      { _id: { $in: slotIds } },
      { projection: { doctorName: 1, date: 1, startTime: 1 } },
    )
    .toArray();

  const prescribed = await getPrescribedAppointmentIds(bookings.map((booking) => booking._id));

  const queue: OperatorQueueItem[] = bookings.map((booking) => {
    const patient = patients.find((p) => p._id.equals(booking.patientId));
    const slot = slots.find((s) => s._id.equals(booking.slotId));

    return {
      appointmentId: booking._id.toString(),
      patientName: patient?.name ?? "Unknown patient",
      doctorName: slot?.doctorName ?? "",
      appointmentDate: slot?.date ?? "",
      startTime: slot?.startTime ?? "",
      consultationMode: booking.consultationMode,
      // Bookings saved before this feature have no field yet, so they count as PENDING.
      consultationProgress: booking.consultationProgress ?? "PENDING",
      attendance: booking.attendance ?? null,
      // Read-only: copied from the booking as stored, never calculated here.
      bookingStatus: booking.status ?? "",
      paymentStatus: booking.paymentStatus ?? "",
      hasPrescription: prescribed.has(booking._id.toString()),
    };
  });

  // Earliest appointment first ("2026-12-28" + "09:00" strings sort correctly).
  queue.sort((a, b) =>
    (a.appointmentDate + a.startTime).localeCompare(b.appointmentDate + b.startTime),
  );

  return queue;
}

// Changes consultation progress of one of the operator's own Confirmed appointments.
// COMPLETED also completes the appointment itself (D-009), and that cannot be undone:
// the appointment is then no longer Confirmed, so the filter stops matching.
export async function updateConsultationProgress(
  operatorUserId: string,
  appointmentId: string,
  consultationProgress: ConsultationProgress,
): Promise<{ consultationProgress: ConsultationProgress; bookingStatus: string }> {
  const bookingStatus = consultationProgress === "COMPLETED" ? "Completed" : "Confirmed";

  // Owner and status are in the filter, so another operator's appointment never matches.
  const own = { _id: new ObjectId(appointmentId), doctorId: new ObjectId(operatorUserId) };
  const result = await db.collection("bookings").updateOne(
    { ...own, status: "Confirmed" },
    { $set: { consultationProgress, status: bookingStatus } },
  );

  if (result.matchedCount === 0) {
    // 404 (not 403) so nobody can learn whether another operator's appointment exists.
    const exists = await db.collection("bookings").findOne(own, { projection: { _id: 1 } });
    if (!exists) throw new AppError(404, "Appointment not found");
    throw new AppError(409, "Only confirmed appointments can be updated");
  }

  return { consultationProgress, bookingStatus };
}

// Marks whether the patient attended one of the operator's own paid appointments.
// It only records attendance: status, progress and payment stay as they are.
export async function updateAttendance(
  operatorUserId: string,
  appointmentId: string,
  attendance: Attendance,
): Promise<{ attendance: Attendance }> {
  // Owner and status are in the filter, so another operator's appointment never matches.
  const own = { _id: new ObjectId(appointmentId), doctorId: new ObjectId(operatorUserId) };
  const result = await db.collection("bookings").updateOne(
    { ...own, status: { $in: ["Confirmed", "Completed"] } },
    { $set: { attendance } },
  );

  if (result.matchedCount === 0) {
    const exists = await db.collection("bookings").findOne(own, { projection: { _id: 1 } });
    if (!exists) throw new AppError(404, "Appointment not found");
    throw new AppError(409, "Attendance can be marked for confirmed or completed appointments");
  }

  return { attendance };
}

// What the doctor may read about the patient of one own appointment (D-021).
export interface QueuePatientDetails {
  appointmentId: string;
  patientName: string;
  contactPhone: string;
  symptoms: string;
  medicalHistory: string;
  // Earlier completed appointments of this patient with this same doctor.
  previousVisits: { appointmentId: string; appointmentDate: string; startTime: string }[];
}

// Symptom note and medical history the patient wrote when booking. Only for the
// operator's own paid appointments: another operator's appointment is "not found".
export async function getQueuePatientDetails(
  operatorUserId: string,
  appointmentId: string,
): Promise<QueuePatientDetails> {
  const doctorId = new ObjectId(operatorUserId);
  const booking = await db
    .collection("bookings")
    .findOne({ _id: new ObjectId(appointmentId), doctorId });

  if (!booking) throw new AppError(404, "Appointment not found");
  if (booking.status !== "Confirmed" && booking.status !== "Completed") {
    throw new AppError(409, "Patient details are available for confirmed or completed appointments");
  }

  const patient = await db
    .collection("user")
    .findOne({ _id: booking.patientId }, { projection: { name: 1 } });

  const earlier = await db
    .collection("bookings")
    .find(
      { doctorId, patientId: booking.patientId, status: "Completed", _id: { $ne: booking._id } },
      { projection: { slotId: 1 } },
    )
    .toArray();
  const slots = await db
    .collection("consultationSlots")
    .find({ _id: { $in: earlier.map((visit) => visit.slotId) } }, { projection: { date: 1, startTime: 1 } })
    .toArray();

  const previousVisits = earlier.map((visit) => {
    const slot = slots.find((s) => s._id.equals(visit.slotId));
    return {
      appointmentId: visit._id.toString(),
      appointmentDate: slot?.date ?? "",
      startTime: slot?.startTime ?? "",
    };
  });
  // Newest first.
  previousVisits.sort((a, b) =>
    (b.appointmentDate + b.startTime).localeCompare(a.appointmentDate + a.startTime),
  );

  return {
    appointmentId: booking._id.toString(),
    patientName: patient?.name ?? "Unknown patient",
    contactPhone: booking.contactPhone ?? "",
    symptoms: booking.symptoms ?? "",
    medicalHistory: booking.medicalHistory ?? "",
    previousVisits,
  };
}

import { ObjectId } from "mongodb";

import { db } from "../../config/db.ts";
import { AppError } from "../../lib/errors.ts";
import {
  canPayBooking,
  checkOpenPayments,
  closeOpenPayments,
  releaseExpiredBookings,
} from "../Payments/Payments.service.ts";
import { getStarsByAppointment } from "../Reviews/Reviews.service.ts";
import { getPrescribedAppointmentIds } from "../Prescriptions/Prescriptions.service.ts";

// Stored booking values (D-009, D-010). Written by Booking.service.ts.
const CANCELLABLE_STATUS = "Pending";
const CANCELLED_STATUS = "Cancelled";
const PAID_PAYMENT_STATUS = "Paid";

// One appointment as shown on the patient's My Appointments page.
export interface PatientAppointmentItem {
  appointmentId: string;
  doctorName: string;
  appointmentDate: string;
  startTime: string;
  endTime: string;
  consultationMode: string;
  // Exactly as stored in the booking's `status` field (for example "Pending").
  appointmentStatus: string;
  // Decided here on the server, so the page never has to repeat the rule.
  canCancel: boolean;
  // True while the patient can still pay online. paymentDueAt is the deadline.
  canPay: boolean;
  paymentDueAt: string | null;
  // True for a Completed appointment without a rating. ratedStars is the given rating.
  canReview: boolean;
  ratedStars: number | null;
  // True when the doctor has written a prescription or notes for this appointment.
  hasPrescription: boolean;
}

// The cancel rule in one place: Pending and not paid.
function isCancellable(status: unknown, paymentStatus: unknown): boolean {
  return status === CANCELLABLE_STATUS && paymentStatus !== PAID_PAYMENT_STATUS;
}

// Which bookings a list should include, by stored status.
// "active" = everything except Cancelled (My Appointments page).
// "cancelled" = only Cancelled (Cancel Appointment page).
type AppointmentListKind = "active" | "cancelled";

// Shared by both lists. The status filter is a fixed server value, never user input.
async function findPatientAppointments(
  patientUserId: string,
  kind: AppointmentListKind,
): Promise<PatientAppointmentItem[]> {
  const patientId = new ObjectId(patientUserId);
  await releaseExpiredBookings({ patientId });
  const statusFilter =
    kind === "cancelled" ? CANCELLED_STATUS : { $ne: CANCELLED_STATUS };

  // Ownership and status are both part of the query: only this patient's bookings.
  const bookings = await db
    .collection("bookings")
    .find({ patientId, status: statusFilter })
    .toArray();

  if (bookings.length === 0) {
    return [];
  }

  // Doctor name, date and times live on the slot. One query for all slots.
  const slotIds = bookings.map((booking) => booking.slotId);
  const slots = await db
    .collection("consultationSlots")
    .find(
      { _id: { $in: slotIds } },
      { projection: { doctorName: 1, date: 1, startTime: 1, endTime: 1 } },
    )
    .toArray();

  // Only Completed appointments can have a rating.
  const completedIds = bookings.filter((item) => item.status === "Completed").map((item) => item._id);
  const givenStars =
    completedIds.length > 0 ? await getStarsByAppointment(completedIds) : new Map<string, number>();

  const prescribed = await getPrescribedAppointmentIds(bookings.map((booking) => booking._id));

  const appointments: PatientAppointmentItem[] = bookings.map((booking) => {
    const slot = slots.find((s) => s._id.equals(booking.slotId));
    const ratedStars = givenStars.get(booking._id.toString()) ?? null;

    return {
      appointmentId: booking._id.toString(),
      doctorName: slot?.doctorName ?? "",
      appointmentDate: slot?.date ?? "",
      startTime: slot?.startTime ?? "",
      endTime: slot?.endTime ?? "",
      consultationMode: booking.consultationMode,
      appointmentStatus: booking.status ?? "",
      canCancel: isCancellable(booking.status, booking.paymentStatus),
      canPay: canPayBooking(
        {
          status: booking.status,
          paymentStatus: booking.paymentStatus,
          paymentDueAt: booking.paymentDueAt,
          feeBdt: booking.feeBdt,
        },
        slot ? { date: slot.date, startTime: slot.startTime } : null,
      ),
      paymentDueAt: booking.paymentDueAt?.toISOString() ?? null,
      canReview: booking.status === "Completed" && ratedStars === null,
      ratedStars,
      hasPrescription: prescribed.has(booking._id.toString()),
    };
  });

  // Earliest appointment first ("2026-12-28" + "09:00" strings sort correctly).
  appointments.sort((a, b) =>
    (a.appointmentDate + a.startTime).localeCompare(b.appointmentDate + b.startTime),
  );

  return appointments;
}

// Returns the logged-in patient's own active (not Cancelled) appointments.
// patientUserId always comes from the verified JWT, never from the client.
export async function getPatientAppointments(
  patientUserId: string,
): Promise<PatientAppointmentItem[]> {
  return findPatientAppointments(patientUserId, "active");
}

// Returns only the logged-in patient's own Cancelled appointments.
export async function getPatientCancelledAppointments(
  patientUserId: string,
): Promise<PatientAppointmentItem[]> {
  return findPatientAppointments(patientUserId, "cancelled");
}

// Cancels one of the patient's own appointments, then frees its slot.
export async function cancelPatientAppointment(
  patientUserId: string,
  appointmentId: string,
): Promise<{ appointmentId: string; appointmentStatus: string }> {
  const patientId = new ObjectId(patientUserId);
  const bookingId = new ObjectId(appointmentId);

  // 404 (not 403) so nobody learns whether another patient's booking exists.
  const ownBooking = await db
    .collection("bookings")
    .findOne({ _id: bookingId, patientId }, { projection: { _id: 1 } });
  if (!ownBooking) throw new AppError(404, "Appointment not found");

  // If the patient already paid but the result has not arrived, save it now. The
  // appointment is then Confirmed and the filter below no longer matches.
  await checkOpenPayments(bookingId);

  // Owner + Pending + not Paid are all inside the filter, so the check and the
  // update happen in one step. Nobody else's booking can ever match.
  const cancelled = await db.collection("bookings").findOneAndUpdate(
    {
      _id: bookingId,
      patientId,
      status: CANCELLABLE_STATUS,
      paymentStatus: { $ne: PAID_PAYMENT_STATUS },
    },
    { $set: { status: CANCELLED_STATUS } },
  );

  if (!cancelled) {
    throw new AppError(409, "This appointment can no longer be cancelled");
  }

  // Free the slot so it can be booked again. The unique booking index already
  // ignores Cancelled bookings (Booking.service.ts).
  await db.collection("consultationSlots").updateOne(
    { _id: cancelled.slotId, status: "Booked" },
    { $set: { status: "Available", updatedAt: new Date() } },
  );

  await closeOpenPayments(bookingId);

  return { appointmentId, appointmentStatus: CANCELLED_STATUS };
}

import { randomBytes } from "node:crypto";

import { ObjectId, type ClientSession, type Filter } from "mongodb";

import { client, db } from "../../config/db.ts";
import { env } from "../../config/env.ts";
import { AppError } from "../../lib/errors.ts";
import {
  findPayment,
  isPaymentConfigured,
  MIN_PAYMENT_BDT,
  startCheckout,
  verifyPayment,
  type VerifiedPayment,
} from "../../lib/sslcommerz.ts";
import { getDhakaNow } from "../ConsultationSlots/ConsultationSlot.service.ts";

const PAYMENT_WINDOW_MS = 15 * 60 * 1000;

// OPEN: the patient was sent to SSLCommerz and there is no result yet.
type PaymentOutcome = "OPEN" | "SUCCESS" | "FAILED" | "CANCELLED" | "EXPIRED";

interface PaymentDocument {
  _id: ObjectId;
  transactionId: string;
  bookingId: ObjectId;
  patientId: ObjectId;
  amountBdt: number;
  currency: "BDT";
  status: "Paid" | "Unpaid";
  outcome: PaymentOutcome;
  // Money arrived but the appointment could not be kept, so it must be returned.
  needsRefund: boolean;
  validationId?: string;
  bankTransactionId?: string | null;
  method?: string | null;
  createdAt: Date;
  updatedAt: Date;
  paidAt?: Date;
}

interface BookingDocument {
  _id: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  slotId: ObjectId;
  feeBdt: number;
  contactPhone: string;
  status: string;
  paymentStatus: string;
  // Missing on bookings made before online payment: those never expire.
  paymentDueAt?: Date | null;
  paidTransactionId?: string;
}

const payments = () => db.collection<PaymentDocument>("payments");
const bookings = () => db.collection<BookingDocument>("bookings");
const slots = () => db.collection("consultationSlots");

export async function ensurePaymentIndexes(): Promise<void> {
  await payments().createIndex({ transactionId: 1 }, { unique: true });
  await payments().createIndex({ patientId: 1, createdAt: -1 });
  await payments().createIndex({ bookingId: 1 });
}

function isPayableOnline(feeBdt: number): boolean {
  return isPaymentConfigured() && feeBdt >= MIN_PAYMENT_BDT;
}

// Payment deadline for a new booking. When nobody can pay it online (no configured
// gateway, or a fee below the minimum), the booking must not expire either.
export function getPaymentDueAt(feeBdt: number): Date | null {
  return isPayableOnline(feeBdt) ? new Date(Date.now() + PAYMENT_WINDOW_MS) : null;
}

export function canPayBooking(
  booking: Pick<BookingDocument, "status" | "paymentStatus" | "paymentDueAt" | "feeBdt">,
  slot: { date: string; startTime: string } | null | undefined,
): boolean {
  if (!isPayableOnline(booking.feeBdt) || !slot) return false;
  const now = getDhakaNow();
  const isUpcoming = slot.date > now.date || (slot.date === now.date && slot.startTime > now.time);
  const isInTime = !booking.paymentDueAt || booking.paymentDueAt.getTime() > Date.now();
  return booking.status === "Pending" && booking.paymentStatus === "Unpaid" && isUpcoming && isInTime;
}

// All changes inside run together or not at all. MongoDB repeats the callback if two
// requests (for example the redirect and the IPN) touch the same payment at once.
async function inTransaction(work: (session: ClientSession) => Promise<void>): Promise<void> {
  const session = client.startSession();
  try {
    await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

async function freeSlot(slotId: ObjectId, session: ClientSession): Promise<void> {
  await slots().updateOne(
    { _id: slotId, status: "Booked" },
    { $set: { status: "Available", updatedAt: new Date() } },
    { session },
  );
}

// Saves a verified payment and confirms its appointment. Safe to call many times.
async function settlePayment(verified: VerifiedPayment): Promise<void> {
  await inTransaction(async (session) => {
    const payment = await payments().findOne({ transactionId: verified.transactionId }, { session });
    if (!payment) throw new AppError(404, "Payment not found");
    if (payment.status === "Paid") return;
    if (verified.amountBdt !== payment.amountBdt) {
      throw new AppError(409, "The paid amount does not match the consultation fee");
    }

    const booking = await bookings().findOne({ _id: payment.bookingId }, { session });
    let canConfirm = booking?.status === "Pending" && booking.paymentStatus === "Unpaid";

    // Paid just after the 15 minutes ended, or after another try failed: keep the
    // appointment if the slot is still free. A patient's own cancellation stays.
    const endedByPayment = payment.outcome === "EXPIRED" || payment.outcome === "FAILED";
    if (booking?.status === "Cancelled" && endedByPayment) {
      const slot = await slots().findOneAndUpdate(
        { _id: booking.slotId, status: "Available" },
        { $set: { status: "Booked", updatedAt: new Date() } },
        { session },
      );
      canConfirm = slot !== null;
    }

    const now = new Date();
    if (canConfirm) {
      await bookings().updateOne(
        { _id: payment.bookingId },
        {
          $set: {
            status: "Confirmed",
            paymentStatus: "Paid",
            paidTransactionId: payment.transactionId,
          },
        },
        { session },
      );
    }
    await payments().updateOne(
      { _id: payment._id },
      {
        $set: {
          status: "Paid",
          outcome: "SUCCESS",
          needsRefund: !canConfirm,
          validationId: verified.validationId,
          bankTransactionId: verified.bankTransactionId,
          method: verified.method,
          paidAt: now,
          updatedAt: now,
        },
      },
      { session },
    );
  });
}

// Ends an unpaid booking (D-010): Cancelled, still Unpaid, and the slot is free again.
async function endUnpaidBooking(
  bookingId: ObjectId,
  outcome: "FAILED" | "CANCELLED" | "EXPIRED",
): Promise<void> {
  await inTransaction(async (session) => {
    const booking = await bookings().findOneAndUpdate(
      { _id: bookingId, status: "Pending", paymentStatus: "Unpaid" },
      { $set: { status: "Cancelled" } },
      { session },
    );
    await payments().updateMany(
      { bookingId, outcome: "OPEN" },
      { $set: { outcome, updatedAt: new Date() } },
      { session },
    );
    if (booking) await freeSlot(booking.slotId, session);
  });
}

// Asks SSLCommerz about payments without a result and saves any that succeeded.
// Call this before cancelling, so a paid appointment is never thrown away.
export async function checkOpenPayments(bookingId: ObjectId): Promise<void> {
  const open = await payments().find({ bookingId, outcome: "OPEN" }).toArray();
  for (const payment of open) {
    const verified = await findPayment(payment.transactionId);
    if (verified?.transactionId === payment.transactionId) await settlePayment(verified);
  }
}

// After a patient cancels, no payment for that booking is waiting any more.
export async function closeOpenPayments(bookingId: ObjectId): Promise<void> {
  await payments().updateMany(
    { bookingId, outcome: "OPEN" },
    { $set: { outcome: "CANCELLED", updatedAt: new Date() } },
  );
}

// Cancels bookings that were not paid within 15 minutes. There is no background job:
// it runs when someone opens the related slots, appointments or queue.
export async function releaseExpiredBookings(
  scope: Pick<Filter<BookingDocument>, "doctorId" | "slotId" | "patientId">,
): Promise<void> {
  const expired = await bookings()
    .find(
      { ...scope, status: "Pending", paymentStatus: "Unpaid", paymentDueAt: { $lte: new Date() } },
      { projection: { _id: 1 } },
    )
    .toArray();

  for (const booking of expired) {
    try {
      await checkOpenPayments(booking._id);
      await endUnpaidBooking(booking._id, "EXPIRED");
    } catch (error) {
      // SSLCommerz is unreachable: keep the booking and decide on the next visit.
      console.error("Could not release an expired booking:", error instanceof Error ? error.message : "");
    }
  }
}

// Starts paying for the patient's own booking. The amount comes from the booking only.
export async function createCheckout(
  patientUserId: string,
  appointmentId: string,
): Promise<{ checkoutUrl: string }> {
  if (!isPaymentConfigured()) throw new AppError(503, "Online payment is not available yet");

  const patientId = new ObjectId(patientUserId);
  const bookingId = new ObjectId(appointmentId);
  const ownBooking = await bookings().findOne({ _id: bookingId, patientId });
  if (!ownBooking) throw new AppError(404, "Appointment not found");

  // A payment from an earlier try may have succeeded, so nobody pays twice.
  await checkOpenPayments(bookingId);
  const booking = (await bookings().findOne({ _id: bookingId, patientId })) ?? ownBooking;

  const slot = await slots().findOne<{ date: string; startTime: string }>({ _id: booking.slotId });
  if (!canPayBooking(booking, slot)) {
    throw new AppError(409, "This appointment can no longer be paid");
  }

  const patient = await db
    .collection("user")
    .findOne({ _id: patientId }, { projection: { name: 1, email: 1 } });

  const now = new Date();
  const transactionId = `CS${randomBytes(14).toString("hex")}`;
  // Saved before calling SSLCommerz, so a payment can never arrive without a record.
  await payments().insertOne({
    _id: new ObjectId(),
    transactionId,
    bookingId,
    patientId,
    amountBdt: booking.feeBdt,
    currency: "BDT",
    status: "Unpaid",
    outcome: "OPEN",
    needsRefund: false,
    createdAt: now,
    updatedAt: now,
  });

  try {
    const checkoutUrl = await startCheckout({
      transactionId,
      amountBdt: booking.feeBdt,
      // The client site forwards /api/v1 to this server.
      callbackBaseUrl: `${new URL(env.CLIENT_URL).origin}/api/v1/payments/sslcommerz`,
      customer: {
        name: patient?.name ?? "CareSync patient",
        email: patient?.email ?? "",
        phone: booking.contactPhone,
      },
    });
    return { checkoutUrl };
  } catch (error) {
    // The patient never reached the payment page. The booking stays, so they can retry.
    await payments().updateOne(
      { transactionId },
      { $set: { outcome: "FAILED", updatedAt: new Date() } },
    );
    throw error;
  }
}

// Success redirect and IPN: both only tell us which payment to verify.
export async function handlePaymentNotice(transactionId: string, validationId?: string): Promise<void> {
  const verified = validationId ? await verifyPayment(validationId) : await findPayment(transactionId);
  if (verified?.transactionId === transactionId) await settlePayment(verified);
}

// Fail and cancel redirects. Anyone could open these URLs, so SSLCommerz is asked first.
export async function handlePaymentStopped(
  transactionId: string,
  outcome: "FAILED" | "CANCELLED",
): Promise<void> {
  const payment = await payments().findOne({ transactionId });
  if (!payment || payment.outcome !== "OPEN") return;
  await checkOpenPayments(payment.bookingId);
  await endUnpaidBooking(payment.bookingId, outcome);
}

export interface PatientPayment {
  transactionId: string;
  amountBdt: number;
  status: "Paid" | "Unpaid";
  outcome: PaymentOutcome;
  needsRefund: boolean;
  method: string | null;
  createdAt: string;
  paidAt: string | null;
  appointment: { doctorName: string; date: string; startTime: string; endTime: string; status: string };
}

async function toPatientPayments(documents: PaymentDocument[]): Promise<PatientPayment[]> {
  const bookingList = await bookings()
    .find({ _id: { $in: documents.map((item) => item.bookingId) } }, { projection: { slotId: 1, status: 1 } })
    .toArray();
  const slotList = await slots()
    .find(
      { _id: { $in: bookingList.map((item) => item.slotId) } },
      { projection: { doctorName: 1, date: 1, startTime: 1, endTime: 1 } },
    )
    .toArray();

  return documents.map((payment) => {
    const booking = bookingList.find((item) => item._id.equals(payment.bookingId));
    const slot = slotList.find((item) => booking && item._id.equals(booking.slotId));
    return {
      transactionId: payment.transactionId,
      amountBdt: payment.amountBdt,
      status: payment.status,
      outcome: payment.outcome,
      needsRefund: payment.needsRefund,
      method: payment.method ?? null,
      createdAt: payment.createdAt.toISOString(),
      paidAt: payment.paidAt?.toISOString() ?? null,
      appointment: {
        doctorName: slot?.doctorName ?? "",
        date: slot?.date ?? "",
        startTime: slot?.startTime ?? "",
        endTime: slot?.endTime ?? "",
        status: booking?.status ?? "",
      },
    };
  });
}

export async function getPatientPayments(patientUserId: string): Promise<PatientPayment[]> {
  const patientId = new ObjectId(patientUserId);
  await releaseExpiredBookings({ patientId });
  return toPatientPayments(await payments().find({ patientId }).sort({ createdAt: -1 }).toArray());
}

export async function getPatientPayment(
  patientUserId: string,
  transactionId: string,
): Promise<PatientPayment> {
  const filter = { transactionId, patientId: new ObjectId(patientUserId) };
  let payment = await payments().findOne(filter);
  if (!payment) throw new AppError(404, "Payment not found");

  // The redirect or IPN may have failed, so ask SSLCommerz again.
  if (payment.outcome === "OPEN") {
    try {
      await checkOpenPayments(payment.bookingId);
      payment = (await payments().findOne(filter)) ?? payment;
    } catch (error) {
      // Show the last known status when SSLCommerz is unreachable.
      console.error("Could not refresh a payment:", error instanceof Error ? error.message : "");
    }
  }
  return (await toPatientPayments([payment]))[0];
}

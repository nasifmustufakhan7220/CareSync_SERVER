import { ObjectId } from "mongodb";

import { db } from "../../config/db.ts";
import { releaseExpiredBookings } from "../Payments/Payments.service.ts";

const MONTHS_SHOWN = 12;

interface Totals {
  totalAppointments: number;
  // D-010: fees of Completed + Paid appointments only.
  totalRevenueBdt: number;
  // Paid, but the consultation is not completed yet, so it is not revenue.
  awaitingCompletionBdt: number;
}

interface Feedback {
  // Average stars out of 5, or null while the doctor has no reviews.
  averageRating: number | null;
  reviewCount: number;
}

interface MonthlyVolume {
  month: string; // "2026-12" in Asia/Dhaka
  appointments: number;
}

// One payment try for one of this operator's appointments.
interface OperatorPayment {
  transactionId: string;
  patientName: string;
  amountBdt: number;
  status: "Paid" | "Unpaid";
  outcome: "OPEN" | "SUCCESS" | "FAILED" | "CANCELLED" | "EXPIRED";
  needsRefund: boolean;
  appointmentStatus: string;
  appointmentDate: string;
  startTime: string;
  // When it was paid, or when the try started.
  date: Date;
}

export interface OperatorAnalytics extends Totals, Feedback {
  monthlyAppointments: MonthlyVolume[];
  // Number of different patients who paid. One patient can pay for several appointments.
  paidPatients: number;
  payments: OperatorPayment[];
}

// Everything here belongs to one operator. operatorUserId comes from the verified JWT,
// and every aggregation pipeline starts with a $match on it.
export async function getOperatorAnalytics(operatorUserId: string): Promise<OperatorAnalytics> {
  const doctorId = new ObjectId(operatorUserId);
  await releaseExpiredBookings({ doctorId });

  const bookings = db.collection("bookings");
  const isPaid = { $eq: ["$paymentStatus", "Paid"] };
  const paidFeeWhen = (status: string) => ({
    $sum: { $cond: [{ $and: [isPaid, { $eq: ["$status", status] }] }, "$feeBdt", 0] },
  });

  const [totals, monthlyAppointments, payments, feedback] = await Promise.all([
    bookings
      .aggregate<Totals>([
        { $match: { doctorId } },
        {
          $group: {
            _id: null,
            totalAppointments: { $sum: 1 },
            totalRevenueBdt: paidFeeWhen("Completed"),
            awaitingCompletionBdt: paidFeeWhen("Confirmed"),
          },
        },
        { $project: { _id: 0 } },
      ])
      .toArray(),

    // D-010: appointments created in each month, whatever their status is now.
    bookings
      .aggregate<MonthlyVolume>([
        { $match: { doctorId } },
        {
          $group: {
            _id: { $dateToString: { date: "$createdAt", format: "%Y-%m", timezone: "Asia/Dhaka" } },
            appointments: { $sum: 1 },
          },
        },
        { $sort: { _id: -1 } },
        { $limit: MONTHS_SHOWN },
        { $project: { _id: 0, month: "$_id", appointments: 1 } },
      ])
      .toArray(),

    // Payments are reached only through this operator's own bookings.
    bookings
      .aggregate<OperatorPayment & { patientId: ObjectId }>([
        { $match: { doctorId } },
        { $lookup: { from: "payments", localField: "_id", foreignField: "bookingId", as: "payment" } },
        { $unwind: "$payment" },
        { $lookup: { from: "user", localField: "patientId", foreignField: "_id", as: "patient" } },
        { $lookup: { from: "consultationSlots", localField: "slotId", foreignField: "_id", as: "slot" } },
        {
          // Only what the page shows: no email, phone, symptoms or bank details.
          $project: {
            _id: 0,
            patientId: 1,
            transactionId: "$payment.transactionId",
            patientName: { $ifNull: [{ $first: "$patient.name" }, "Unknown patient"] },
            amountBdt: "$payment.amountBdt",
            status: "$payment.status",
            outcome: "$payment.outcome",
            needsRefund: "$payment.needsRefund",
            appointmentStatus: "$status",
            appointmentDate: { $ifNull: [{ $first: "$slot.date" }, ""] },
            startTime: { $ifNull: [{ $first: "$slot.startTime" }, ""] },
            date: { $ifNull: ["$payment.paidAt", "$payment.createdAt"] },
          },
        },
        { $sort: { date: -1 } },
      ])
      .toArray(),

    // D-012: average of this doctor's stars. New doctors have a default rating without
    // any review, which is not feedback, so it becomes null.
    db
      .collection("user")
      .aggregate<Feedback>([
        { $match: { _id: doctorId } },
        {
          $project: {
            _id: 0,
            reviewCount: { $ifNull: ["$reviewCount", 0] },
            averageRating: { $cond: [{ $gt: ["$reviewCount", 0] }, "$rating", null] },
          },
        },
      ])
      .toArray(),
  ]);

  const paidPatientIds = new Set(
    payments.filter((item) => item.status === "Paid").map((item) => item.patientId.toString()),
  );

  return {
    ...(totals[0] ?? { totalAppointments: 0, totalRevenueBdt: 0, awaitingCompletionBdt: 0 }),
    ...(feedback[0] ?? { averageRating: null, reviewCount: 0 }),
    monthlyAppointments,
    paidPatients: paidPatientIds.size,
    payments: payments.map(({ patientId: _patientId, ...payment }) => payment),
  };
}

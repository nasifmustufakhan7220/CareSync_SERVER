import { db } from "../../config/db.ts";
import type { AdminPaymentsQuery } from "../../lib/validation/admin-payments.schema.ts";
import { releaseExpiredBookings } from "../Payments/Payments.service.ts";

// One payment try that went through SSLCommerz.
interface AdminPayment {
  transactionId: string;
  // Booking reference of the appointment that was paid for.
  bookingId: string;
  patientName: string;
  doctorName: string;
  amountBdt: number;
  status: "Paid" | "Unpaid";
  outcome: "OPEN" | "SUCCESS" | "FAILED" | "CANCELLED" | "EXPIRED";
  needsRefund: boolean;
  method: string | null;
  bankTransactionId: string | null;
  appointmentStatus: string | null;
  createdAt: Date;
  paidAt: Date | null;
}

// Totals over every payment record, whatever filter the list uses.
interface PaymentSummary {
  totalRecords: number;
  paidRecords: number;
  unpaidRecords: number;
  paidAmountBdt: number;
  refundsNeeded: number;
}

export interface AdminPaymentList {
  payments: AdminPayment[];
  summary: PaymentSummary;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

const EMPTY_SUMMARY: PaymentSummary = {
  totalRecords: 0,
  paidRecords: 0,
  unpaidRecords: 0,
  paidAmountBdt: 0,
  refundsNeeded: 0,
};

// Every payment record for the admin's audit page, newest first.
// The query was already checked by adminPaymentsQuerySchema.
export async function getAdminPayments(query: AdminPaymentsQuery): Promise<AdminPaymentList> {
  // Close payments whose 15 minutes are over, so the list shows their final result.
  await releaseExpiredBookings({});

  const payments = db.collection("payments");
  const filter = query.status ? { status: query.status } : {};
  const isPaid = { $eq: ["$status", "Paid"] };
  const countWhen = (condition: object) => ({ $sum: { $cond: [condition, 1, 0] } });
  const nameOf = (field: string, fallback: string) => ({ $ifNull: [{ $first: field }, fallback] });

  const [items, total, summary] = await Promise.all([
    payments
      .aggregate<AdminPayment>([
        { $match: filter },
        { $sort: { createdAt: -1, _id: -1 } },
        { $skip: (query.page - 1) * query.limit },
        { $limit: query.limit },
        { $lookup: { from: "bookings", localField: "bookingId", foreignField: "_id", as: "booking" } },
        { $lookup: { from: "user", localField: "patientId", foreignField: "_id", as: "patient" } },
        { $lookup: { from: "user", localField: "booking.doctorId", foreignField: "_id", as: "doctor" } },
        {
          // Payment facts and two names only: no symptoms, phone numbers or emails.
          $project: {
            _id: 0,
            transactionId: 1,
            bookingId: { $toString: "$bookingId" },
            patientName: nameOf("$patient.name", "Deleted patient"),
            doctorName: nameOf("$doctor.name", "Deleted doctor"),
            amountBdt: 1,
            status: 1,
            outcome: 1,
            needsRefund: 1,
            method: { $ifNull: ["$method", null] },
            bankTransactionId: { $ifNull: ["$bankTransactionId", null] },
            appointmentStatus: { $ifNull: [{ $first: "$booking.status" }, null] },
            createdAt: 1,
            paidAt: { $ifNull: ["$paidAt", null] },
          },
        },
      ])
      .toArray(),

    payments.countDocuments(filter),

    payments
      .aggregate<PaymentSummary>([
        {
          $group: {
            _id: null,
            totalRecords: { $sum: 1 },
            paidRecords: countWhen(isPaid),
            unpaidRecords: countWhen({ $ne: ["$status", "Paid"] }),
            paidAmountBdt: { $sum: { $cond: [isPaid, "$amountBdt", 0] } },
            refundsNeeded: countWhen({ $eq: ["$needsRefund", true] }),
          },
        },
        { $project: { _id: 0 } },
      ])
      .toArray(),
  ]);

  return {
    payments: items,
    summary: summary[0] ?? EMPTY_SUMMARY,
    total,
    page: query.page,
    limit: query.limit,
    totalPages: Math.max(1, Math.ceil(total / query.limit)),
  };
}

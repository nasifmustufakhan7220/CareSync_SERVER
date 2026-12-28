import { MongoServerError, ObjectId } from "mongodb";

import { client, db } from "../../config/db.ts";
import { AppError } from "../../lib/errors.ts";
import type { CreateReviewInput } from "../../lib/validation/reviews.schema.ts";
import { PUBLIC_DOCTOR_ELIGIBILITY } from "../AllDoctors/AllDoctor.service.ts";

const DUPLICATE_KEY_ERROR_CODE = 11000;
const PUBLIC_REVIEW_LIMIT = 20;

interface ReviewDocument {
  _id: ObjectId;
  bookingId: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  stars: number;
  comment: string | null;
  createdAt: Date;
}

const reviews = () => db.collection<ReviewDocument>("reviews");

export async function ensureReviewIndexes(): Promise<void> {
  // The database itself guarantees one review per appointment.
  await reviews().createIndex({ bookingId: 1 }, { unique: true });
  await reviews().createIndex({ doctorId: 1, createdAt: -1 });
}

// Saves the patient's review and updates the doctor's average. Both happen or neither.
export async function createReview(
  patientUserId: string,
  appointmentId: string,
  input: CreateReviewInput,
): Promise<{ appointmentId: string; stars: number }> {
  const patientId = new ObjectId(patientUserId);
  const bookingId = new ObjectId(appointmentId);

  // 404 (not 403) so nobody learns whether another patient's booking exists.
  const booking = await db
    .collection("bookings")
    .findOne({ _id: bookingId, patientId }, { projection: { doctorId: 1, status: 1 } });
  if (!booking) throw new AppError(404, "Appointment not found");
  if (booking.status !== "Completed") {
    throw new AppError(409, "Only completed appointments can be rated");
  }

  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      await reviews().insertOne(
        {
          _id: new ObjectId(),
          bookingId,
          patientId,
          doctorId: booking.doctorId,
          stars: input.stars,
          comment: input.comment || null,
          createdAt: new Date(),
        },
        { session },
      );

      // New average = (old average × old count + new stars) / (old count + 1).
      // With no reviews the old count is 0, so the default rating has no effect.
      const count = { $ifNull: ["$reviewCount", 0] };
      const oldTotal = { $multiply: [{ $ifNull: ["$rating", 0] }, count] };
      await db.collection("user").updateOne(
        { _id: booking.doctorId },
        [
          {
            $set: {
              rating: { $divide: [{ $add: [oldTotal, input.stars] }, { $add: [count, 1] }] },
              reviewCount: { $add: [count, 1] },
            },
          },
        ],
        { session },
      );
    });
  } catch (error) {
    if (error instanceof MongoServerError && error.code === DUPLICATE_KEY_ERROR_CODE) {
      throw new AppError(409, "You have already rated this appointment");
    }
    throw error;
  } finally {
    await session.endSession();
  }

  return { appointmentId, stars: input.stars };
}

// Stars the patient already gave, by appointment ID.
export async function getStarsByAppointment(bookingIds: ObjectId[]): Promise<Map<string, number>> {
  const documents = await reviews()
    .find({ bookingId: { $in: bookingIds } }, { projection: { bookingId: 1, stars: 1 } })
    .toArray();
  return new Map(documents.map((review) => [review.bookingId.toString(), review.stars]));
}

export interface PublicReview {
  id: string;
  patientName: string;
  stars: number;
  comment: string;
  createdAt: Date;
}

// Latest written reviews of a public doctor, or null when the doctor is not public.
export async function getPublicReviews(doctorId: string): Promise<PublicReview[] | null> {
  const doctor = await db
    .collection("user")
    .findOne(
      { ...PUBLIC_DOCTOR_ELIGIBILITY, _id: new ObjectId(doctorId) },
      { projection: { _id: 1 } },
    );
  if (!doctor) return null;

  return reviews()
    .aggregate<PublicReview>([
      { $match: { doctorId: doctor._id, comment: { $ne: null } } },
      { $sort: { createdAt: -1 } },
      { $limit: PUBLIC_REVIEW_LIMIT },
      { $lookup: { from: "user", localField: "patientId", foreignField: "_id", as: "patient" } },
      {
        // The name is the only patient detail that becomes public.
        $project: {
          _id: 0,
          id: { $toString: "$_id" },
          patientName: { $ifNull: [{ $first: "$patient.name" }, "CareSync patient"] },
          stars: 1,
          comment: 1,
          createdAt: 1,
        },
      },
    ])
    .toArray();
}

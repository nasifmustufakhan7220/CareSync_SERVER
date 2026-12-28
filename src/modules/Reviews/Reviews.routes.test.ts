import { MongoServerError, ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake MongoDB so tests never touch a real database.
const mocks = vi.hoisted(() => ({
  bookingFindOne: vi.fn(),
  userFindOne: vi.fn(),
  userUpdateOne: vi.fn(),
  reviewInsert: vi.fn(),
  reviewAggregate: vi.fn(),
}));

vi.mock("../../config/db.ts", () => ({
  db: {
    collection: (name: string) =>
      ({
        bookings: { findOne: mocks.bookingFindOne },
        user: { findOne: mocks.userFindOne, updateOne: mocks.userUpdateOne },
        reviews: { insertOne: mocks.reviewInsert, aggregate: mocks.reviewAggregate },
      })[name],
  },
  client: {
    startSession: () => ({
      withTransaction: (work: () => Promise<void>) => work(),
      endSession: async () => {},
    }),
  },
}));

const patientId = new ObjectId();
const doctorId = new ObjectId();
const bookingId = new ObjectId();
const REVIEW_URL = `/api/v1/patient/appointments/${bookingId}/review`;

const send = async (body: object, role = "PATIENT", url = REVIEW_URL) =>
  request(app)
    .post(url)
    .set("Authorization", `Bearer ${await signAuthToken({ userId: patientId.toHexString(), role })}`)
    .send(body);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.bookingFindOne.mockResolvedValue({ _id: bookingId, doctorId, status: "Completed" });
});

describe("POST /patient/appointments/:appointmentId/review", () => {
  it("saves the review for the booking's own doctor and updates that doctor", async () => {
    const response = await send({ stars: 4, comment: "  Kind doctor " });
    expect(response.status).toBe(201);
    expect(response.body).toEqual({ appointmentId: bookingId.toHexString(), stars: 4 });

    // Ownership comes from the JWT, applied inside the query.
    expect(mocks.bookingFindOne.mock.calls[0][0]).toEqual({ _id: bookingId, patientId });
    expect(mocks.reviewInsert.mock.calls[0][0]).toMatchObject({
      bookingId,
      patientId,
      doctorId,
      stars: 4,
      comment: "Kind doctor",
    });
    expect(mocks.userUpdateOne.mock.calls[0][0]).toEqual({ _id: doctorId });
  });

  it("accepts stars without a comment and stores a blank comment as null", async () => {
    expect((await send({ stars: 5 })).status).toBe(201);
    expect((await send({ stars: 5, comment: "   " })).status).toBe(201);
    for (const [review] of mocks.reviewInsert.mock.calls) expect(review.comment).toBeNull();
  });

  it.each(["Pending", "Confirmed", "Cancelled"])("rejects a %s appointment with 409", async (status) => {
    mocks.bookingFindOne.mockResolvedValue({ _id: bookingId, doctorId, status });
    expect((await send({ stars: 5 })).status).toBe(409);
    expect(mocks.reviewInsert).not.toHaveBeenCalled();
  });

  it("rejects a second review with 409 and leaves the average alone", async () => {
    mocks.reviewInsert.mockRejectedValue(new MongoServerError({ message: "duplicate", code: 11000 }));
    expect((await send({ stars: 1 })).status).toBe(409);
    expect(mocks.userUpdateOne).not.toHaveBeenCalled();
  });

  it("returns 404 for another patient's appointment", async () => {
    mocks.bookingFindOne.mockResolvedValue(null);
    expect((await send({ stars: 5 })).status).toBe(404);
  });

  it.each([
    {},
    { stars: 0 },
    { stars: 6 },
    { stars: 4.5 },
    { stars: "5" },
    { stars: { $gt: 0 } },
    { stars: 5, comment: "x".repeat(501) },
    { stars: 5, doctorId: "65b000000000000000000001" },
  ])("rejects invalid input %j with 422", async (body) => {
    expect((await send(body)).status).toBe(422);
    expect(mocks.bookingFindOne).not.toHaveBeenCalled();
  });

  it("rejects bad IDs (422), missing tokens (401) and other roles (403)", async () => {
    expect((await send({ stars: 5 }, "PATIENT", "/api/v1/patient/appointments/bad/review")).status).toBe(422);
    await request(app).post(REVIEW_URL).send({ stars: 5 }).expect(401);
    for (const role of ["OPERATOR", "ADMIN"]) expect((await send({ stars: 5 }, role)).status).toBe(403);
    expect(mocks.reviewInsert).not.toHaveBeenCalled();
  });
});

describe("GET /all-doctors/:id/reviews", () => {
  const url = `/api/v1/all-doctors/${doctorId}/reviews`;

  it("is public and returns written reviews of an eligible doctor", async () => {
    const review = { id: "1", patientName: "Rahim", stars: 5, comment: "Good", createdAt: "2026-12-28T00:00:00.000Z" };
    mocks.userFindOne.mockResolvedValue({ _id: doctorId });
    mocks.reviewAggregate.mockReturnValue({ toArray: async () => [review] });

    const response = await request(app).get(url).expect(200);
    expect(response.body).toEqual({ reviews: [review] });
    expect(mocks.userFindOne.mock.calls[0][0]).toMatchObject({ status: "ACCEPTED", verificationStatus: "VERIFIED" });
    expect(mocks.reviewAggregate.mock.calls[0][0][0]).toEqual({ $match: { doctorId, comment: { $ne: null } } });
  });

  it("returns 404 for a hidden doctor and 422 for a bad ID", async () => {
    mocks.userFindOne.mockResolvedValue(null);
    await request(app).get(url).expect(404);
    await request(app).get("/api/v1/all-doctors/bad/reviews").expect(422);
    expect(mocks.reviewAggregate).not.toHaveBeenCalled();
  });
});

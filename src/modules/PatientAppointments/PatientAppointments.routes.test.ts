import { ObjectId } from "mongodb";
import request from "supertest";
import { SignJWT } from "jose";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { env } from "../../config/env.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake MongoDB so tests never touch a real database.
const mongoMocks = vi.hoisted(() => ({
  collection: vi.fn(),
  bookingsFind: vi.fn(),
  bookingsFindOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
  slotsFind: vi.fn(),
  slotsUpdateOne: vi.fn(),
  reviewsFind: vi.fn(),
}));

// Prescriptions have their own tests; here no appointment has one.
vi.mock("../Prescriptions/Prescriptions.service.ts", () => ({
  getPrescribedAppointmentIds: async () => new Set<string>(),
}));

vi.mock("../../config/db.ts", () => ({
  db: { collection: mongoMocks.collection },
  client: {},
}));

const patientId = new ObjectId("65b000000000000000000001");
const slotId = new ObjectId("65b000000000000000000002");
const pendingId = new ObjectId("65b000000000000000000003");
const paidId = new ObjectId("65b000000000000000000004");

const LIST_URL = "/api/v1/patient/appointments";
const CANCELLED_URL = `${LIST_URL}/cancelled`;
const cancelUrl = (id: string) => `${LIST_URL}/${id}/cancel`;

function tokenFor(role: string, id = patientId.toHexString()) {
  return signAuthToken({ userId: id, role });
}

async function expiredPatientToken() {
  const secret = new TextEncoder().encode(env.BETTER_AUTH_SECRET);
  return new SignJWT({ userId: patientId.toHexString(), role: "PATIENT" })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
    .sign(secret);
}

beforeEach(() => {
  vi.clearAllMocks();

  mongoMocks.collection.mockImplementation((name: string) => {
    if (name === "consultationSlots") {
      return { find: mongoMocks.slotsFind, updateOne: mongoMocks.slotsUpdateOne };
    }
    if (name === "reviews") return { find: mongoMocks.reviewsFind };
    return {
      find: mongoMocks.bookingsFind,
      findOne: mongoMocks.bookingsFindOne,
      findOneAndUpdate: mongoMocks.findOneAndUpdate,
    };
  });

  // Two bookings: one Pending + Unpaid (cancellable), one Pending + Paid (not cancellable).
  mongoMocks.bookingsFind.mockReturnValue({
    toArray: async () => [
      { _id: pendingId, patientId, slotId, consultationMode: "ONLINE", status: "Pending", paymentStatus: "Unpaid" },
      { _id: paidId, patientId, slotId, consultationMode: "IN_PERSON", status: "Pending", paymentStatus: "Paid" },
    ],
  });
  mongoMocks.slotsFind.mockReturnValue({
    toArray: async () => [
      { _id: slotId, doctorName: "Dr. Example", date: "2099-01-15", startTime: "10:00", endTime: "10:30" },
    ],
  });
  mongoMocks.findOneAndUpdate.mockResolvedValue({ _id: pendingId, patientId, slotId, status: "Pending" });
  mongoMocks.slotsUpdateOne.mockResolvedValue({ matchedCount: 1 });
  mongoMocks.bookingsFindOne.mockResolvedValue(null);
});

describe("GET /api/v1/patient/appointments", () => {
  it("returns only the patient's own appointments with stored status and server-decided canCancel", async () => {
    const token = await tokenFor("PATIENT");
    const response = await request(app)
      .get(LIST_URL)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    // Ownership comes from the JWT, applied inside the query.
    expect(mongoMocks.bookingsFind).toHaveBeenCalledWith({ patientId, status: { $ne: "Cancelled" } });
    expect(response.body.appointments).toEqual([
      {
        appointmentId: pendingId.toHexString(),
        doctorName: "Dr. Example",
        appointmentDate: "2099-01-15",
        startTime: "10:00",
        endTime: "10:30",
        consultationMode: "ONLINE",
        appointmentStatus: "Pending",
        canCancel: true,
        canPay: false,
        paymentDueAt: null,
        canReview: false,
        ratedStars: null,
        hasPrescription: false,
      },
      {
        appointmentId: paidId.toHexString(),
        doctorName: "Dr. Example",
        appointmentDate: "2099-01-15",
        startTime: "10:00",
        endTime: "10:30",
        consultationMode: "IN_PERSON",
        appointmentStatus: "Pending",
        canCancel: false,
        canPay: false,
        paymentDueAt: null,
        canReview: false,
        ratedStars: null,
        hasPrescription: false,
      },
    ]);
  });

  it("offers a rating only for Completed appointments without one", async () => {
    const completed = { patientId, slotId, consultationMode: "ONLINE", status: "Completed", paymentStatus: "Paid" };
    mongoMocks.bookingsFind.mockReturnValue({
      toArray: async () => [{ ...completed, _id: pendingId }, { ...completed, _id: paidId }],
    });
    mongoMocks.reviewsFind.mockReturnValue({ toArray: async () => [{ bookingId: paidId, stars: 4 }] });

    const token = await tokenFor("PATIENT");
    const response = await request(app).get(LIST_URL).set("Authorization", `Bearer ${token}`).expect(200);
    expect(response.body.appointments).toMatchObject([
      { canReview: true, ratedStars: null },
      { canReview: false, ratedStars: 4 },
    ]);
  });

  it("ignores a client-supplied patientId query", async () => {
    const token = await tokenFor("PATIENT");
    await request(app)
      .get(`${LIST_URL}?patientId=${new ObjectId().toHexString()}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(mongoMocks.bookingsFind).toHaveBeenCalledWith({ patientId, status: { $ne: "Cancelled" } });
  });

  it("rejects missing, malformed and expired tokens with 401", async () => {
    await request(app).get(LIST_URL).expect(401);
    await request(app).get(LIST_URL).set("Authorization", "Bearer not-a-jwt").expect(401);
    const expired = await expiredPatientToken();
    await request(app).get(LIST_URL).set("Authorization", `Bearer ${expired}`).expect(401);
    expect(mongoMocks.bookingsFind).not.toHaveBeenCalled();
  });

  it("rejects OPERATOR and ADMIN roles with 403", async () => {
    for (const role of ["OPERATOR", "ADMIN"]) {
      const token = await tokenFor(role);
      await request(app).get(LIST_URL).set("Authorization", `Bearer ${token}`).expect(403);
    }
    expect(mongoMocks.bookingsFind).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/patient/appointments/cancelled", () => {
  it("returns only the patient's own Cancelled appointments", async () => {
    const cancelledId = new ObjectId("65b000000000000000000005");
    mongoMocks.bookingsFind.mockReturnValue({
      toArray: async () => [
        { _id: cancelledId, patientId, slotId, consultationMode: "ONLINE", status: "Cancelled", paymentStatus: "Unpaid" },
      ],
    });
    const token = await tokenFor("PATIENT");
    const response = await request(app)
      .get(CANCELLED_URL)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    // Ownership (from the JWT) and the Cancelled status are both in the query.
    expect(mongoMocks.bookingsFind).toHaveBeenCalledWith({ patientId, status: "Cancelled" });
    expect(response.body.appointments).toEqual([
      {
        appointmentId: cancelledId.toHexString(),
        doctorName: "Dr. Example",
        appointmentDate: "2099-01-15",
        startTime: "10:00",
        endTime: "10:30",
        consultationMode: "ONLINE",
        appointmentStatus: "Cancelled",
        canCancel: false,
        canPay: false,
        paymentDueAt: null,
        canReview: false,
        ratedStars: null,
        hasPrescription: false,
      },
    ]);
  });

  it("returns an empty list when the patient has no cancelled appointments", async () => {
    mongoMocks.bookingsFind.mockReturnValue({ toArray: async () => [] });
    const token = await tokenFor("PATIENT");
    const response = await request(app)
      .get(CANCELLED_URL)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(response.body).toEqual({ appointments: [] });
    expect(mongoMocks.slotsFind).not.toHaveBeenCalled();
  });

  it("ignores client-supplied patientId and status queries", async () => {
    const token = await tokenFor("PATIENT");
    await request(app)
      .get(`${CANCELLED_URL}?patientId=${new ObjectId().toHexString()}&status[$ne]=x`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(mongoMocks.bookingsFind).toHaveBeenCalledWith({ patientId, status: "Cancelled" });
  });

  it("rejects missing, malformed and expired tokens with 401", async () => {
    await request(app).get(CANCELLED_URL).expect(401);
    await request(app).get(CANCELLED_URL).set("Authorization", "Bearer not-a-jwt").expect(401);
    const expired = await expiredPatientToken();
    await request(app).get(CANCELLED_URL).set("Authorization", `Bearer ${expired}`).expect(401);
    expect(mongoMocks.bookingsFind).not.toHaveBeenCalled();
  });

  it("rejects OPERATOR and ADMIN roles with 403", async () => {
    for (const role of ["OPERATOR", "ADMIN"]) {
      const token = await tokenFor(role);
      await request(app).get(CANCELLED_URL).set("Authorization", `Bearer ${token}`).expect(403);
    }
    expect(mongoMocks.bookingsFind).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/v1/patient/appointments/:appointmentId/cancel", () => {
  it("cancels an own Pending, unpaid appointment and frees its slot", async () => {
    mongoMocks.bookingsFindOne.mockResolvedValue({ _id: pendingId });
    const token = await tokenFor("PATIENT");
    const response = await request(app)
      .patch(cancelUrl(pendingId.toHexString()))
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(response.body).toEqual({ appointmentId: pendingId.toHexString(), appointmentStatus: "Cancelled" });
    // Owner + Pending + not Paid are all in the filter.
    expect(mongoMocks.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: pendingId, patientId, status: "Pending", paymentStatus: { $ne: "Paid" } },
      { $set: { status: "Cancelled" } },
    );
    expect(mongoMocks.slotsUpdateOne).toHaveBeenCalledWith(
      { _id: slotId, status: "Booked" },
      { $set: { status: "Available", updatedAt: expect.any(Date) } },
    );
  });

  it("returns 404 for another patient's (or a missing) appointment", async () => {
    mongoMocks.findOneAndUpdate.mockResolvedValue(null);
    mongoMocks.bookingsFindOne.mockResolvedValue(null);
    const token = await tokenFor("PATIENT");
    await request(app)
      .patch(cancelUrl(new ObjectId().toHexString()))
      .set("Authorization", `Bearer ${token}`)
      .expect(404);

    // The "why" lookup is also limited to this patient.
    expect(mongoMocks.bookingsFindOne).toHaveBeenCalledWith(
      expect.objectContaining({ patientId }),
      expect.anything(),
    );
    expect(mongoMocks.slotsUpdateOne).not.toHaveBeenCalled();
  });

  it("returns 409 for an own appointment that is Paid, Confirmed or already Cancelled", async () => {
    mongoMocks.findOneAndUpdate.mockResolvedValue(null);
    mongoMocks.bookingsFindOne.mockResolvedValue({ _id: paidId });
    const token = await tokenFor("PATIENT");
    await request(app)
      .patch(cancelUrl(paidId.toHexString()))
      .set("Authorization", `Bearer ${token}`)
      .expect(409);

    expect(mongoMocks.slotsUpdateOne).not.toHaveBeenCalled();
  });

  it("rejects an invalid or injection-shaped appointment id", async () => {
    const token = await tokenFor("PATIENT");
    const response = await request(app)
      .patch(cancelUrl("not-a-valid-id"))
      .set("Authorization", `Bearer ${token}`);

    expect([400, 422]).toContain(response.status);
    expect(mongoMocks.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("rejects missing token (401) and non-patient role (403)", async () => {
    await request(app).patch(cancelUrl(pendingId.toHexString())).expect(401);

    const token = await tokenFor("OPERATOR");
    await request(app)
      .patch(cancelUrl(pendingId.toHexString()))
      .set("Authorization", `Bearer ${token}`)
      .expect(403);

    expect(mongoMocks.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

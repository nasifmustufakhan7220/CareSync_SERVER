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
  usersFind: vi.fn(),
  slotsFind: vi.fn(),
  updateOne: vi.fn(),
  findOne: vi.fn(),
}));

// Prescriptions have their own tests; here no appointment has one.
vi.mock("../Prescriptions/Prescriptions.service.ts", () => ({
  getPrescribedAppointmentIds: async () => new Set<string>(),
}));

vi.mock("../../config/db.ts", () => ({
  db: { collection: mongoMocks.collection },
  client: {},
}));

const operatorId = new ObjectId("65a000000000000000000001");
const patientId = new ObjectId("65a000000000000000000002");
const slotId = new ObjectId("65a000000000000000000003");
const appointmentId = new ObjectId("65a000000000000000000004");

const QUEUE_URL = "/api/v1/operator/queue";
const progressUrl = (id: string) => `${QUEUE_URL}/${id}/progress`;

function tokenFor(role: string, id = operatorId.toHexString()) {
  return signAuthToken({ userId: id, role });
}

async function expiredOperatorToken() {
  const secret = new TextEncoder().encode(env.BETTER_AUTH_SECRET);
  return new SignJWT({ userId: operatorId.toHexString(), role: "OPERATOR" })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
    .sign(secret);
}

beforeEach(() => {
  vi.clearAllMocks();

  mongoMocks.collection.mockImplementation((name: string) => {
    if (name === "user") return { find: mongoMocks.usersFind };
    if (name === "consultationSlots") return { find: mongoMocks.slotsFind };
    return { find: mongoMocks.bookingsFind, updateOne: mongoMocks.updateOne, findOne: mongoMocks.findOne };
  });

  // One booking without consultationProgress (an old booking).
  mongoMocks.bookingsFind.mockReturnValue({
    toArray: async () => [
      {
        _id: appointmentId,
        patientId,
        doctorId: operatorId,
        slotId,
        consultationMode: "ONLINE",
        status: "Pending",
        paymentStatus: "Unpaid",
      },
    ],
  });
  mongoMocks.usersFind.mockReturnValue({
    toArray: async () => [{ _id: patientId, name: "Rahim Uddin" }],
  });
  mongoMocks.slotsFind.mockReturnValue({
    toArray: async () => [
      { _id: slotId, doctorName: "Dr. Example", date: "2099-01-15", startTime: "10:00" },
    ],
  });
  mongoMocks.updateOne.mockResolvedValue({ matchedCount: 1 });
  mongoMocks.findOne.mockResolvedValue(null);
});

describe("GET /api/v1/operator/queue", () => {
  it("returns the operator's own queue and defaults missing progress to PENDING", async () => {
    const token = await tokenFor("OPERATOR");
    const response = await request(app)
      .get(QUEUE_URL)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    // Ownership comes from the JWT, applied inside the query.
    expect(mongoMocks.bookingsFind).toHaveBeenCalledWith({ doctorId: operatorId });
    expect(response.body.queue).toEqual([
      {
        appointmentId: appointmentId.toHexString(),
        patientName: "Rahim Uddin",
        doctorName: "Dr. Example",
        appointmentDate: "2099-01-15",
        startTime: "10:00",
        consultationMode: "ONLINE",
        consultationProgress: "PENDING",
        attendance: null,
        // Copied exactly as stored, not translated.
        bookingStatus: "Pending",
        paymentStatus: "Unpaid",
        hasPrescription: false,
      },
    ]);
  });

  it("ignores a client-supplied doctorId query", async () => {
    const token = await tokenFor("OPERATOR");
    const otherDoctor = new ObjectId().toHexString();
    await request(app)
      .get(`${QUEUE_URL}?doctorId=${otherDoctor}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(mongoMocks.bookingsFind).toHaveBeenCalledWith({ doctorId: operatorId });
  });

  it("rejects a missing token with 401", async () => {
    await request(app).get(QUEUE_URL).expect(401);
    expect(mongoMocks.bookingsFind).not.toHaveBeenCalled();
  });

  it("rejects a malformed token with 401", async () => {
    await request(app).get(QUEUE_URL).set("Authorization", "Bearer not-a-jwt").expect(401);
  });

  it("rejects an expired token with 401", async () => {
    const token = await expiredOperatorToken();
    await request(app).get(QUEUE_URL).set("Authorization", `Bearer ${token}`).expect(401);
  });

  it("rejects PATIENT and ADMIN roles with 403", async () => {
    for (const role of ["PATIENT", "ADMIN"]) {
      const token = await tokenFor(role);
      await request(app).get(QUEUE_URL).set("Authorization", `Bearer ${token}`).expect(403);
    }
    expect(mongoMocks.bookingsFind).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/v1/operator/queue/:appointmentId/progress", () => {
  it("updates progress using both appointment id and operator id in the filter", async () => {
    const token = await tokenFor("OPERATOR");
    const response = await request(app)
      .patch(progressUrl(appointmentId.toHexString()))
      .set("Authorization", `Bearer ${token}`)
      .send({ consultationProgress: "IN_PROGRESS" })
      .expect(200);

    expect(response.body).toEqual({
      appointmentId: appointmentId.toHexString(),
      consultationProgress: "IN_PROGRESS",
      bookingStatus: "Confirmed",
    });
    expect(mongoMocks.updateOne).toHaveBeenCalledWith(
      { _id: appointmentId, doctorId: operatorId, status: "Confirmed" },
      { $set: { consultationProgress: "IN_PROGRESS", status: "Confirmed" } },
    );
  });

  it("completes the appointment together with the consultation", async () => {
    const token = await tokenFor("OPERATOR");
    const response = await request(app)
      .patch(progressUrl(appointmentId.toHexString()))
      .set("Authorization", `Bearer ${token}`)
      .send({ consultationProgress: "COMPLETED" })
      .expect(200);

    expect(response.body.bookingStatus).toBe("Completed");
    expect(mongoMocks.updateOne).toHaveBeenCalledWith(
      { _id: appointmentId, doctorId: operatorId, status: "Confirmed" },
      { $set: { consultationProgress: "COMPLETED", status: "Completed" } },
    );
  });

  it("returns 409 for an own appointment that is not Confirmed", async () => {
    mongoMocks.updateOne.mockResolvedValue({ matchedCount: 0 });
    mongoMocks.findOne.mockResolvedValue({ _id: appointmentId });
    const token = await tokenFor("OPERATOR");
    await request(app)
      .patch(progressUrl(appointmentId.toHexString()))
      .set("Authorization", `Bearer ${token}`)
      .send({ consultationProgress: "COMPLETED" })
      .expect(409);
  });

  it("returns 404 for another operator's appointment", async () => {
    mongoMocks.updateOne.mockResolvedValue({ matchedCount: 0 });
    const token = await tokenFor("OPERATOR");
    await request(app)
      .patch(progressUrl(new ObjectId().toHexString()))
      .set("Authorization", `Bearer ${token}`)
      .send({ consultationProgress: "COMPLETED" })
      .expect(404);
  });

  it("rejects an unknown progress value", async () => {
    const token = await tokenFor("OPERATOR");
    const response = await request(app)
      .patch(progressUrl(appointmentId.toHexString()))
      .set("Authorization", `Bearer ${token}`)
      .send({ consultationProgress: "CANCELLED" });

    expect([400, 422]).toContain(response.status);
    expect(mongoMocks.updateOne).not.toHaveBeenCalled();
  });

  it("rejects extra fields such as doctorId or status", async () => {
    const token = await tokenFor("OPERATOR");
    const response = await request(app)
      .patch(progressUrl(appointmentId.toHexString()))
      .set("Authorization", `Bearer ${token}`)
      .send({ consultationProgress: "COMPLETED", doctorId: operatorId.toHexString(), status: "Confirmed" });

    expect([400, 422]).toContain(response.status);
    expect(mongoMocks.updateOne).not.toHaveBeenCalled();
  });

  it("rejects NoSQL-injection-shaped input", async () => {
    const token = await tokenFor("OPERATOR");
    const badId = await request(app)
      .patch(progressUrl("not-a-valid-id"))
      .set("Authorization", `Bearer ${token}`)
      .send({ consultationProgress: "COMPLETED" });
    const badBody = await request(app)
      .patch(progressUrl(appointmentId.toHexString()))
      .set("Authorization", `Bearer ${token}`)
      .send({ consultationProgress: { $ne: "PENDING" } });

    expect([400, 422]).toContain(badId.status);
    expect([400, 422]).toContain(badBody.status);
    expect(mongoMocks.updateOne).not.toHaveBeenCalled();
  });

  it("rejects missing token (401) and non-operator role (403)", async () => {
    await request(app)
      .patch(progressUrl(appointmentId.toHexString()))
      .send({ consultationProgress: "COMPLETED" })
      .expect(401);

    const token = await tokenFor("PATIENT");
    await request(app)
      .patch(progressUrl(appointmentId.toHexString()))
      .set("Authorization", `Bearer ${token}`)
      .send({ consultationProgress: "COMPLETED" })
      .expect(403);

    expect(mongoMocks.updateOne).not.toHaveBeenCalled();
  });
});

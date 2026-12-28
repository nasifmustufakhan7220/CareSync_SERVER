import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake MongoDB, one set of mocks per collection.
const mocks = vi.hoisted(() => ({
  bookingFindOne: vi.fn(),
  userFindOne: vi.fn(),
  prescriptionFindOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
}));

vi.mock("../../config/db.ts", () => ({
  db: {
    collection: (name: string) => {
      if (name === "bookings") return { findOne: mocks.bookingFindOne };
      if (name === "user") return { findOne: mocks.userFindOne };
      return { findOne: mocks.prescriptionFindOne, findOneAndUpdate: mocks.findOneAndUpdate };
    },
  },
  client: {},
}));

const operatorId = "65a000000000000000000001";
const patientId = "65a000000000000000000002";
const appointmentId = "65a000000000000000000003";
const OPERATOR_URL = `/api/v1/operator/queue/${appointmentId}/prescription`;
const PATIENT_URL = `/api/v1/patient/appointments/${appointmentId}/prescription`;

const medicine = { name: "Paracetamol", dosage: "500 mg", frequency: "3 times a day", duration: "5 days", instructions: "After food" };
const body = { medications: [medicine], consultationNotes: "Rest and drink water." };
const stored = {
  _id: new ObjectId(),
  bookingId: new ObjectId(appointmentId),
  patientId: new ObjectId(patientId),
  doctorId: new ObjectId(operatorId),
  doctorName: "Dr. Karim",
  registrationNumber: "BMDC-1",
  ...body,
  issuedAt: new Date("2026-12-29T04:00:00Z"),
  updatedAt: new Date("2026-12-29T04:00:00Z"),
};

const bearer = async (userId: string, role: string) => `Bearer ${await signAuthToken({ userId, role })}`;
const put = async (payload: object, role = "OPERATOR", userId = operatorId) =>
  request(app).put(OPERATOR_URL).set("Authorization", await bearer(userId, role)).send(payload);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.bookingFindOne.mockResolvedValue({ _id: stored.bookingId, patientId: stored.patientId, status: "Confirmed" });
  mocks.userFindOne.mockResolvedValue({ name: "Dr. Karim", bmdcLicenseNumber: "BMDC-1" });
  mocks.findOneAndUpdate.mockResolvedValue(stored);
  mocks.prescriptionFindOne.mockResolvedValue(stored);
});

describe("PUT /operator/queue/:appointmentId/prescription", () => {
  it("saves the prescription with server-side doctor, patient and date", async () => {
    const response = await put(body);

    expect(response.status).toBe(200);
    expect(response.body.prescription).toMatchObject({
      appointmentId,
      doctorName: "Dr. Karim",
      registrationNumber: "BMDC-1",
      medications: [medicine],
      consultationNotes: "Rest and drink water.",
    });
    // The appointment is looked up with the operator from the JWT as owner.
    expect(mocks.bookingFindOne.mock.calls[0][0]).toEqual({ _id: stored.bookingId, doctorId: stored.doctorId });
    const [filter, update] = mocks.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ bookingId: stored.bookingId });
    expect(update.$set).toMatchObject({ doctorName: "Dr. Karim", registrationNumber: "BMDC-1" });
    expect(update.$setOnInsert).toMatchObject({ patientId: stored.patientId, doctorId: stored.doctorId });
  });

  it("accepts notes without medicines", async () => {
    expect((await put({ medications: [], consultationNotes: "Follow up in a week." })).status).toBe(200);
  });

  it("returns 404 for another operator's appointment and never writes", async () => {
    mocks.bookingFindOne.mockResolvedValue(null);
    expect((await put(body)).status).toBe(404);
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("returns 409 for an unpaid or cancelled appointment", async () => {
    for (const status of ["Pending", "Cancelled"]) {
      mocks.bookingFindOne.mockResolvedValue({ patientId: stored.patientId, status });
      expect((await put(body)).status).toBe(409);
    }
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("rejects invalid, empty, extra and injection-shaped input (422)", async () => {
    for (const payload of [
      {},
      { medications: [], consultationNotes: "" },
      { medications: [{ ...medicine, name: "" }], consultationNotes: "" },
      { medications: [{ ...medicine, price: 10 }], consultationNotes: "" },
      { medications: [medicine], consultationNotes: "ok", doctorName: "Dr. Fake" },
      { medications: [medicine], consultationNotes: "ok", patientId },
      { medications: { $gt: "" }, consultationNotes: "ok" },
      { medications: [medicine], consultationNotes: { $ne: "" } },
      { medications: Array(21).fill(medicine), consultationNotes: "" },
    ]) {
      expect((await put(payload)).status).toBe(422);
    }
    const badId = await request(app)
      .put("/api/v1/operator/queue/not-an-id/prescription")
      .set("Authorization", await bearer(operatorId, "OPERATOR"))
      .send(body);
    expect(badId.status).toBe(422);
    expect(mocks.bookingFindOne).not.toHaveBeenCalled();
  });

  it("rejects visitors (401), patients and admins (403)", async () => {
    expect((await request(app).put(OPERATOR_URL).send(body)).status).toBe(401);
    expect((await put(body, "PATIENT", patientId)).status).toBe(403);
    expect((await put(body, "ADMIN")).status).toBe(403);
    expect(mocks.bookingFindOne).not.toHaveBeenCalled();
  });
});

describe("reading a prescription", () => {
  it("lets the issuing operator read it, filtered by the own doctor ID", async () => {
    const response = await request(app).get(OPERATOR_URL).set("Authorization", await bearer(operatorId, "OPERATOR"));

    expect(response.status).toBe(200);
    expect(mocks.prescriptionFindOne.mock.calls[0][0]).toEqual({ bookingId: stored.bookingId, doctorId: stored.doctorId });
  });

  it("lets the patient of the appointment read it, filtered by the own patient ID", async () => {
    const response = await request(app).get(PATIENT_URL).set("Authorization", await bearer(patientId, "PATIENT"));

    expect(response.status).toBe(200);
    expect(response.body.prescription.medications).toEqual([medicine]);
    expect(response.body.prescription).not.toHaveProperty("patientId");
    expect(mocks.prescriptionFindOne.mock.calls[0][0]).toEqual({ bookingId: stored.bookingId, patientId: stored.patientId });
  });

  it("returns 404 to another patient or operator", async () => {
    mocks.prescriptionFindOne.mockResolvedValue(null);
    const other = new ObjectId().toHexString();
    expect((await request(app).get(PATIENT_URL).set("Authorization", await bearer(other, "PATIENT"))).status).toBe(404);
    expect((await request(app).get(OPERATOR_URL).set("Authorization", await bearer(other, "OPERATOR"))).status).toBe(404);
  });

  it("blocks the admin and visitors from clinical content", async () => {
    for (const url of [OPERATOR_URL, PATIENT_URL]) {
      expect((await request(app).get(url)).status).toBe(401);
      expect((await request(app).get(url).set("Authorization", await bearer(operatorId, "ADMIN"))).status).toBe(403);
    }
    expect((await request(app).get(PATIENT_URL).set("Authorization", await bearer(operatorId, "OPERATOR"))).status).toBe(403);
    expect(mocks.prescriptionFindOne).not.toHaveBeenCalled();
  });
});

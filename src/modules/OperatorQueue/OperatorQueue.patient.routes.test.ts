import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

const mocks = vi.hoisted(() => ({ findOne: vi.fn(), find: vi.fn() }));
vi.mock("../../config/db.ts", () => ({ db: { collection: () => mocks }, client: {} }));

const operatorId = "65a000000000000000000001";
const appointmentId = "65c000000000000000000001";
const URL = `/api/v1/operator/queue/${appointmentId}/patient`;
const booking = {
  _id: new ObjectId(appointmentId),
  doctorId: new ObjectId(operatorId),
  patientId: new ObjectId(),
  slotId: new ObjectId(),
  status: "Confirmed",
  contactPhone: "01712345678",
  symptoms: "Chest pain for two days",
  medicalHistory: "Diabetes",
  // Never sent to the client:
  paymentStatus: "Paid",
};
const oldVisit = { _id: new ObjectId(), slotId: new ObjectId() };

const get = async (role = "OPERATOR", url = URL) =>
  request(app).get(url).set("Authorization", `Bearer ${await signAuthToken({ userId: operatorId, role })}`);

beforeEach(() => {
  vi.resetAllMocks();
  // Order of findOne calls: the booking, then the patient.
  mocks.findOne
    .mockResolvedValueOnce(booking)
    .mockResolvedValueOnce({ name: "Rahim" });
  mocks.find
    .mockReturnValueOnce({ toArray: async () => [oldVisit] })
    .mockReturnValueOnce({ toArray: async () => [{ _id: oldVisit.slotId, date: "2026-11-01", startTime: "10:00" }] });
});

describe("GET /api/v1/operator/queue/:appointmentId/patient", () => {
  it("returns the symptom note, medical history and earlier visits", async () => {
    const response = await get();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      patient: {
        appointmentId,
        patientName: "Rahim",
        contactPhone: "01712345678",
        symptoms: "Chest pain for two days",
        medicalHistory: "Diabetes",
        previousVisits: [
          { appointmentId: oldVisit._id.toHexString(), appointmentDate: "2026-11-01", startTime: "10:00" },
        ],
      },
    });
    // Ownership is part of the query.
    expect(mocks.findOne.mock.calls[0][0]).toEqual({ _id: booking._id, doctorId: new ObjectId(operatorId) });
    // Earlier visits: same doctor, same patient, completed only.
    expect(mocks.find.mock.calls[0][0]).toMatchObject({
      doctorId: new ObjectId(operatorId),
      patientId: booking.patientId,
      status: "Completed",
    });
  });

  it("gives 404 for another operator's appointment", async () => {
    mocks.findOne.mockReset().mockResolvedValueOnce(null);
    expect((await get()).status).toBe(404);
    expect(mocks.find).not.toHaveBeenCalled();
  });

  it("gives 409 for unpaid or cancelled appointments", async () => {
    for (const status of ["Pending", "Cancelled"]) {
      mocks.findOne.mockReset().mockResolvedValueOnce({ ...booking, status });
      const response = await get();
      expect(response.status).toBe(409);
      expect(JSON.stringify(response.body)).not.toContain("Chest pain");
    }
  });

  it("rejects visitors (401), other roles (403) and bad IDs (422)", async () => {
    expect((await request(app).get(URL)).status).toBe(401);
    for (const role of ["PATIENT", "ADMIN"]) {
      expect((await get(role)).status).toBe(403);
    }
    expect((await get("OPERATOR", "/api/v1/operator/queue/abc/patient")).status).toBe(422);
  });
});

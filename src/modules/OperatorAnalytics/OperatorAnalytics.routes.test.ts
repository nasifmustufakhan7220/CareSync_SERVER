import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake MongoDB so tests never touch a real database.
const mongoMocks = vi.hoisted(() => ({ aggregate: vi.fn() }));

vi.mock("../../config/db.ts", () => ({
  db: { collection: () => mongoMocks },
  client: {},
}));

const URL = "/api/v1/analytics/operator";
const operatorId = new ObjectId();
const patientId = new ObjectId();

const payment = (changes = {}) => ({
  patientId,
  transactionId: "CS1",
  patientName: "Rahim",
  amountBdt: 800,
  status: "Paid",
  outcome: "SUCCESS",
  needsRefund: false,
  appointmentStatus: "Completed",
  appointmentDate: "2026-12-29",
  startTime: "10:00",
  date: new Date("2026-12-28T10:00:00Z"),
  ...changes,
});

// Answers in the order of the service: totals, monthly volume, payments, feedback.
function answerWith(
  totals: object[],
  monthly: object[],
  payments: object[],
  feedback: object[] = [{ averageRating: null, reviewCount: 0 }],
) {
  for (const rows of [totals, monthly, payments, feedback]) {
    mongoMocks.aggregate.mockReturnValueOnce({ toArray: async () => rows });
  }
}

const get = async (role = "OPERATOR", query = "") =>
  request(app)
    .get(URL + query)
    .set("Authorization", `Bearer ${await signAuthToken({ userId: operatorId.toHexString(), role })}`);

beforeEach(() => {
  mongoMocks.aggregate.mockReset();
});

describe("GET /api/v1/analytics/operator", () => {
  it("returns totals, months and payments without private patient data", async () => {
    answerWith(
      [{ totalAppointments: 3, totalRevenueBdt: 800, awaitingCompletionBdt: 500 }],
      [{ month: "2026-12", appointments: 3 }],
      [payment(), payment({ transactionId: "CS2" }), payment({ status: "Unpaid", outcome: "FAILED", patientId: new ObjectId() })],
    );
    const response = await get();

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      totalAppointments: 3,
      totalRevenueBdt: 800,
      awaitingCompletionBdt: 500,
      monthlyAppointments: [{ month: "2026-12", appointments: 3 }],
      // Two paid appointments of the same patient.
      paidPatients: 1,
      averageRating: null,
    });
    expect(response.body.payments).toHaveLength(3);
    expect(JSON.stringify(response.body)).not.toContain(patientId.toHexString());
  });

  it("starts every pipeline with the operator from the JWT and ignores the query", async () => {
    answerWith([], [], []);
    const other = new ObjectId().toHexString();
    const response = await get("OPERATOR", `?doctorId=${other}&operatorId[$ne]=x`);

    expect(response.status).toBe(200);
    expect(mongoMocks.aggregate).toHaveBeenCalledTimes(4);
    const matches = mongoMocks.aggregate.mock.calls.map(([pipeline]) => pipeline[0].$match);
    expect(matches).toEqual([
      { doctorId: operatorId },
      { doctorId: operatorId },
      { doctorId: operatorId },
      { _id: operatorId },
    ]);
  });

  it("returns zeros for a new operator and the real average once there are reviews", async () => {
    answerWith([], [], [], [{ averageRating: 4.5, reviewCount: 2 }]);
    const response = await get();
    expect(response.body).toEqual({
      totalAppointments: 0,
      totalRevenueBdt: 0,
      awaitingCompletionBdt: 0,
      averageRating: 4.5,
      reviewCount: 2,
      monthlyAppointments: [],
      paidPatients: 0,
      payments: [],
    });
  });

  it("rejects missing or malformed tokens (401) and other roles (403)", async () => {
    await request(app).get(URL).expect(401);
    await request(app).get(URL).set("Authorization", "Bearer nope").expect(401);
    for (const role of ["PATIENT", "ADMIN"]) expect((await get(role)).status).toBe(403);
    expect(mongoMocks.aggregate).not.toHaveBeenCalled();
  });
});

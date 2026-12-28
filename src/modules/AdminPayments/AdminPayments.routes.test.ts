import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake MongoDB so tests never touch a real database.
const mocks = vi.hoisted(() => ({ aggregate: vi.fn(), countDocuments: vi.fn() }));

vi.mock("../../config/db.ts", () => ({
  db: { collection: () => mocks },
  client: {},
}));

const URL = "/api/v1/admin/payments";
const record = {
  transactionId: "CS1",
  bookingId: "65b000000000000000000001",
  patientName: "Rahim",
  doctorName: "Dr. Karim",
  amountBdt: 800,
  status: "Paid",
  outcome: "SUCCESS",
  needsRefund: false,
  method: "VISA",
  bankTransactionId: "B1",
  appointmentStatus: "Confirmed",
  createdAt: "2026-12-28T10:00:00.000Z",
  paidAt: "2026-12-28T10:02:00.000Z",
};
const summary = { totalRecords: 45, paidRecords: 20, unpaidRecords: 25, paidAmountBdt: 16000, refundsNeeded: 1 };

// The service asks for the list first, then the totals.
function answerWith(items: object[], total: number, totals: object[]) {
  mocks.aggregate.mockReturnValueOnce({ toArray: async () => items });
  mocks.aggregate.mockReturnValueOnce({ toArray: async () => totals });
  mocks.countDocuments.mockResolvedValue(total);
}

const get = async (query = "", role = "ADMIN") =>
  request(app)
    .get(URL + query)
    .set("Authorization", `Bearer ${await signAuthToken({ userId: new ObjectId().toHexString(), role })}`);

beforeEach(() => {
  mocks.aggregate.mockReset();
  mocks.countDocuments.mockReset();
});

describe("GET /api/v1/admin/payments", () => {
  it("returns every payment record with totals and paging", async () => {
    answerWith([record], 45, [summary]);
    const response = await get();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ payments: [record], summary, total: 45, page: 1, limit: 20, totalPages: 3 });

    const pipeline = mocks.aggregate.mock.calls[0][0];
    expect(pipeline.slice(0, 4)).toEqual([
      { $match: {} },
      { $sort: { createdAt: -1, _id: -1 } },
      { $skip: 0 },
      { $limit: 20 },
    ]);
    // Only payment facts and names leave the server.
    const shown = Object.keys(pipeline.at(-1).$project);
    for (const hidden of ["patientId", "validationId", "symptoms", "contactPhone", "email"]) {
      expect(shown).not.toContain(hidden);
    }
  });

  it("filters by status, pages, and caps the limit at 50", async () => {
    answerWith([], 0, []);
    const response = await get("?status=Unpaid&page=3&limit=500");

    expect(response.body).toMatchObject({ payments: [], total: 0, page: 3, limit: 50, totalPages: 1 });
    expect(response.body.summary.totalRecords).toBe(0);
    expect(mocks.aggregate.mock.calls[0][0].slice(0, 4)).toEqual([
      { $match: { status: "Unpaid" } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $skip: 100 },
      { $limit: 50 },
    ]);
    expect(mocks.countDocuments).toHaveBeenCalledWith({ status: "Unpaid" });
  });

  it.each(["?status=Refunded", "?status[$ne]=Paid", "?page=0", "?page=abc", "?limit=-1", "?patientId=1"])(
    "rejects the query %s with 422",
    async (query) => {
      expect((await get(query)).status).toBe(422);
      expect(mocks.aggregate).not.toHaveBeenCalled();
    },
  );

  it("rejects missing or malformed tokens (401) and other roles (403)", async () => {
    await request(app).get(URL).expect(401);
    await request(app).get(URL).set("Authorization", "Bearer nope").expect(401);
    for (const role of ["PATIENT", "OPERATOR"]) expect((await get("", role)).status).toBe(403);
    expect(mocks.aggregate).not.toHaveBeenCalled();
  });
});

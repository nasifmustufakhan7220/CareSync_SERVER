import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake MongoDB so tests never touch a real database.
const mongoMocks = vi.hoisted(() => ({
  updateOne: vi.fn(),
  findOne: vi.fn(),
}));

vi.mock("../../config/db.ts", () => ({
  db: { collection: () => ({ updateOne: mongoMocks.updateOne, findOne: mongoMocks.findOne }) },
  client: {},
}));

const operatorId = new ObjectId("65a000000000000000000001");
const appointmentId = new ObjectId("65a000000000000000000004");
const url = (id = appointmentId.toHexString()) => `/api/v1/operator/queue/${id}/attendance`;

function tokenFor(role: string, id = operatorId.toHexString()) {
  return signAuthToken({ userId: id, role });
}

async function mark(body: unknown, role = "OPERATOR", id?: string) {
  return request(app)
    .patch(url(id))
    .set("Authorization", `Bearer ${await tokenFor(role)}`)
    .send(body as object);
}

beforeEach(() => {
  vi.clearAllMocks();
  mongoMocks.updateOne.mockResolvedValue({ matchedCount: 1 });
  mongoMocks.findOne.mockResolvedValue(null);
});

describe("PATCH /api/v1/operator/queue/:appointmentId/attendance", () => {
  it("marks attendance on the operator's own paid appointment only", async () => {
    const response = await mark({ attendance: "ATTENDED" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      appointmentId: appointmentId.toHexString(),
      attendance: "ATTENDED",
    });
    // Owner comes from the JWT; only the attendance field is written.
    expect(mongoMocks.updateOne).toHaveBeenCalledWith(
      { _id: appointmentId, doctorId: operatorId, status: { $in: ["Confirmed", "Completed"] } },
      { $set: { attendance: "ATTENDED" } },
    );
  });

  it("accepts NOT_ATTENDED", async () => {
    const response = await mark({ attendance: "NOT_ATTENDED" });
    expect(response.status).toBe(200);
    expect(response.body.attendance).toBe("NOT_ATTENDED");
  });

  it("returns 404 for another operator's or an unknown appointment", async () => {
    mongoMocks.updateOne.mockResolvedValue({ matchedCount: 0 });
    mongoMocks.findOne.mockResolvedValue(null);
    const response = await mark({ attendance: "ATTENDED" });
    expect(response.status).toBe(404);
  });

  it("returns 409 for an own appointment that is not confirmed or completed", async () => {
    mongoMocks.updateOne.mockResolvedValue({ matchedCount: 0 });
    mongoMocks.findOne.mockResolvedValue({ _id: appointmentId });
    const response = await mark({ attendance: "ATTENDED" });
    expect(response.status).toBe(409);
  });

  it("rejects missing, wrong and injection-shaped values with 422", async () => {
    for (const body of [{}, { attendance: "YES" }, { attendance: true }, { attendance: { $ne: null } }]) {
      expect((await mark(body)).status).toBe(422);
    }
    expect(mongoMocks.updateOne).not.toHaveBeenCalled();
  });

  it("rejects extra fields such as status or doctorId with 422", async () => {
    for (const extra of [{ status: "Completed" }, { doctorId: "x" }, { paymentStatus: "Paid" }]) {
      expect((await mark({ attendance: "ATTENDED", ...extra })).status).toBe(422);
    }
    expect(mongoMocks.updateOne).not.toHaveBeenCalled();
  });

  it("rejects an invalid appointment ID with 422", async () => {
    expect((await mark({ attendance: "ATTENDED" }, "OPERATOR", "not-an-id")).status).toBe(422);
  });

  it("returns 401 without a token and 403 for patients and admins", async () => {
    expect((await request(app).patch(url()).send({ attendance: "ATTENDED" })).status).toBe(401);
    expect((await mark({ attendance: "ATTENDED" }, "PATIENT")).status).toBe(403);
    expect((await mark({ attendance: "ATTENDED" }, "ADMIN")).status).toBe(403);
    expect(mongoMocks.updateOne).not.toHaveBeenCalled();
  });
});

import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake MongoDB so tests never touch a real database.
const mocks = vi.hoisted(() => ({
  findOne: vi.fn(),
  countDocuments: vi.fn(),
  findOneAndUpdate: vi.fn(),
  deleteOne: vi.fn(),
}));
vi.mock("../../config/db.ts", () => ({ db: { collection: () => mocks }, client: {} }));

const operatorId = "65a000000000000000000001";
const slotId = "65b000000000000000000001";
const URL = `/api/v1/operator/slots/${slotId}`;
const body = { date: "2099-01-15", startTime: "10:00", endTime: "11:00", consultationMode: "ONLINE" };
const operator = { _id: new ObjectId(operatorId), status: "ACCEPTED" };
const slot = {
  _id: new ObjectId(slotId),
  doctorId: new ObjectId(operatorId),
  doctorName: "Dr. Test",
  clinicAffiliation: "Clinic",
  date: "2099-01-10",
  startTime: "09:00",
  endTime: "09:30",
  consultationFee: 500,
  consultationMode: "IN_PERSON",
  createdBy: { operatorId: new ObjectId(operatorId) },
  status: "Available",
  createdAt: new Date(),
  updatedAt: new Date(),
};

const bearer = async (role = "OPERATOR") => `Bearer ${await signAuthToken({ userId: operatorId, role })}`;
const patch = async (payload: object = body, role?: string, url = URL) =>
  request(app).patch(url).set("Authorization", await bearer(role)).send(payload);
const remove = async (role?: string, url = URL) =>
  request(app).delete(url).set("Authorization", await bearer(role));

beforeEach(() => {
  vi.resetAllMocks();
  // Order of findOne calls: the operator, then the slot.
  mocks.findOne.mockResolvedValueOnce(operator).mockResolvedValueOnce(slot);
  mocks.countDocuments.mockResolvedValue(0);
  mocks.findOneAndUpdate.mockResolvedValue({ ...slot, ...body });
  mocks.deleteOne.mockResolvedValue({ deletedCount: 1 });
});

describe("PATCH /api/v1/operator/slots/:slotId", () => {
  it("changes an own unbooked slot and keeps the fee", async () => {
    const response = await patch();

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: slotId, ...body, consultationFee: 500 });
    const [filter, update] = mocks.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ _id: slot._id, doctorId: slot.doctorId, status: "Available" });
    expect(Object.keys(update.$set).sort()).toEqual(
      ["consultationMode", "date", "endTime", "startTime", "updatedAt"],
    );
  });

  it("looks the slot up with the operator from the token (other operator's slot is 404)", async () => {
    mocks.findOne.mockReset().mockResolvedValueOnce(operator).mockResolvedValueOnce(null);
    const response = await patch();

    expect(response.status).toBe(404);
    expect(mocks.findOne.mock.calls[1][0]).toEqual({ _id: slot._id, doctorId: new ObjectId(operatorId) });
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("refuses a slot that is booked or has appointment history (409)", async () => {
    mocks.countDocuments.mockResolvedValueOnce(1);
    expect((await patch()).status).toBe(409);

    mocks.findOne.mockResolvedValueOnce(operator).mockResolvedValueOnce({ ...slot, status: "Booked" });
    expect((await patch()).status).toBe(409);
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("refuses a past time and an overlap (409)", async () => {
    expect((await patch({ ...body, date: "2020-01-01" })).status).toBe(409);

    mocks.findOne.mockResolvedValueOnce(operator).mockResolvedValueOnce(slot);
    // 1st count = bookings of this slot (none), 2nd = overlapping slots (one).
    mocks.countDocuments.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    const response = await patch();
    expect(response.status).toBe(409);
    expect(mocks.countDocuments.mock.calls.at(-1)![0]).toMatchObject({ _id: { $ne: slot._id } });
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("gives 409 when a patient books it at the same moment", async () => {
    mocks.findOneAndUpdate.mockResolvedValue(null);
    expect((await patch()).status).toBe(409);
  });

  it("rejects invalid input and extra fields (422)", async () => {
    for (const payload of [
      {},
      { ...body, endTime: "09:00" },
      { ...body, consultationFee: 1 },
      { ...body, doctorId: operatorId },
      { ...body, status: "Booked" },
      { ...body, date: { $gt: "" } },
    ]) {
      expect((await patch(payload)).status).toBe(422);
    }
    expect((await patch(body, "OPERATOR", "/api/v1/operator/slots/not-an-id")).status).toBe(422);
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/v1/operator/slots/:slotId", () => {
  it("removes an own unbooked slot", async () => {
    const response = await remove();

    expect(response.status).toBe(200);
    expect(mocks.deleteOne).toHaveBeenCalledWith({ _id: slot._id, doctorId: slot.doctorId, status: "Available" });
  });

  it("refuses a slot with an appointment (409)", async () => {
    mocks.countDocuments.mockResolvedValue(1);
    expect((await remove()).status).toBe(409);
    expect(mocks.deleteOne).not.toHaveBeenCalled();
  });

  it("gives 404 for a slot that is not the operator's", async () => {
    mocks.findOne.mockReset().mockResolvedValueOnce(operator).mockResolvedValueOnce(null);
    expect((await remove()).status).toBe(404);
    expect(mocks.deleteOne).not.toHaveBeenCalled();
  });
});

describe("slot edit and remove access", () => {
  it("rejects visitors (401) and other roles (403)", async () => {
    expect((await request(app).patch(URL).send(body)).status).toBe(401);
    expect((await request(app).delete(URL)).status).toBe(401);
    for (const role of ["PATIENT", "ADMIN"]) {
      expect((await patch(body, role)).status).toBe(403);
      expect((await remove(role)).status).toBe(403);
    }
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mocks.deleteOne).not.toHaveBeenCalled();
  });

  it("blocks a rejected operator (403)", async () => {
    mocks.findOne.mockReset().mockResolvedValueOnce({ ...operator, status: "REJECTED" });
    expect((await remove()).status).toBe(403);
  });
});

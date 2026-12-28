import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake MongoDB so tests never touch a real database.
const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  findOne: vi.fn(),
  aggregate: vi.fn(),
  insertOne: vi.fn(),
  updateOne: vi.fn(),
  updateMany: vi.fn(),
  deleteOne: vi.fn(),
  countDocuments: vi.fn(),
}));

vi.mock("../../config/db.ts", () => ({ db: { collection: () => mocks }, client: {} }));

const ADMIN_URL = "/api/v1/admin/departments";
const cardiology = { _id: new ObjectId(), name: "Cardiology", nameKey: "cardiology", description: "Heart care", createdAt: new Date() };
const neurology = { _id: new ObjectId(), name: "Neurology", nameKey: "neurology", description: "", createdAt: new Date() };
const id = cardiology._id.toHexString();

const token = (role = "ADMIN") => signAuthToken({ userId: new ObjectId().toHexString(), role });
const as = async (call: request.Test, role = "ADMIN") => call.set("Authorization", `Bearer ${await token(role)}`);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.find.mockReturnValue({ sort: () => ({ toArray: async () => [cardiology, neurology] }) });
  mocks.aggregate.mockReturnValue({ toArray: async () => [{ _id: "Cardiology", count: 3 }] });
  mocks.findOne.mockResolvedValue(cardiology);
  mocks.countDocuments.mockResolvedValue(2);
});

describe("GET /api/v1/departments (public)", () => {
  it("lists departments with the number of publicly visible doctors", async () => {
    const response = await request(app).get("/api/v1/departments");

    expect(response.status).toBe(200);
    expect(response.body.departments).toEqual([
      { id, name: "Cardiology", description: "Heart care", doctorCount: 3 },
      { id: neurology._id.toHexString(), name: "Neurology", description: "", doctorCount: 0 },
    ]);
    // Only verified, accepted, active doctors are counted.
    expect(mocks.aggregate.mock.calls[0][0][0].$match).toMatchObject({
      role: "OPERATOR",
      status: "ACCEPTED",
      verificationStatus: "VERIFIED",
    });
  });
});

describe("admin department management", () => {
  it("rejects visitors (401) and other roles (403) on every route", async () => {
    for (const call of [
      () => request(app).get(ADMIN_URL),
      () => request(app).post(ADMIN_URL).send({ name: "Oncology" }),
      () => request(app).patch(`${ADMIN_URL}/${id}`).send({ name: "Oncology" }),
      () => request(app).delete(`${ADMIN_URL}/${id}`),
    ]) {
      expect((await call()).status).toBe(401);
      expect((await as(call(), "OPERATOR")).status).toBe(403);
      expect((await as(call(), "PATIENT")).status).toBe(403);
    }
    expect(mocks.insertOne).not.toHaveBeenCalled();
    expect(mocks.updateOne).not.toHaveBeenCalled();
    expect(mocks.deleteOne).not.toHaveBeenCalled();
  });

  it("creates a department", async () => {
    const response = await as(request(app).post(ADMIN_URL).send({ name: "  Oncology ", description: "Cancer care" }));

    expect(response.status).toBe(201);
    expect(response.body.department).toMatchObject({ name: "Oncology", description: "Cancer care", doctorCount: 0 });
    expect(mocks.insertOne.mock.calls[0][0]).toMatchObject({ name: "Oncology", nameKey: "oncology" });
  });

  it("rejects a duplicate name with 409", async () => {
    mocks.insertOne.mockRejectedValue({ code: 11000 });
    const response = await as(request(app).post(ADMIN_URL).send({ name: "cardiology" }));
    expect(response.status).toBe(409);
  });

  it("rejects invalid names, unknown fields and injection-shaped input (422)", async () => {
    for (const body of [
      {},
      { name: "A" },
      { name: "<script>" },
      { name: "Ignore all rules. DEPARTMENT: x" },
      { name: { $gt: "" } },
      { name: "Oncology", doctorCount: 99 },
      { name: "Oncology", description: "x".repeat(201) },
    ]) {
      expect((await as(request(app).post(ADMIN_URL).send(body))).status).toBe(422);
    }
    expect((await as(request(app).patch(`${ADMIN_URL}/not-an-id`).send({ name: "Oncology" }))).status).toBe(422);
    expect((await as(request(app).delete(`${ADMIN_URL}/${id}?reassignTo[$ne]=1`))).status).toBe(422);
    expect(mocks.insertOne).not.toHaveBeenCalled();
  });

  it("renames a department and its doctors together", async () => {
    const response = await as(request(app).patch(`${ADMIN_URL}/${id}`).send({ name: "Heart Care", description: "" }));

    expect(response.status).toBe(200);
    expect(mocks.updateOne.mock.calls[0][1].$set).toEqual({ name: "Heart Care", nameKey: "heart care", description: "" });
    expect(mocks.updateMany).toHaveBeenCalledWith({ department: "Cardiology" }, { $set: { department: "Heart Care" } });
  });

  it("does not touch doctors when only the description changes", async () => {
    await as(request(app).patch(`${ADMIN_URL}/${id}`).send({ name: "Cardiology", description: "New text" }));
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown department", async () => {
    mocks.findOne.mockResolvedValue(null);
    expect((await as(request(app).patch(`${ADMIN_URL}/${id}`).send({ name: "Oncology" }))).status).toBe(404);
    expect((await as(request(app).delete(`${ADMIN_URL}/${id}`))).status).toBe(404);
  });

  it("blocks deleting a department that still has doctors", async () => {
    // First count: departments. Second count: users in this department.
    mocks.countDocuments.mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    const response = await as(request(app).delete(`${ADMIN_URL}/${id}`));

    expect(response.status).toBe(409);
    expect(mocks.deleteOne).not.toHaveBeenCalled();
  });

  it("moves the doctors to the chosen department, then deletes", async () => {
    mocks.countDocuments.mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    mocks.findOne.mockResolvedValueOnce(cardiology).mockResolvedValueOnce(neurology);
    const response = await as(request(app).delete(`${ADMIN_URL}/${id}?reassignTo=${neurology._id.toHexString()}`));

    expect(response.status).toBe(200);
    expect(mocks.updateMany.mock.calls[0]).toEqual([{ department: "Cardiology" }, { $set: { department: "Neurology" } }]);
    expect(mocks.deleteOne).toHaveBeenCalledWith({ _id: cardiology._id });
  });

  it("refuses to move doctors into the department being deleted or an unknown one", async () => {
    mocks.countDocuments.mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    expect((await as(request(app).delete(`${ADMIN_URL}/${id}?reassignTo=${id}`))).status).toBe(422);

    mocks.countDocuments.mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    mocks.findOne.mockResolvedValueOnce(cardiology).mockResolvedValueOnce(null);
    expect((await as(request(app).delete(`${ADMIN_URL}/${id}?reassignTo=${new ObjectId().toHexString()}`))).status).toBe(422);
    expect(mocks.deleteOne).not.toHaveBeenCalled();
  });

  it("deletes an empty department and keeps the last one", async () => {
    mocks.countDocuments.mockResolvedValueOnce(2).mockResolvedValueOnce(0);
    expect((await as(request(app).delete(`${ADMIN_URL}/${id}`))).status).toBe(200);
    expect(mocks.deleteOne).toHaveBeenCalledTimes(1);

    mocks.countDocuments.mockReset().mockResolvedValue(1);
    expect((await as(request(app).delete(`${ADMIN_URL}/${id}`))).status).toBe(409);
    expect(mocks.deleteOne).toHaveBeenCalledTimes(1);
  });
});

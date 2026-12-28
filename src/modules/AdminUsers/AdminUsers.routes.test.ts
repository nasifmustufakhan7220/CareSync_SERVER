import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake MongoDB so tests never touch a real database.
const mongo = vi.hoisted(() => ({
  findOne: vi.fn(),
  updateOne: vi.fn(),
  countDocuments: vi.fn(),
  find: vi.fn(),
  skip: vi.fn(),
  limit: vi.fn(),
  toArray: vi.fn(),
}));

vi.mock("../../config/db.ts", () => ({
  db: { collection: () => mongo },
  client: {},
}));

const adminId = "65c000000000000000000001";
const targetId = "65c000000000000000000002";
const BASE = "/api/v1/admin/users";
const updatedAt = "2026-12-28T00:00:00.000Z";

const pendingOperator = {
  _id: new ObjectId(targetId),
  name: "Dr. Example",
  email: "doctor@example.com",
  role: "OPERATOR",
  status: "PENDING",
  verificationStatus: "PENDING",
  department: "Cardiology",
  specialtyTitle: "Cardiologist",
  bmdcLicenseNumber: "BMDC-12345",
  consultationFeeBdt: 1500,
  clinicAffiliation: "Example Hospital",
  city: "Dhaka",
  updatedAt: new Date(updatedAt),
};
const approvedOperator = { ...pendingOperator, status: "ACCEPTED", verificationStatus: "VERIFIED" };
const patient = { _id: new ObjectId(targetId), name: "Rahim", email: "r@example.com", role: "PATIENT", updatedAt: new Date(updatedAt) };
const otherAdmin = { ...patient, role: "ADMIN" };

async function send(method: "get" | "patch", path: string, body?: object, role = "ADMIN") {
  const token = await signAuthToken({ userId: adminId, role });
  const call = request(app)[method](`${BASE}${path}`).set("Authorization", `Bearer ${token}`);
  return body ? call.send(body) : call;
}

// The $set part of the first database update.
const savedChanges = () => mongo.updateOne.mock.calls[0][1].$set;

beforeEach(() => {
  vi.clearAllMocks();
  mongo.find.mockReturnValue({
    sort: () => ({ skip: mongo.skip }),
  });
  mongo.skip.mockReturnValue({ limit: mongo.limit });
  mongo.limit.mockReturnValue({ toArray: mongo.toArray });
  mongo.toArray.mockResolvedValue([]);
  mongo.countDocuments.mockResolvedValue(1);
  mongo.updateOne.mockResolvedValue({ matchedCount: 1 });
  mongo.findOne.mockResolvedValue(pendingOperator);
});

describe("access control", () => {
  const routes = [
    ["get", "", undefined],
    ["get", `/${targetId}`, undefined],
    ["patch", `/${targetId}/verification`, { action: "APPROVE", updatedAt }],
    ["patch", `/${targetId}/account-status`, { accountStatus: "INACTIVE" }],
    ["patch", `/${targetId}/role`, { role: "ADMIN" }],
  ] as const;

  it.each(routes)("%s %s: 401 without a token, 403 for PATIENT and OPERATOR", async (method, path, body) => {
    expect((await request(app)[method](`${BASE}${path}`).send(body)).status).toBe(401);
    for (const role of ["PATIENT", "OPERATOR"]) {
      expect((await send(method, path, body, role)).status).toBe(403);
    }
    expect(mongo.findOne).not.toHaveBeenCalled();
    expect(mongo.find).not.toHaveBeenCalled();
    expect(mongo.updateOne).not.toHaveBeenCalled();
  });
});

describe("GET /admin/users", () => {
  it("lists users with separate statuses and no license number", async () => {
    mongo.toArray.mockResolvedValue([pendingOperator, patient]);
    const res = await send("get", "?page=2&limit=10");
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({
      role: "OPERATOR",
      status: "PENDING",
      verificationStatus: "PENDING",
      accountStatus: "ACTIVE",
    });
    expect(res.body.items[0]).not.toHaveProperty("bmdcLicenseNumber");
    expect(res.body.items[1]).toMatchObject({ role: "PATIENT", verificationStatus: null });
    expect(mongo.skip).toHaveBeenCalledWith(10);
  });

  it("filters pending applications to operators only", async () => {
    await send("get", "?verificationStatus=PENDING");
    expect(mongo.find.mock.calls[0][0]).toEqual({
      $and: [{ role: "OPERATOR" }, { verificationStatus: "PENDING" }],
    });
  });

  it.each(["?role=DOCTOR", "?role[$ne]=ADMIN", "?page=0", "?extra=1"])("rejects %s with 422", async (query) => {
    expect((await send("get", query)).status).toBe(422);
    expect(mongo.find).not.toHaveBeenCalled();
  });
});

describe("GET /admin/users/:userId", () => {
  it("returns doctor information and allowed actions", async () => {
    const res = await send("get", `/${targetId}`);
    expect(res.status).toBe(200);
    expect(res.body.operatorProfile).toMatchObject({ bmdcLicenseNumber: "BMDC-12345", missingFields: [] });
    expect(res.body.permissions).toEqual({
      canApprove: true,
      canRejectOrCancel: true,
      canRemoveBadge: false,
      canActivate: false,
      canDeactivate: false,
      canChangeRole: true,
    });
  });

  it("offers only the role change for a patient", async () => {
    mongo.findOne.mockResolvedValue(patient);
    const res = await send("get", `/${targetId}`);
    expect(res.body.operatorProfile).toBeNull();
    expect(res.body.permissions).toEqual({
      canApprove: false,
      canRejectOrCancel: false,
      canRemoveBadge: false,
      canActivate: false,
      canDeactivate: false,
      canChangeRole: true,
    });
  });

  it("returns 422 for a bad ID and 404 for an unknown user", async () => {
    expect((await send("get", "/bad")).status).toBe(422);
    mongo.findOne.mockResolvedValue(null);
    expect((await send("get", `/${targetId}`)).status).toBe(404);
  });
});

describe("PATCH verification", () => {
  it.each([
    ["APPROVE", "VERIFIED", "ACCEPTED"],
    ["REJECT", "REJECTED", "REJECTED"],
    ["CANCEL", "CANCELLED", "CANCELLED"],
  ])("%s sets %s + %s in one update of a pending application", async (action, verificationStatus, status) => {
    expect((await send("patch", `/${targetId}/verification`, { action, updatedAt })).status).toBe(200);
    expect(mongo.updateOne).toHaveBeenCalledOnce();
    expect(mongo.updateOne.mock.calls[0][0]).toMatchObject({ status: "PENDING", verificationStatus: "PENDING" });
    expect(savedChanges()).toEqual({ verificationStatus, status, updatedAt: expect.any(Date) });
  });

  it("does not approve an incomplete profile, but can reject it", async () => {
    mongo.findOne.mockResolvedValue({ ...pendingOperator, bmdcLicenseNumber: "", consultationFeeBdt: 0 });
    const res = await send("patch", `/${targetId}/verification`, { action: "APPROVE", updatedAt });
    expect(res.status).toBe(409);
    expect(res.body.message).toContain("bmdcLicenseNumber, consultationFeeBdt");
    expect(mongo.updateOne).not.toHaveBeenCalled();
    expect((await send("patch", `/${targetId}/verification`, { action: "REJECT", updatedAt })).status).toBe(200);
  });

  it.each([
    ["an approved operator", approvedOperator],
    ["a rejected operator", { ...pendingOperator, status: "REJECTED", verificationStatus: "REJECTED" }],
    ["a patient", patient],
  ])("returns 409 for %s", async (_label, user) => {
    mongo.findOne.mockResolvedValue(user);
    expect((await send("patch", `/${targetId}/verification`, { action: "APPROVE", updatedAt })).status).toBe(409);
    expect(mongo.updateOne).not.toHaveBeenCalled();
  });

  it("REVOKE takes the badge from an approved doctor and makes the application pending again", async () => {
    mongo.findOne.mockResolvedValue(approvedOperator);
    const res = await send("patch", `/${targetId}/verification`, { action: "REVOKE", updatedAt });
    expect(res.status).toBe(200);
    expect(mongo.updateOne).toHaveBeenCalledOnce();
    // Only a doctor who is approved right now matches the update.
    expect(mongo.updateOne.mock.calls[0][0]).toMatchObject({ role: "OPERATOR", status: "ACCEPTED", verificationStatus: "VERIFIED" });
    expect(savedChanges()).toEqual({ verificationStatus: "PENDING", status: "PENDING", updatedAt: expect.any(Date) });
  });

  it("offers the badge removal only for an approved doctor", async () => {
    mongo.findOne.mockResolvedValue(approvedOperator);
    const res = await send("get", `/${targetId}`);
    expect(res.body.permissions).toMatchObject({ canRemoveBadge: true, canApprove: false, canRejectOrCancel: false });
  });

  it.each([
    ["a pending operator", pendingOperator],
    ["a rejected operator", { ...pendingOperator, status: "REJECTED", verificationStatus: "REJECTED" }],
    ["a patient", patient],
  ])("REVOKE returns 409 for %s", async (_label, user) => {
    mongo.findOne.mockResolvedValue(user);
    expect((await send("patch", `/${targetId}/verification`, { action: "REVOKE", updatedAt })).status).toBe(409);
    expect(mongo.updateOne).not.toHaveBeenCalled();
  });

  it("REVOKE is admin-only", async () => {
    mongo.findOne.mockResolvedValue(approvedOperator);
    for (const role of ["OPERATOR", "PATIENT"]) {
      expect((await send("patch", `/${targetId}/verification`, { action: "REVOKE", updatedAt }, role)).status).toBe(403);
    }
    expect(mongo.updateOne).not.toHaveBeenCalled();
  });

  it("returns 409 when another admin decided first", async () => {
    mongo.updateOne.mockResolvedValue({ matchedCount: 0 });
    expect((await send("patch", `/${targetId}/verification`, { action: "APPROVE", updatedAt })).status).toBe(409);
  });

  it("returns 409 when the doctor changed the profile after the admin opened it", async () => {
    const body = { action: "APPROVE", updatedAt: "2026-12-27T00:00:00.000Z" };
    expect((await send("patch", `/${targetId}/verification`, body)).status).toBe(409);
    expect(mongo.updateOne).not.toHaveBeenCalled();
  });

  it("rejects unknown actions and extra fields with 422", async () => {
    for (const body of [{ action: "VERIFY", updatedAt }, { action: "APPROVE", updatedAt, status: "ACCEPTED" }, { action: "APPROVE" }]) {
      expect((await send("patch", `/${targetId}/verification`, body)).status).toBe(422);
    }
  });
});

describe("PATCH account-status", () => {
  it.each([
    ["INACTIVE", approvedOperator],
    ["ACTIVE", { ...approvedOperator, accountStatus: "INACTIVE" }],
  ])("sets %s without touching the verification fields", async (accountStatus, user) => {
    mongo.findOne.mockResolvedValue(user);
    expect((await send("patch", `/${targetId}/account-status`, { accountStatus })).status).toBe(200);
    expect(savedChanges()).toEqual({ accountStatus, updatedAt: expect.any(Date) });
  });

  it.each([
    ["a pending operator", pendingOperator, "INACTIVE"],
    ["a patient", patient, "INACTIVE"],
    ["an already active account", approvedOperator, "ACTIVE"],
    ["an already inactive account", { ...approvedOperator, accountStatus: "INACTIVE" }, "INACTIVE"],
  ])("returns 409 for %s", async (_label, user, accountStatus) => {
    mongo.findOne.mockResolvedValue(user);
    expect((await send("patch", `/${targetId}/account-status`, { accountStatus })).status).toBe(409);
    expect(mongo.updateOne).not.toHaveBeenCalled();
  });
});

describe("PATCH role", () => {
  it("makes a patient a pending operator with empty doctor fields", async () => {
    mongo.findOne.mockResolvedValue(patient);
    expect((await send("patch", `/${targetId}/role`, { role: "OPERATOR" })).status).toBe(200);
    expect(savedChanges()).toMatchObject({
      role: "OPERATOR",
      status: "PENDING",
      verificationStatus: "PENDING",
      department: "",
      consultationFeeBdt: 0,
    });
  });

  it("keeps old doctor data but resets approval when a user becomes an operator again", async () => {
    mongo.findOne.mockResolvedValue({ ...approvedOperator, role: "PATIENT" });
    await send("patch", `/${targetId}/role`, { role: "OPERATOR" });
    expect(savedChanges()).toMatchObject({ status: "PENDING", verificationStatus: "PENDING" });
    expect(savedChanges()).not.toHaveProperty("department");
  });

  it("changes only the role in other cases", async () => {
    await send("patch", `/${targetId}/role`, { role: "PATIENT" });
    expect(savedChanges()).toEqual({ role: "PATIENT", updatedAt: expect.any(Date) });
  });

  it("never lets an admin change their own role", async () => {
    expect((await send("patch", `/${adminId.toUpperCase()}/role`, { role: "PATIENT" })).status).toBe(403);
    expect(mongo.updateOne).not.toHaveBeenCalled();
  });

  it("protects the last active admin", async () => {
    mongo.findOne.mockResolvedValue(otherAdmin);
    mongo.countDocuments.mockResolvedValue(0);
    expect((await send("patch", `/${targetId}/role`, { role: "PATIENT" })).status).toBe(409);
    expect(mongo.updateOne).not.toHaveBeenCalled();
  });

  it("restores the admin role when a simultaneous change removed every other admin", async () => {
    mongo.findOne.mockResolvedValue(otherAdmin);
    mongo.countDocuments.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    expect((await send("patch", `/${targetId}/role`, { role: "PATIENT" })).status).toBe(409);
    expect(mongo.updateOne.mock.calls[1][1]).toEqual({ $set: { role: "ADMIN" } });
  });

  it("rejects the same role with 409 and invalid roles or extra fields with 422", async () => {
    expect((await send("patch", `/${targetId}/role`, { role: "OPERATOR" })).status).toBe(409);
    for (const body of [{ role: "DOCTOR" }, { role: { $ne: "x" } }, { role: "ADMIN", userId: adminId }]) {
      expect((await send("patch", `/${targetId}/role`, body)).status).toBe(422);
    }
  });
});

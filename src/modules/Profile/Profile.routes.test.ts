import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

const mongo = vi.hoisted(() => ({ findOne: vi.fn(), updateOne: vi.fn() }));
vi.mock("../../config/db.ts", () => ({ db: { collection: () => mongo }, client: {} }));

const userId = "65d000000000000000000001";
const URL = "/api/v1/profile";
const doctor = {
  department: "Cardiology",
  specialtyTitle: "Cardiologist",
  bmdcLicenseNumber: "BMDC-12345",
  consultationFeeBdt: 1500,
  clinicAffiliation: "Example Hospital",
  city: "Dhaka",
};
const googlePhoto = "https://lh3.googleusercontent.com/a.jpg";
const patient = { _id: new ObjectId(userId), name: "Rahim", email: "r@example.com", role: "PATIENT", image: googlePhoto };
const approved = { ...patient, ...doctor, role: "OPERATOR", status: "ACCEPTED", verificationStatus: "VERIFIED" };
const body = { name: "Rahim Uddin", phone: "+8801712345678", bio: "Hello", image: null };

async function patch(payload: object, role = "PATIENT") {
  const token = await signAuthToken({ userId, role });
  return request(app).patch(URL).set("Authorization", `Bearer ${token}`).send(payload);
}
const saved = () => mongo.updateOne.mock.calls[0][1].$set;

beforeEach(() => {
  vi.clearAllMocks();
  mongo.findOne.mockResolvedValue(patient);
  mongo.updateOne.mockResolvedValue({ matchedCount: 1 });
});

describe("profile", () => {
  it("needs a token", async () => {
    expect((await request(app).get(URL)).status).toBe(401);
    expect((await request(app).patch(URL).send(body)).status).toBe(401);
    expect(mongo.findOne).not.toHaveBeenCalled();
  });

  it("returns the caller's own profile", async () => {
    const token = await signAuthToken({ userId, role: "PATIENT" });
    const res = await request(app).get(URL).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      name: "Rahim", email: "r@example.com", role: "PATIENT", phone: "", bio: "",
      image: googlePhoto, doctor: null, applicationStatus: null, licenseDocument: null,
    });
    expect(mongo.findOne.mock.calls[0][0]).toEqual({ _id: new ObjectId(userId) });
  });

  it("saves a patient profile and normalizes the phone", async () => {
    expect((await patch(body)).status).toBe(200);
    expect(saved()).toEqual({
      name: "Rahim Uddin", phone: "01712345678", bio: "Hello", image: null, updatedAt: expect.any(Date),
    });
  });

  it.each([
    ["missing phone", { ...body, phone: undefined }],
    ["empty phone", { ...body, phone: "" }],
    ["foreign phone", { ...body, phone: "+14155552671" }],
    ["long bio", { ...body, bio: "a".repeat(501) }],
    ["empty name", { ...body, name: " " }],
    ["http photo", { ...body, image: "http://i.ibb.co/a.jpg" }],
    ["photo from another site", { ...body, image: "https://evil.example.com/a.jpg" }],
    ["email change", { ...body, email: "x@example.com" }],
    ["role change", { ...body, role: "ADMIN" }],
    ["status change", { ...body, status: "ACCEPTED" }],
    ["query object", { ...body, name: { $gt: "" } }],
    ["doctor data from a patient", { ...body, doctor }],
  ])("rejects %s with 422", async (_label, payload) => {
    expect((await patch(payload)).status).toBe(422);
    expect(mongo.updateOne).not.toHaveBeenCalled();
  });

  it("accepts an ImgBB photo and the already saved photo", async () => {
    expect((await patch({ ...body, image: "https://i.ibb.co/x/a.jpg" })).status).toBe(200);
    expect((await patch({ ...body, image: googlePhoto })).status).toBe(200);
  });
});

describe("doctor profile", () => {
  it("keeps the approval when only fee, clinic or city change", async () => {
    mongo.findOne.mockResolvedValue(approved);
    const res = await patch({ ...body, doctor: { ...doctor, consultationFeeBdt: 2000, city: "Sylhet" } }, "OPERATOR");
    expect(res.status).toBe(200);
    expect(saved()).toMatchObject({ consultationFeeBdt: 2000, city: "Sylhet" });
    expect(saved()).not.toHaveProperty("status");
  });

  it.each([
    ["bmdcLicenseNumber", "BMDC-99999"],
    ["department", "Neurology"],
    ["specialtyTitle", "Neurologist"],
  ])("sends an approved doctor back to review when %s changes", async (field, value) => {
    mongo.findOne.mockResolvedValue(approved);
    await patch({ ...body, doctor: { ...doctor, [field]: value } }, "OPERATOR");
    expect(saved()).toMatchObject({ [field]: value, status: "PENDING", verificationStatus: "PENDING" });
  });

  it.each(["REJECTED", "CANCELLED"])("applies again when a %s doctor saves", async (status) => {
    mongo.findOne.mockResolvedValue({ ...approved, status, verificationStatus: status });
    await patch({ ...body, doctor }, "OPERATOR");
    expect(saved()).toMatchObject({ status: "PENDING", verificationStatus: "PENDING" });
    expect(mongo.updateOne.mock.calls[0][0]).toMatchObject({ role: "OPERATOR", status, verificationStatus: status });
  });

  it("requires complete doctor information", async () => {
    mongo.findOne.mockResolvedValue(approved);
    expect((await patch(body, "OPERATOR")).status).toBe(422);
    expect((await patch({ ...body, doctor: { ...doctor, city: "" } }, "OPERATOR")).status).toBe(422);
    expect(mongo.updateOne).not.toHaveBeenCalled();
  });

  it("returns 409 when an admin decided in the meantime", async () => {
    mongo.findOne.mockResolvedValue(approved);
    mongo.updateOne.mockResolvedValue({ matchedCount: 0 });
    expect((await patch({ ...body, doctor }, "OPERATOR")).status).toBe(409);
  });
});

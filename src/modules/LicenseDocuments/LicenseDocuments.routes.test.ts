import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

const mongo = vi.hoisted(() => ({ findOne: vi.fn(), updateOne: vi.fn() }));
vi.mock("../../config/db.ts", () => ({ db: { collection: () => mongo }, client: {} }));

// GridFS is replaced by three fake functions.
const storage = vi.hoisted(() => ({
  saveLicenseFile: vi.fn(),
  readLicenseFile: vi.fn(),
  deleteLicenseFile: vi.fn(),
}));
vi.mock("./LicenseDocuments.storage.ts", () => storage);

// A new user for every test, so the per-user upload limit never affects other tests.
let userId = "";
let pending: { _id: ObjectId; role: string; status: string; verificationStatus: string };
let approved: typeof pending;
const URL = "/api/v1/profile/license-document";
const adminUrl = () => `/api/v1/admin/users/${userId}/license-document`;
const pdf = Buffer.from("%PDF-1.7 test file");
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("data")]);
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("data")]);
const oldFileId = new ObjectId();
const newFileId = new ObjectId();
const stored = { fileId: oldFileId, contentType: "application/pdf", size: pdf.length, uploadedAt: new Date("2026-12-29T05:00:00Z") };

const bearer = async (role = "OPERATOR") => `Bearer ${await signAuthToken({ userId, role })}`;
const put = async (bytes: Buffer, type = "application/pdf", role?: string) =>
  request(app).put(URL).set("Authorization", await bearer(role)).set("Content-Type", type).send(bytes);
const saved = () => mongo.updateOne.mock.calls[0][1].$set;

beforeEach(() => {
  vi.resetAllMocks();
  userId = new ObjectId().toHexString();
  pending = { _id: new ObjectId(userId), role: "OPERATOR", status: "PENDING", verificationStatus: "PENDING" };
  approved = { ...pending, status: "ACCEPTED", verificationStatus: "VERIFIED" };
  mongo.findOne.mockResolvedValue(pending);
  mongo.updateOne.mockResolvedValue({ matchedCount: 1 });
  storage.saveLicenseFile.mockResolvedValue(newFileId);
  storage.readLicenseFile.mockResolvedValue(pdf);
});

describe("PUT /api/v1/profile/license-document", () => {
  it("stores a PDF for a pending operator without changing the status", async () => {
    const response = await put(pdf);

    expect(response.status).toBe(200);
    expect(response.body.licenseDocument).toMatchObject({ contentType: "application/pdf", size: pdf.length });
    expect(JSON.stringify(response.body)).not.toContain(newFileId.toHexString());
    // The server chooses the stored file name.
    expect(storage.saveLicenseFile.mock.calls[0][0]).toBe(`license-${userId}.pdf`);
    expect(saved().licenseDocument).toMatchObject({ fileId: newFileId, contentType: "application/pdf" });
    expect(saved().status).toBeUndefined();
    expect(mongo.updateOne.mock.calls[0][0]).toMatchObject({ role: "OPERATOR", status: "PENDING" });
  });

  it("accepts PNG and JPG", async () => {
    expect((await put(png, "image/png")).status).toBe(200);
    expect((await put(jpg, "image/jpeg")).status).toBe(200);
  });

  it("sends an approved doctor back to review and removes the old file", async () => {
    mongo.findOne.mockResolvedValue({ ...approved, licenseDocument: stored });
    expect((await put(pdf)).status).toBe(200);

    expect(saved()).toMatchObject({ status: "PENDING", verificationStatus: "PENDING" });
    expect(storage.deleteLicenseFile).toHaveBeenCalledWith(oldFileId);
  });

  it("lets a rejected doctor apply again by uploading", async () => {
    mongo.findOne.mockResolvedValue({ ...pending, status: "REJECTED", verificationStatus: "REJECTED" });
    expect((await put(pdf)).status).toBe(200);
    expect(saved()).toMatchObject({ status: "PENDING", verificationStatus: "PENDING" });
  });

  it("rejects a file whose content does not match its type (422)", async () => {
    for (const [bytes, type] of [
      [Buffer.from("<script>alert(1)</script>"), "application/pdf"],
      [Buffer.from("MZ executable"), "image/png"],
      [pdf, "image/png"],
      [png, "application/pdf"],
    ] as const) {
      expect((await put(bytes, type)).status).toBe(422);
    }
    expect(storage.saveLicenseFile).not.toHaveBeenCalled();
  });

  it("rejects other content types (415) and files over 4 MB (413)", async () => {
    expect((await put(Buffer.from("hello"), "text/plain")).status).toBe(415);
    expect((await put(Buffer.from("<svg/>"), "image/svg+xml")).status).toBe(415);
    const json = await request(app).put(URL).set("Authorization", await bearer()).send({ file: "x" });
    expect(json.status).toBe(415);

    const big = Buffer.concat([pdf, Buffer.alloc(4 * 1024 * 1024)]);
    expect((await put(big)).status).toBe(413);
    expect(storage.saveLicenseFile).not.toHaveBeenCalled();
  });

  it("deletes the new file when the account changed in the meantime (409)", async () => {
    mongo.updateOne.mockResolvedValue({ matchedCount: 0 });
    expect((await put(pdf)).status).toBe(409);
    expect(storage.deleteLicenseFile).toHaveBeenCalledWith(newFileId);
  });

  it("rejects visitors (401) and other roles (403)", async () => {
    expect((await request(app).put(URL).set("Content-Type", "application/pdf").send(pdf)).status).toBe(401);
    for (const role of ["PATIENT", "ADMIN"]) {
      expect((await put(pdf, "application/pdf", role)).status).toBe(403);
    }
    expect(storage.saveLicenseFile).not.toHaveBeenCalled();
  });
});

describe("GET and DELETE /api/v1/profile/license-document", () => {
  it("returns the operator's own file, private and not cached", async () => {
    mongo.findOne.mockResolvedValue({ ...pending, licenseDocument: stored });
    const response = await request(app).get(URL).set("Authorization", await bearer());

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("application/pdf");
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["content-disposition"]).toBe('inline; filename="license-document.pdf"');
    expect(Buffer.from(response.body).equals(pdf)).toBe(true);
    // Only the caller's own ID from the token is used.
    expect(mongo.findOne.mock.calls.at(-1)![0]).toEqual({ _id: new ObjectId(userId) });
  });

  it("gives 404 when nothing was uploaded", async () => {
    expect((await request(app).get(URL).set("Authorization", await bearer())).status).toBe(404);
    expect((await request(app).delete(URL).set("Authorization", await bearer())).status).toBe(404);
  });

  it("removes the file; an approved doctor goes back to review", async () => {
    mongo.findOne.mockResolvedValue({ ...approved, licenseDocument: stored });
    const response = await request(app).delete(URL).set("Authorization", await bearer());

    expect(response.status).toBe(200);
    expect(saved()).toMatchObject({ licenseDocument: null, status: "PENDING", verificationStatus: "PENDING" });
    expect(storage.deleteLicenseFile).toHaveBeenCalledWith(oldFileId);
  });
});

describe("GET /api/v1/admin/users/:userId/license-document", () => {
  const get = async (role: string, url = adminUrl()) =>
    request(app).get(url).set("Authorization", await bearer(role));

  it("lets an admin read an operator's file", async () => {
    mongo.findOne.mockResolvedValue({ ...pending, licenseDocument: stored });
    const response = await get("ADMIN");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("application/pdf");
    expect(storage.readLicenseFile).toHaveBeenCalledWith(oldFileId);
  });

  it("blocks visitors (401), patients and other operators (403)", async () => {
    expect((await request(app).get(adminUrl())).status).toBe(401);
    mongo.findOne.mockResolvedValue({ ...pending, licenseDocument: stored });
    for (const role of ["PATIENT", "OPERATOR"]) {
      expect((await get(role)).status).toBe(403);
    }
    expect(storage.readLicenseFile).not.toHaveBeenCalled();
  });

  it("gives 404 for a user without a document and 422 for a bad ID", async () => {
    expect((await get("ADMIN")).status).toBe(404);
    expect((await get("ADMIN", "/api/v1/admin/users/abc/license-document")).status).toBe(422);
  });
});

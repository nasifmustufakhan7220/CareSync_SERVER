import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake MongoDB so tests never touch a real database.
const mocks = vi.hoisted(() => ({
  findOne: vi.fn(),
  insertOne: vi.fn(),
  find: vi.fn(),
  countDocuments: vi.fn(),
  findOneAndUpdate: vi.fn(),
}));

vi.mock("../../config/db.ts", () => ({ db: { collection: () => mocks }, client: {} }));

const URL = "/api/v1/support-tickets";
const ADMIN_URL = "/api/v1/admin/support-tickets";
const userId = "65c000000000000000000001";
const body = { subject: "Payment problem", message: "I paid but my appointment is still pending." };
const stored = {
  _id: new ObjectId(),
  userId: new ObjectId(userId),
  name: "Rahim",
  email: "rahim@example.com",
  role: "PATIENT",
  ...body,
  status: "Open",
  createdAt: new Date("2026-12-29T05:00:00Z"),
  resolvedAt: null,
};
const ticketId = stored._id.toHexString();

const bearer = async (role: string, id = userId) => `Bearer ${await signAuthToken({ userId: id, role })}`;
// A new user ID per call, so the per-user rate limit never affects other tests.
const post = async (payload: object, role = "PATIENT", id = new ObjectId().toHexString()) =>
  request(app).post(URL).set("Authorization", await bearer(role, id)).send(payload);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findOne.mockResolvedValue({ name: "Rahim", email: "rahim@example.com", role: "PATIENT" });
  mocks.find.mockReturnValue({ sort: () => ({ skip: () => ({ limit: () => ({ toArray: async () => [stored] }) }) }) });
  mocks.countDocuments.mockResolvedValue(1);
});

describe("POST /api/v1/support-tickets", () => {
  it("saves an Open ticket with the sender taken from the account", async () => {
    const response = await post(body, "PATIENT", userId);

    expect(response.status).toBe(201);
    expect(mocks.insertOne.mock.calls[0][0]).toMatchObject({
      userId: new ObjectId(userId),
      name: "Rahim",
      email: "rahim@example.com",
      role: "PATIENT",
      subject: "Payment problem",
      status: "Open",
      resolvedAt: null,
    });
  });

  it("accepts every signed-in role", async () => {
    for (const role of ["PATIENT", "OPERATOR", "ADMIN"]) {
      expect((await post(body, role)).status).toBe(201);
    }
  });

  it("rejects visitors with 401", async () => {
    expect((await request(app).post(URL).send(body)).status).toBe(401);
    expect(mocks.insertOne).not.toHaveBeenCalled();
  });

  it("rejects invalid input, a forged sender and injection-shaped values (422)", async () => {
    for (const payload of [
      {},
      { subject: "Hi", message: body.message },
      { subject: body.subject, message: "short" },
      { ...body, name: "Someone Else" },
      { ...body, email: "other@example.com" },
      { ...body, status: "Resolved" },
      { ...body, userId: new ObjectId().toHexString() },
      { subject: { $gt: "" }, message: body.message },
      { subject: body.subject, message: "x".repeat(2001) },
    ]) {
      expect((await post(payload)).status).toBe(422);
    }
    expect(mocks.insertOne).not.toHaveBeenCalled();
  });

  it("limits one user to 5 tickets in 10 minutes", async () => {
    const sender = new ObjectId().toHexString();
    for (let count = 0; count < 5; count++) {
      expect((await post(body, "PATIENT", sender)).status).toBe(201);
    }
    expect((await post(body, "PATIENT", sender)).status).toBe(429);
    // Another user is not affected.
    expect((await post(body)).status).toBe(201);
  });
});

describe("admin support tickets", () => {
  const get = async (query = "", role = "ADMIN") =>
    request(app).get(ADMIN_URL + query).set("Authorization", await bearer(role));
  const resolve = async (id = ticketId, role = "ADMIN") =>
    request(app).patch(`${ADMIN_URL}/${id}/resolve`).set("Authorization", await bearer(role));

  it("lists tickets newest first with totals and paging", async () => {
    const response = await get();

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ summary: { open: 1, resolved: 1 }, total: 1, page: 1, limit: 20, totalPages: 1 });
    expect(response.body.tickets[0]).toEqual({
      id: ticketId,
      name: "Rahim",
      email: "rahim@example.com",
      role: "PATIENT",
      ...body,
      status: "Open",
      createdAt: "2026-12-29T05:00:00.000Z",
      resolvedAt: null,
    });
    expect(mocks.find).toHaveBeenCalledWith({});
  });

  it("filters by status and rejects unknown query values (422)", async () => {
    await get("?status=Resolved&page=2&limit=500");
    expect(mocks.find).toHaveBeenCalledWith({ status: "Resolved" });

    for (const query of ["?status=Closed", "?status[$ne]=Open", "?page=0", "?sort=name"]) {
      expect((await get(query)).status).toBe(422);
    }
  });

  it("marks an Open ticket Resolved", async () => {
    mocks.findOneAndUpdate.mockResolvedValue({ ...stored, status: "Resolved", resolvedAt: new Date() });
    const response = await resolve();

    expect(response.status).toBe(200);
    expect(response.body.ticket.status).toBe("Resolved");
    expect(mocks.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: stored._id, status: "Open" });
  });

  it("returns 409 for an already resolved ticket and 404 for an unknown one", async () => {
    mocks.findOneAndUpdate.mockResolvedValue(null);
    expect((await resolve()).status).toBe(409);

    mocks.findOne.mockResolvedValue(null);
    expect((await resolve()).status).toBe(404);
    expect((await resolve("not-an-id")).status).toBe(422);
  });

  it("rejects visitors (401) and other roles (403)", async () => {
    expect((await request(app).get(ADMIN_URL)).status).toBe(401);
    expect((await request(app).patch(`${ADMIN_URL}/${ticketId}/resolve`)).status).toBe(401);
    for (const role of ["PATIENT", "OPERATOR"]) {
      expect((await get("", role)).status).toBe(403);
      expect((await resolve(ticketId, role)).status).toBe(403);
    }
    expect(mocks.find).not.toHaveBeenCalled();
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

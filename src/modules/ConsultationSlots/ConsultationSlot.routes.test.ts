import { ObjectId } from "mongodb";
import request from "supertest";
import { SignJWT } from "jose";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { env } from "../../config/env.ts";
import { signAuthToken } from "../../middleware/auth.ts";

const mongoMocks = vi.hoisted(() => ({
  collection: vi.fn(),
  findOne: vi.fn(),
  countDocuments: vi.fn(),
  insertOne: vi.fn(),
  createIndex: vi.fn(),
  find: vi.fn(),
  toArray: vi.fn(),
}));

vi.mock("../../config/db.ts", () => ({
  db: { collection: mongoMocks.collection },
  client: {},
}));

const operatorId = new ObjectId("65a000000000000000000001");
const futureDate = "2099-01-15";
const validBody = {
  date: futureDate,
  startTime: "10:00",
  endTime: "11:00",
  consultationMode: "IN_PERSON",
};

function operatorToken(id = operatorId.toHexString()) {
  return signAuthToken({ userId: id, role: "OPERATOR" });
}

async function expiredOperatorToken() {
  const secret = new TextEncoder().encode(env.BETTER_AUTH_SECRET);
  const pastExpiration = Math.floor(Date.now() / 1000) - 60;
  return new SignJWT({ userId: operatorId.toHexString(), role: "OPERATOR" })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime(pastExpiration)
    .sign(secret);
}

beforeEach(() => {
  vi.clearAllMocks();

  mongoMocks.collection.mockImplementation((name: string) => {
    if (name === "user") {
      return { findOne: mongoMocks.findOne };
    }

    return {
      findOne: mongoMocks.findOne,
      countDocuments: mongoMocks.countDocuments,
      insertOne: mongoMocks.insertOne,
      createIndex: mongoMocks.createIndex,
      find: mongoMocks.find,
    };
  });

  mongoMocks.find.mockReturnValue({ toArray: mongoMocks.toArray });

  mongoMocks.findOne.mockResolvedValue({
    _id: operatorId,
    name: "Dr. Example",
    clinicAffiliation: "Example Hospital",
    consultationFeeBdt: 1500,
    status: "ACCEPTED",
    email: "private@example.com",
    password: "private-hash",
  });
  mongoMocks.countDocuments.mockResolvedValue(0);
  mongoMocks.insertOne.mockResolvedValue({ acknowledged: true });
  mongoMocks.toArray.mockResolvedValue([]);
});

describe("POST /api/v1/operator/slots", () => {
  it("creates a slot with server-derived doctor, clinic, operator and default status", async () => {
    const token = await operatorToken();
    const response = await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .send(validBody)
      .expect(201);

    expect(mongoMocks.collection).toHaveBeenCalledWith("user");
    expect(mongoMocks.collection).toHaveBeenCalledWith("consultationSlots");
    expect(mongoMocks.findOne).toHaveBeenCalledWith(
      { _id: operatorId, role: "OPERATOR" },
      { projection: { _id: 1, name: 1, clinicAffiliation: 1, consultationFeeBdt: 1, status: 1 } },
    );
    expect(mongoMocks.countDocuments).toHaveBeenCalledWith(
      {
        doctorId: operatorId,
        date: futureDate,
        startTime: { $lt: "11:00" },
        endTime: { $gt: "10:00" },
      },
      { limit: 1 },
    );

    const inserted = mongoMocks.insertOne.mock.calls[0][0];
    expect(inserted).toMatchObject({
      doctorId: operatorId,
      doctorName: "Dr. Example",
      clinicAffiliation: "Example Hospital",
      date: futureDate,
      startTime: "10:00",
      endTime: "11:00",
      consultationFee: 1500,
      consultationMode: "IN_PERSON",
      createdBy: { operatorId },
      status: "Available",
    });
    expect(inserted._id).toBeInstanceOf(ObjectId);
    expect(inserted.createdAt).toBeInstanceOf(Date);
    expect(inserted.updatedAt).toBeInstanceOf(Date);

    expect(response.body).toEqual({
      id: inserted._id.toString(),
      doctorId: operatorId.toHexString(),
      doctorName: "Dr. Example",
      clinicAffiliation: "Example Hospital",
      date: futureDate,
      startTime: "10:00",
      endTime: "11:00",
      consultationFee: 1500,
      consultationMode: "IN_PERSON",
      createdBy: { operatorId: operatorId.toHexString() },
      status: "Available",
      createdAt: inserted.createdAt.toISOString(),
      updatedAt: inserted.updatedAt.toISOString(),
    });
    expect(response.body).not.toHaveProperty("email");
    expect(response.body).not.toHaveProperty("password");
  });

  it("identifies the operator from the verified JWT userId", async () => {
    const secondOperatorId = new ObjectId("65a000000000000000000009");
    mongoMocks.findOne.mockResolvedValue({
      _id: secondOperatorId,
      name: "Dr. Second",
      clinicAffiliation: "Second Clinic",
      consultationFeeBdt: 1500,
      status: "ACCEPTED",
    });

    const token = await operatorToken(secondOperatorId.toHexString());
    await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .send({ ...validBody, consultationMode: "ONLINE" })
      .expect(201);

    expect(mongoMocks.findOne).toHaveBeenCalledWith(
      { _id: secondOperatorId, role: "OPERATOR" },
      expect.any(Object),
    );
    expect(mongoMocks.insertOne.mock.calls[0][0]).toMatchObject({
      doctorId: secondOperatorId,
      doctorName: "Dr. Second",
      clinicAffiliation: "Second Clinic",
      createdBy: { operatorId: secondOperatorId },
      consultationMode: "ONLINE",
    });
  });

  it("ignores client-supplied identity, clinic and status fields", async () => {
    const token = await operatorToken();
    const response = await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .send({
        ...validBody,
        doctorId: "65a000000000000000000002",
        doctorName: "Dr. Hacker",
        clinicAffiliation: "Fake Clinic",
        operatorId: "65a000000000000000000003",
        createdBy: { operatorId: "65a000000000000000000003" },
        role: "ADMIN",
        status: "Booked",
      })
      .expect(422);

    expect(response.body.message).toBe("Validation failed");
    expect(response.body.issues).toBeInstanceOf(Array);
    expect(mongoMocks.findOne).not.toHaveBeenCalled();
    expect(mongoMocks.insertOne).not.toHaveBeenCalled();
  });

  it("rejects PATIENT, ADMIN and DOCTOR roles", async () => {
    for (const role of ["PATIENT", "ADMIN", "DOCTOR"]) {
      const token = await signAuthToken({ userId: operatorId.toHexString(), role });
      const response = await request(app)
        .post("/api/v1/operator/slots")
        .set("Authorization", `Bearer ${token}`)
        .send(validBody)
        .expect(403);

      expect(response.body).toEqual({ message: "Forbidden" });
    }
    expect(mongoMocks.findOne).not.toHaveBeenCalled();
    expect(mongoMocks.insertOne).not.toHaveBeenCalled();
  });

  it("rejects missing, expired and invalid JWTs", async () => {
    const missing = await request(app)
      .post("/api/v1/operator/slots")
      .send(validBody)
      .expect(401);
    expect(missing.body).toEqual({ message: "Unauthorized" });

    const expiredToken = await expiredOperatorToken();
    await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${expiredToken}`)
      .send(validBody)
      .expect(401);

    const validToken = await operatorToken();
    await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${validToken}tampered`)
      .send(validBody)
      .expect(401);

    expect(mongoMocks.insertOne).not.toHaveBeenCalled();
  });

  it("rejects invalid inputs and NoSQL-shaped values before database access", async () => {
    const token = await operatorToken();
    const invalidBodies = [
      {},
      { ...validBody, endTime: "10:00" },
      { ...validBody, endTime: "09:30" },
      // The fee always comes from the doctor's profile; a client fee is an unknown key.
      { ...validBody, consultationFee: 1 },
      { ...validBody, consultationMode: "PHONE" },
      { ...validBody, date: "2026-02-30" },
      { ...validBody, startTime: "25:00" },
      { ...validBody, date: { $gt: "" } },
    ];

    for (const body of invalidBodies) {
      const response = await request(app)
        .post("/api/v1/operator/slots")
        .set("Authorization", `Bearer ${token}`)
        .send(body)
        .expect(422);
      expect(response.body.message).toBe("Validation failed");
    }
    expect(mongoMocks.collection).not.toHaveBeenCalled();
  });

  it("rejects an operator with no linked doctor or missing clinic information", async () => {
    const token = await operatorToken();

    mongoMocks.findOne.mockResolvedValueOnce(null);
    const noDoctor = await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .send(validBody)
      .expect(403);
    expect(noDoctor.body.message).toBe("No linked doctor profile found for this operator");

    mongoMocks.findOne.mockResolvedValueOnce({
      _id: operatorId,
      name: "Dr. Example",
      clinicAffiliation: "",
      status: "ACCEPTED",
    });
    const noClinic = await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .send(validBody)
      .expect(403);
    expect(noClinic.body.message).toBe(
      "Operator doctor profile is missing required clinic information",
    );
    expect(mongoMocks.insertOne).not.toHaveBeenCalled();
  });

  it("rejects past slots and overlapping ranges (D-020)", async () => {
    const token = await operatorToken();

    const past = await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .send({ ...validBody, date: "2020-01-01" })
      .expect(409);
    expect(past.body.message).toBe("Cannot create a consultation slot in the past");

    mongoMocks.countDocuments.mockResolvedValueOnce(1);
    const overlap = await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .send(validBody)
      .expect(409);
    expect(overlap.body.message).toBe("Slot overlaps an existing consultation slot");
    expect(mongoMocks.insertOne).not.toHaveBeenCalled();
  });

  it("handles database errors with a safe 500 response", async () => {
    const token = await operatorToken();
    mongoMocks.insertOne.mockRejectedValueOnce(new Error("secret db failure details"));

    const response = await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .send(validBody)
      .expect(500);

    expect(response.body).toEqual({ message: "Internal Server Error" });
    expect(response.text).not.toContain("secret db failure details");
  });

  // D-031, D-033, D-034, D-035: operator status authorization for slot creation.
  function mockCreatingOperator(status?: string) {
    mongoMocks.findOne.mockResolvedValue({
      _id: operatorId,
      name: "Dr. Example",
      clinicAffiliation: "Example Hospital",
      consultationFeeBdt: 1500,
      status,
    });
  }

  const notEligibleMessage = "Your operator account is not eligible to create slots.";

  it.each(["PENDING", "ACCEPTED"])(
    "allows a %s operator to create a slot (D-031, D-034)",
    async (status) => {
      mockCreatingOperator(status);
      const token = await operatorToken();

      const response = await request(app)
        .post("/api/v1/operator/slots")
        .set("Authorization", `Bearer ${token}`)
        .send(validBody)
        .expect(201);

      expect(mongoMocks.insertOne).toHaveBeenCalledTimes(1);
      expect(response.body.doctorId).toBe(operatorId.toHexString());
      expect(response.body.status).toBe("Available");
    },
  );

  it.each([
    ["REJECTED", "REJECTED"],
    ["CANCELLED", "CANCELLED"],
    ["missing", undefined],
    ["unknown", "SOMETHING_ELSE"],
  ])(
    "blocks an operator with %s status with 403 and inserts nothing (D-033, D-034, D-035)",
    async (_label, status) => {
      mockCreatingOperator(status);
      const token = await operatorToken();

      const response = await request(app)
        .post("/api/v1/operator/slots")
        .set("Authorization", `Bearer ${token}`)
        .send(validBody)
        .expect(403);

      expect(response.body).toEqual({ message: notEligibleMessage });
      expect(mongoMocks.countDocuments).not.toHaveBeenCalled();
      expect(mongoMocks.insertOne).not.toHaveBeenCalled();
    },
  );

  it("checks operator status before slot business rules: blocked + past date gives 403, not 409", async () => {
    mockCreatingOperator("CANCELLED");
    const token = await operatorToken();

    const response = await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .send({ ...validBody, date: "2020-01-01" })
      .expect(403);

    expect(response.body).toEqual({ message: notEligibleMessage });
    expect(mongoMocks.insertOne).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/operator/slots — fee from the doctor profile", () => {
  it("copies the profile consultationFeeBdt into the slot", async () => {
    mongoMocks.findOne.mockResolvedValue({
      _id: operatorId,
      name: "Dr. Example",
      clinicAffiliation: "Example Hospital",
      consultationFeeBdt: 900,
      status: "ACCEPTED",
    });
    const token = await operatorToken();

    const response = await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .send(validBody)
      .expect(201);

    expect(mongoMocks.insertOne.mock.calls[0][0].consultationFee).toBe(900);
    expect(response.body.consultationFee).toBe(900);
  });

  it.each([undefined, 0, 12.5, "1500"])(
    "returns 403 and inserts nothing when the profile fee is %s",
    async (consultationFeeBdt) => {
      mongoMocks.findOne.mockResolvedValue({
        _id: operatorId,
        name: "Dr. Example",
        clinicAffiliation: "Example Hospital",
        consultationFeeBdt,
        status: "ACCEPTED",
      });
      const token = await operatorToken();

      const response = await request(app)
        .post("/api/v1/operator/slots")
        .set("Authorization", `Bearer ${token}`)
        .send(validBody)
        .expect(403);

      expect(response.body).toEqual({
        message: "Operator doctor profile is missing a valid consultation fee",
      });
      expect(mongoMocks.insertOne).not.toHaveBeenCalled();
    },
  );
});

describe("GET /api/v1/operator/slots", () => {
  const ownSlot = {
    _id: new ObjectId("65a000000000000000000099"),
    doctorId: operatorId,
    doctorName: "Dr. Example",
    clinicAffiliation: "Example Hospital",
    date: futureDate,
    startTime: "10:00",
    endTime: "11:00",
    consultationFee: 1500,
    consultationMode: "IN_PERSON" as const,
    createdBy: { operatorId },
    status: "Available" as const,
    createdAt: new Date("2026-12-26T00:00:00.000Z"),
    updatedAt: new Date("2026-12-26T00:00:00.000Z"),
  };

  // D-030: the GET tests use an ACCEPTED operator unless a test says otherwise.
  function mockOperatorStatus(status?: string) {
    mongoMocks.findOne.mockResolvedValue({ _id: operatorId, status });
  }

  beforeEach(() => {
    mockOperatorStatus("ACCEPTED");
  });

  it("returns only the authenticated operator's own slots with actual stored fields", async () => {
    mongoMocks.toArray.mockResolvedValue([ownSlot]);
    const token = await operatorToken();

    const response = await request(app)
      .get("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(mongoMocks.findOne).toHaveBeenCalledWith(
      { _id: operatorId, role: "OPERATOR" },
      { projection: { _id: 1, status: 1 } },
    );
    expect(mongoMocks.find).toHaveBeenCalledWith(
      { doctorId: operatorId },
      {
        projection: {
          _id: 1,
          doctorId: 1,
          doctorName: 1,
          clinicAffiliation: 1,
          date: 1,
          startTime: 1,
          endTime: 1,
          consultationFee: 1,
          consultationMode: 1,
          status: 1,
          createdAt: 1,
          updatedAt: 1,
        },
        sort: { date: 1, startTime: 1 },
      },
    );
    expect(response.body).toEqual({
      items: [
        {
          id: ownSlot._id.toHexString(),
          doctorId: operatorId.toHexString(),
          doctorName: "Dr. Example",
          clinicAffiliation: "Example Hospital",
          date: futureDate,
          startTime: "10:00",
          endTime: "11:00",
          consultationFee: 1500,
          consultationMode: "IN_PERSON",
          status: "Available",
          createdAt: "2026-12-26T00:00:00.000Z",
          updatedAt: "2026-12-26T00:00:00.000Z",
        },
      ],
      total: 1,
    });
    expect(response.body.items[0]).not.toHaveProperty("createdBy");
  });

  it("returns an empty list when the operator has no slots", async () => {
    mongoMocks.toArray.mockResolvedValue([]);
    const token = await operatorToken();

    const response = await request(app)
      .get("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(response.body).toEqual({ items: [], total: 0 });
  });

  it("rejects unauthenticated and invalid-token requests", async () => {
    await request(app).get("/api/v1/operator/slots").expect(401, { message: "Unauthorized" });
    await request(app)
      .get("/api/v1/operator/slots")
      .set("Authorization", "Bearer not-a-real-jwt")
      .expect(401, { message: "Unauthorized" });

    expect(mongoMocks.find).not.toHaveBeenCalled();
  });

  it("rejects an expired JWT", async () => {
    const response = await request(app)
      .get("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${await expiredOperatorToken()}`)
      .expect(401);

    expect(response.body).toEqual({ message: "Unauthorized" });
    expect(mongoMocks.find).not.toHaveBeenCalled();
  });

  it("rejects Patient and Admin roles (Operator-only route)", async () => {
    const patientToken = await signAuthToken({
      userId: operatorId.toHexString(),
      role: "PATIENT",
    });
    const adminToken = await signAuthToken({
      userId: operatorId.toHexString(),
      role: "ADMIN",
    });

    await request(app)
      .get("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${patientToken}`)
      .expect(403, { message: "Forbidden" });

    await request(app)
      .get("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(403, { message: "Forbidden" });

    expect(mongoMocks.find).not.toHaveBeenCalled();
  });

  it("rejects client-supplied operatorId/doctorId query manipulation", async () => {
    const token = await operatorToken();
    const otherDoctorId = new ObjectId().toHexString();

    const response = await request(app)
      .get("/api/v1/operator/slots")
      .query({ doctorId: otherDoctorId, operatorId: otherDoctorId })
      .set("Authorization", `Bearer ${token}`)
      .expect(422);

    expect(response.body.message).toBe("Validation failed");
    expect(Array.isArray(response.body.issues)).toBe(true);
    expect(response.body.issues.length).toBeGreaterThan(0);
    expect(mongoMocks.find).not.toHaveBeenCalled();
  });

  it("returns 403 when the operator has no linked doctor record", async () => {
    mongoMocks.findOne.mockResolvedValueOnce(null);
    const token = await operatorToken();

    const response = await request(app)
      .get("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);

    expect(response.body).toEqual({
      message: "No linked doctor profile found for this operator",
    });
    expect(mongoMocks.find).not.toHaveBeenCalled();
  });

  it.each(["PENDING", "ACCEPTED"])(
    "allows a %s operator to view their own slots (D-030)",
    async (status) => {
      mockOperatorStatus(status);
      mongoMocks.toArray.mockResolvedValue([ownSlot]);
      const token = await operatorToken();

      const response = await request(app)
        .get("/api/v1/operator/slots")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);

      expect(mongoMocks.find).toHaveBeenCalledWith(
        { doctorId: operatorId },
        expect.any(Object),
      );
      expect(response.body.total).toBe(1);
      expect(response.body.items[0].doctorId).toBe(operatorId.toHexString());
    },
  );

  it.each(["REJECTED", "CANCELLED"])(
    "blocks a %s operator with 403 and never queries slots (D-030, D-032)",
    async (status) => {
      mockOperatorStatus(status);
      const token = await operatorToken();

      const response = await request(app)
        .get("/api/v1/operator/slots")
        .set("Authorization", `Bearer ${token}`)
        .expect(403);

      expect(response.body).toEqual({
        message: "Your operator account is not eligible to access slots.",
      });
      expect(mongoMocks.find).not.toHaveBeenCalled();
    },
  );

  it("blocks an operator with a missing or unknown status (allowlist)", async () => {
    const token = await operatorToken();

    for (const status of [undefined, "SOMETHING_ELSE"]) {
      mockOperatorStatus(status);

      await request(app)
        .get("/api/v1/operator/slots")
        .set("Authorization", `Bearer ${token}`)
        .expect(403, { message: "Your operator account is not eligible to access slots." });
    }

    expect(mongoMocks.find).not.toHaveBeenCalled();
  });

  it("handles database errors with a safe 500 response", async () => {
    mongoMocks.toArray.mockRejectedValueOnce(new Error("secret db failure details"));
    const token = await operatorToken();

    const response = await request(app)
      .get("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${token}`)
      .expect(500);

    expect(response.body).toEqual({ message: "Internal Server Error" });
    expect(response.text).not.toContain("secret db failure details");
  });
});

import { MongoServerError, ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake database functions, so tests never touch the real MongoDB.
const mongoMocks = vi.hoisted(() => ({
  collection: vi.fn(),
  findOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
  updateOne: vi.fn(),
  insertOne: vi.fn(),
}));

vi.mock("../../config/db.ts", () => ({
  db: { collection: mongoMocks.collection },
  client: {},
}));

const patientId = new ObjectId("65a000000000000000000002");
const doctorId = new ObjectId("65a000000000000000000001");
const slotId = new ObjectId("65a000000000000000000010");
const bookingId = new ObjectId("65a000000000000000000020");

const validBody = {
  slotId: slotId.toHexString(),
  consultationMode: "IN_PERSON",
  contactPhone: "01700000000",
  symptoms: "Headache",
  medicalHistory: "",
};

const futureSlot = {
  _id: slotId,
  doctorId,
  date: "2099-01-15",
  startTime: "10:00",
  endTime: "11:00",
  consultationFee: 1500,
  consultationMode: "IN_PERSON",
  status: "Available",
};

function patientToken() {
  return signAuthToken({ userId: patientId.toHexString(), role: "PATIENT" });
}

// Sends one booking request as a logged-in patient.
async function postBooking() {
  const token = await patientToken();
  return request(app)
    .post("/api/v1/booking/createBooking")
    .set("Authorization", `Bearer ${token}`)
    .send(validBody);
}

beforeEach(() => {
  vi.clearAllMocks();

  mongoMocks.collection.mockReturnValue({
    findOne: mongoMocks.findOne,
    findOneAndUpdate: mongoMocks.findOneAndUpdate,
    updateOne: mongoMocks.updateOne,
    insertOne: mongoMocks.insertOne,
  });

  // Default "happy path": slot exists, lock succeeds, booking saves.
  mongoMocks.findOne.mockResolvedValue(futureSlot);
  mongoMocks.findOneAndUpdate.mockResolvedValue({ ...futureSlot, status: "Booked" });
  mongoMocks.insertOne.mockResolvedValue({ acknowledged: true, insertedId: bookingId });
  mongoMocks.updateOne.mockResolvedValue({ acknowledged: true, modifiedCount: 1 });
});

describe("POST /api/v1/booking/createBooking — duplicate protection", () => {
  it("creates a booking when the slot is available", async () => {
    const response = await postBooking();

    expect(response.status).toBe(201);
    expect(response.body.appointmentId).toBe(bookingId.toHexString());

    // The slot is locked atomically: only an "Available" slot can become "Booked".
    expect(mongoMocks.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: slotId, status: "Available" },
      expect.objectContaining({ $set: expect.objectContaining({ status: "Booked" }) }),
    );

    // Patient id comes from the verified JWT; the slot is never rolled back.
    const inserted = mongoMocks.insertOne.mock.calls[0][0];
    expect(inserted.patientId).toEqual(patientId);
    expect(inserted.slotId).toEqual(slotId);
    expect(mongoMocks.updateOne).not.toHaveBeenCalled();
  });

  it("returns 409 and saves nothing when the slot was already locked (second click)", async () => {
    // Another request already changed the slot to "Booked".
    mongoMocks.findOneAndUpdate.mockResolvedValue(null);

    const response = await postBooking();

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ message: "This slot was just booked" });
    expect(mongoMocks.insertOne).not.toHaveBeenCalled();
  });

  it("returns 409 and keeps the slot Booked when the unique index rejects a duplicate", async () => {
    mongoMocks.insertOne.mockRejectedValue(
      new MongoServerError({ message: "E11000 duplicate key error", code: 11000 }),
    );

    const response = await postBooking();

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ message: "This slot was just booked" });
    // The slot really is taken by the other booking, so it is NOT reopened.
    expect(mongoMocks.updateOne).not.toHaveBeenCalled();
  });

  it("reopens the slot and returns a safe 500 when saving the booking fails", async () => {
    mongoMocks.insertOne.mockRejectedValue(new Error("connection lost"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await postBooking();

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain("connection lost");
    expect(mongoMocks.updateOne).toHaveBeenCalledWith(
      { _id: slotId, status: "Booked" },
      expect.objectContaining({ $set: expect.objectContaining({ status: "Available" }) }),
    );
  });

  it("only one of two simultaneous requests gets the slot", async () => {
    // First lock attempt wins, second finds the slot already Booked.
    mongoMocks.findOneAndUpdate
      .mockResolvedValueOnce({ ...futureSlot, status: "Booked" })
      .mockResolvedValueOnce(null);

    const [first, second] = await Promise.all([postBooking(), postBooking()]);
    const statuses = [first.status, second.status].sort();

    expect(statuses).toEqual([201, 409]);
    expect(mongoMocks.insertOne).toHaveBeenCalledTimes(1);
  });
});

// Sends any body as a logged-in patient (for the validation tests).
async function postBody(body: unknown) {
  const token = await patientToken();
  return request(app)
    .post("/api/v1/booking/createBooking")
    .set("Authorization", `Bearer ${token}`)
    .send(body as object);
}

describe("POST /api/v1/booking/createBooking — input validation", () => {
  it.each([
    ["an invalid slotId", { ...validBody, slotId: "bad" }],
    ["an injection-shaped slotId", { ...validBody, slotId: { $gt: "" } }],
    ["a missing slotId", { contactPhone: "01700000000", symptoms: "Headache" }],
    ["blank symptoms", { ...validBody, symptoms: "   " }],
    ["a missing contactPhone", { slotId: validBody.slotId, symptoms: "Headache" }],
    ["an extra status field", { ...validBody, status: "Confirmed" }],
    ["an extra paymentStatus field", { ...validBody, paymentStatus: "Paid" }],
    ["an extra patientId field", { ...validBody, patientId: new ObjectId().toHexString() }],
  ])("rejects %s with 422 before touching the database", async (_label, body) => {
    const response = await postBody(body);

    expect(response.status).toBe(422);
    expect(mongoMocks.findOne).not.toHaveBeenCalled();
    expect(mongoMocks.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mongoMocks.insertOne).not.toHaveBeenCalled();
  });

  it("accepts a body without the optional consultationMode and medicalHistory", async () => {
    const response = await postBody({
      slotId: validBody.slotId,
      contactPhone: "01700000000",
      symptoms: "Headache",
    });

    expect(response.status).toBe(201);
  });
});

describe("POST /api/v1/booking/createBooking — doctor eligibility (D-028)", () => {
  it("checks the slot's doctor against the public eligibility rule", async () => {
    await postBooking();

    expect(mongoMocks.findOne).toHaveBeenCalledWith(
      { role: "OPERATOR", status: "ACCEPTED", verificationStatus: "VERIFIED", accountStatus: { $ne: "INACTIVE" }, _id: doctorId },
      { projection: { _id: 1 } },
    );
  });

  it("returns 404 and does not lock the slot when the doctor is not publicly eligible", async () => {
    // First findOne = the slot; second findOne = the doctor lookup (not eligible).
    mongoMocks.findOne.mockReset();
    mongoMocks.findOne.mockResolvedValueOnce(futureSlot).mockResolvedValueOnce(null);

    const response = await postBooking();

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ message: "Consultation slot not found" });
    expect(mongoMocks.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mongoMocks.insertOne).not.toHaveBeenCalled();
  });
});

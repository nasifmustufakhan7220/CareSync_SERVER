import { ObjectId } from "mongodb";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";

// Same pattern as the other route tests: the database module is mocked, so no
// real records are read, created, or deleted.
const mongoMocks = vi.hoisted(() => ({
  collection: vi.fn(),
  findOne: vi.fn(),
  find: vi.fn(),
  toArray: vi.fn(),
}));

vi.mock("../../config/db.ts", () => ({
  db: { collection: mongoMocks.collection },
  client: {},
}));

const DOCTOR_ID = "65a000000000000000000001";
const OTHER_DOCTOR_ID = "65a000000000000000000002";

// Fixed clock: 2026-12-27 08:30 UTC = 2026-12-27 14:30 in Asia/Dhaka (UTC+6).
const FIXED_NOW = new Date("2026-12-27T08:30:00.000Z");
const DHAKA_TODAY = "2026-12-27";
const DHAKA_TIME = "14:30";

// A stored slot document with every field, including ones that must never be returned.
function storedSlot(overrides: Record<string, unknown>) {
  return {
    _id: new ObjectId(),
    doctorId: new ObjectId(DOCTOR_ID),
    doctorName: "Dr. Private Name",
    clinicAffiliation: "Private Clinic",
    date: "2026-12-28",
    startTime: "10:00",
    endTime: "10:30",
    consultationFee: 800,
    consultationMode: "ONLINE",
    createdBy: { operatorId: new ObjectId(DOCTOR_ID) },
    status: "Available",
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    ...overrides,
  };
}

const PUBLIC_FIELDS = [
  "consultationFeeBdt",
  "date",
  "endTime",
  "id",
  "isAvailable",
  "mode",
  "startTime",
];

describe("GET /api/v1/slots", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Only Date is faked, so supertest and timers keep working normally.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(FIXED_NOW);

    mongoMocks.collection.mockImplementation((name: string) => {
      if (name === "user") return { findOne: mongoMocks.findOne };
      if (name === "consultationSlots") return { find: mongoMocks.find };
      throw new Error(`Unexpected collection ${name}`);
    });
    mongoMocks.find.mockReturnValue({ toArray: mongoMocks.toArray });

    // Default: the requested doctor is eligible and has no slots.
    mongoMocks.findOne.mockResolvedValue({ _id: new ObjectId(DOCTOR_ID) });
    mongoMocks.toArray.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns an eligible doctor's slots publicly, with no Authorization header", async () => {
    const slot = storedSlot({ date: "2026-12-28", startTime: "09:00", endTime: "09:30" });
    mongoMocks.toArray.mockResolvedValue([slot]);

    const response = await request(app)
      .get(`/api/v1/slots?doctorId=${DOCTOR_ID}`)
      .expect(200);

    expect(response.body).toEqual({
      items: [
        {
          id: slot._id.toHexString(),
          date: "2026-12-28",
          startTime: "09:00",
          endTime: "09:30",
          mode: "ONLINE",
          consultationFeeBdt: 800,
          isAvailable: true,
        },
      ],
    });
  });

  it("returns 200 with an empty list when an eligible doctor has no slots", async () => {
    const response = await request(app)
      .get(`/api/v1/slots?doctorId=${DOCTOR_ID}`)
      .expect(200);

    expect(response.body).toEqual({ items: [] });
  });

  it("checks D-028 eligibility on the user collection and reads only _id", async () => {
    await request(app).get(`/api/v1/slots?doctorId=${DOCTOR_ID}`).expect(200);

    expect(mongoMocks.collection).toHaveBeenCalledWith("user");
    expect(mongoMocks.findOne).toHaveBeenCalledWith(
      {
        role: "OPERATOR",
        status: "ACCEPTED",
        verificationStatus: "VERIFIED",
        accountStatus: { $ne: "INACTIVE" },
        _id: new ObjectId(DOCTOR_ID),
      },
      { projection: { _id: 1 } },
    );
  });

  it("returns 404 for an unknown doctor and never queries slots", async () => {
    mongoMocks.findOne.mockResolvedValue(null);

    const response = await request(app)
      .get(`/api/v1/slots?doctorId=${OTHER_DOCTOR_ID}`)
      .expect(404);

    expect(response.body).toEqual({ message: "Doctor not found" });
    expect(mongoMocks.find).not.toHaveBeenCalled();
  });

  it("returns 404 for an existing but ineligible doctor (eligibility filter finds nothing)", async () => {
    // A PENDING, REJECTED, CANCELLED or unverified operator does not match the
    // D-028 filter, so findOne returns null for it.
    mongoMocks.findOne.mockResolvedValue(null);

    const response = await request(app)
      .get(`/api/v1/slots?doctorId=${DOCTOR_ID}`)
      .expect(404);

    expect(response.body).toEqual({ message: "Doctor not found" });
    expect(mongoMocks.findOne.mock.calls[0][0]).toMatchObject({
      status: "ACCEPTED",
      verificationStatus: "VERIFIED",
    });
    expect(mongoMocks.find).not.toHaveBeenCalled();
  });

  it.each([
    ["missing doctorId", "/api/v1/slots"],
    ["too short", "/api/v1/slots?doctorId=abc"],
    ["non-hex characters", "/api/v1/slots?doctorId=zzzzzzzzzzzzzzzzzzzzzzzz"],
    ["repeated parameter", `/api/v1/slots?doctorId=${DOCTOR_ID}&doctorId=${DOCTOR_ID}`],
    ["operator-shaped value", "/api/v1/slots?doctorId[$gt]="],
  ])("returns 422 for %s without touching the database", async (_label, url) => {
    const response = await request(app).get(url).expect(422);

    expect(response.body.message).toBe("Validation failed");
    expect(Array.isArray(response.body.issues)).toBe(true);
    expect(mongoMocks.collection).not.toHaveBeenCalled();
  });

  it("returns 422 for an unexpected extra query parameter", async () => {
    const response = await request(app)
      .get(`/api/v1/slots?doctorId=${DOCTOR_ID}&consultationFee=1`)
      .expect(422);

    expect(response.body.message).toBe("Validation failed");
    expect(mongoMocks.collection).not.toHaveBeenCalled();
  });

  it("returns exactly the seven public fields and no doctor, operator, or internal data", async () => {
    mongoMocks.toArray.mockResolvedValue([storedSlot({}), storedSlot({ startTime: "11:00", endTime: "11:30" })]);

    const response = await request(app)
      .get(`/api/v1/slots?doctorId=${DOCTOR_ID}`)
      .expect(200);

    expect(response.body.items).toHaveLength(2);
    for (const item of response.body.items) {
      expect(Object.keys(item).sort()).toEqual(PUBLIC_FIELDS);
    }
    const body = JSON.stringify(response.body);
    expect(body).not.toContain("Dr. Private Name");
    expect(body).not.toContain("Private Clinic");
    expect(body).not.toContain("createdBy");
    expect(body).not.toContain("doctorId");
  });

  it("reads only the needed slot fields from the database", async () => {
    await request(app).get(`/api/v1/slots?doctorId=${DOCTOR_ID}`).expect(200);

    const options = mongoMocks.find.mock.calls[0][1];
    expect(options.projection).toEqual({
      _id: 1,
      date: 1,
      startTime: 1,
      endTime: 1,
      consultationFee: 1,
      consultationMode: 1,
      status: 1,
    });
  });

  it("uses the stored fee and maps consultationMode to mode", async () => {
    mongoMocks.toArray.mockResolvedValue([
      storedSlot({ consultationFee: 1200, consultationMode: "IN_PERSON" }),
    ]);

    const response = await request(app)
      .get(`/api/v1/slots?doctorId=${DOCTOR_ID}`)
      .expect(200);

    expect(response.body.items[0]).toMatchObject({
      consultationFeeBdt: 1200,
      mode: "IN_PERSON",
    });
  });

  it("maps status Available to isAvailable true and any other stored status to false", async () => {
    // "Booked" is not a stored status yet (booking is a future stage); it stands in
    // for any non-Available value.
    mongoMocks.toArray.mockResolvedValue([
      storedSlot({ startTime: "09:00", endTime: "09:30", status: "Available" }),
      storedSlot({ startTime: "10:00", endTime: "10:30", status: "Booked" }),
    ]);

    const response = await request(app)
      .get(`/api/v1/slots?doctorId=${DOCTOR_ID}`)
      .expect(200);

    expect(response.body.items.map((item: { isAvailable: boolean }) => item.isAvailable)).toEqual([
      true,
      false,
    ]);
  });

  it("filters to this doctor's current and future slots in Asia/Dhaka and sorts by date, then start time", async () => {
    await request(app).get(`/api/v1/slots?doctorId=${DOCTOR_ID}`).expect(200);

    expect(mongoMocks.collection).toHaveBeenCalledWith("consultationSlots");
    const [filter, options] = mongoMocks.find.mock.calls[0];
    expect(filter).toEqual({
      doctorId: new ObjectId(DOCTOR_ID),
      $or: [
        // Any date after today in Asia/Dhaka.
        { date: { $gt: DHAKA_TODAY } },
        // Today, only start times strictly after the current Dhaka minute.
        { date: DHAKA_TODAY, startTime: { $gt: DHAKA_TIME } },
      ],
    });
    expect(options.sort).toEqual({ date: 1, startTime: 1 });
  });

  it("uses the Asia/Dhaka date, not the UTC date, near midnight", async () => {
    // 2026-12-27 19:00 UTC is already 2026-12-28 01:00 in Asia/Dhaka.
    vi.setSystemTime(new Date("2026-12-27T19:00:00.000Z"));

    await request(app).get(`/api/v1/slots?doctorId=${DOCTOR_ID}`).expect(200);

    const [filter] = mongoMocks.find.mock.calls[0];
    expect(filter.$or).toEqual([
      { date: { $gt: "2026-12-28" } },
      { date: "2026-12-28", startTime: { $gt: "01:00" } },
    ]);
  });

  it("returns a safe 500 without internal details when the database fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mongoMocks.toArray.mockRejectedValue(new Error("secret connection detail"));

    const response = await request(app)
      .get(`/api/v1/slots?doctorId=${DOCTOR_ID}`)
      .expect(500);

    expect(response.body).toEqual({ message: "Internal Server Error" });
    expect(JSON.stringify(response.body)).not.toContain("secret connection detail");
  });
});

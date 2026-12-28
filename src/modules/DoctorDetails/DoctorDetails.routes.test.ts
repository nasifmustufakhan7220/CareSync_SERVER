import { ObjectId, type Document } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import type { AllDoctorDocument } from "../AllDoctors/AllDoctor.model.ts";

const mongoMocks = vi.hoisted(() => ({
  collection: vi.fn(),
  findOne: vi.fn(),
}));

vi.mock("../../config/db.ts", () => ({
  db: { collection: mongoMocks.collection },
  client: {},
}));

const VALID_ID = "65a000000000000000000001";

const eligibleDoctor = {
  _id: new ObjectId(VALID_ID),
  name: "Dr. Example",
  role: "OPERATOR",
  status: "ACCEPTED",
  verificationStatus: "VERIFIED",
  image: "https://example.com/doctor.jpg",
  imageUrl: "",
  department: "Cardiology",
  specialtyTitle: "Cardiologist",
  clinicAffiliation: "Example Hospital",
  city: "Dhaka",
  consultationFeeBdt: 1500,
  experienceYears: 9,
  rating: 4.5,
  reviewCount: 82,
  email: "private@example.com",
  password: "private-password-hash",
  bmdcLicenseNumber: "PRIVATE-LICENSE",
} as AllDoctorDocument;

// Exactly the 11 fields required by client/lib/validation/doctor-profile.schema.ts.
const expectedProfile = {
  id: VALID_ID,
  name: "Dr. Example",
  imageUrl: "https://example.com/doctor.jpg",
  department: "Cardiology",
  specialtyTitle: "Cardiologist",
  clinicAffiliation: "Example Hospital",
  city: "Dhaka",
  consultationFeeBdt: 1500,
  experienceYears: 9,
  rating: 4.5,
  reviewCount: 82,
};

describe("GET /api/v1/all-doctors/:id", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mongoMocks.collection.mockReturnValue({ findOne: mongoMocks.findOne });
    mongoMocks.findOne.mockResolvedValue(null);
  });

  it("returns the exact client-compatible public profile for an eligible doctor", async () => {
    mongoMocks.findOne.mockResolvedValue(eligibleDoctor);

    const response = await request(app)
      .get(`/api/v1/all-doctors/${VALID_ID}`)
      .expect(200);

    expect(response.body).toEqual(expectedProfile);
    expect(Object.keys(response.body).sort()).toEqual(
      Object.keys(expectedProfile).sort(),
    );
    expect(response.body).not.toHaveProperty("email");
    expect(response.body).not.toHaveProperty("password");
    expect(response.body).not.toHaveProperty("bmdcLicenseNumber");
    expect(response.body).not.toHaveProperty("status");
    expect(response.body).not.toHaveProperty("verificationStatus");

    expect(mongoMocks.collection).toHaveBeenCalledWith("user");
    const [filter, options] = mongoMocks.findOne.mock.calls[0] as [
      Document,
      { projection: Document },
    ];
    expect(filter).toEqual({
      _id: new ObjectId(VALID_ID),
      role: "OPERATOR",
      status: "ACCEPTED",
      verificationStatus: "VERIFIED",
      accountStatus: { $ne: "INACTIVE" },
    });
    expect(options.projection).toEqual({
      _id: 1,
      name: 1,
      image: 1,
      imageUrl: 1,
      department: 1,
      specialtyTitle: 1,
      clinicAffiliation: 1,
      city: 1,
      consultationFeeBdt: 1,
      experienceYears: 1,
      rating: 1,
      reviewCount: 1,
    });
  });

  it("hides the D-027 placeholder rating when reviewCount is 0", async () => {
    mongoMocks.findOne.mockResolvedValue({
      ...eligibleDoctor,
      rating: 1,
      reviewCount: 0,
    });

    const response = await request(app)
      .get(`/api/v1/all-doctors/${VALID_ID}`)
      .expect(200);

    expect(response.body.rating).toBeNull();
    expect(response.body.reviewCount).toBe(0);
    expect(Object.keys(response.body).sort()).toEqual(
      Object.keys(expectedProfile).sort(),
    );
  });

  it("rejects invalid, non-hex, and NoSQL-shaped IDs with 422 before database access", async () => {
    const invalidPaths = [
      "/api/v1/all-doctors/not-an-id",
      "/api/v1/all-doctors/65a00000000000000000000",
      "/api/v1/all-doctors/65a0000000000000000000011",
      "/api/v1/all-doctors/zzzzzzzzzzzzzzzzzzzzzzzz",
      "/api/v1/all-doctors/%24where",
      "/api/v1/all-doctors/%24gt",
    ];

    for (const path of invalidPaths) {
      const response = await request(app).get(path).expect(422);
      expect(response.body.message).toBe("Validation failed");
      expect(response.body.issues).toBeInstanceOf(Array);
    }

    expect(mongoMocks.findOne).not.toHaveBeenCalled();
  });

  it("returns 404 when the doctor does not exist", async () => {
    const response = await request(app)
      .get(`/api/v1/all-doctors/${VALID_ID}`)
      .expect(404);

    expect(response.body).toEqual({ message: "Doctor not found" });
    expect(mongoMocks.findOne).toHaveBeenCalledTimes(1);
  });

  it("enforces ACCEPTED + VERIFIED operator eligibility in the database query", async () => {
    // A pending, rejected, suspended, or unverified operator yields no match.
    mongoMocks.findOne.mockImplementation(async (filter: Document) => {
      const matchesEligibility =
        filter.role === "OPERATOR" &&
        filter.status === "ACCEPTED" &&
        filter.verificationStatus === "VERIFIED";
      return matchesEligibility ? eligibleDoctor : null;
    });

    const response = await request(app)
      .get(`/api/v1/all-doctors/${VALID_ID}`)
      .expect(200);

    expect(response.body).toEqual(expectedProfile);
    expect(mongoMocks.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        role: "OPERATOR",
        status: "ACCEPTED",
        verificationStatus: "VERIFIED",
      }),
      expect.any(Object),
    );
  });

  it("returns a safe generic 500 without internal details when the database fails", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mongoMocks.findOne.mockRejectedValue(new Error("SECRET_DB_CONNECTION_DETAIL"));

    try {
      const response = await request(app)
        .get(`/api/v1/all-doctors/${VALID_ID}`)
        .expect(500);

      expect(response.body).toEqual({ message: "Internal Server Error" });
      expect(response.text).not.toContain("SECRET_DB_CONNECTION_DETAIL");
    } finally {
      consoleSpy.mockRestore();
    }
  });
});

import express from "express";
import { ObjectId, type Document } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AllDoctorDocument } from "./AllDoctor.model.ts";
import router from "../../routes/index.ts";

const mongoMocks = vi.hoisted(() => ({
  collection: vi.fn(),
  countDocuments: vi.fn(),
  aggregate: vi.fn(),
  project: vi.fn(),
  skip: vi.fn(),
  limit: vi.fn(),
  toArray: vi.fn(),
}));

vi.mock("../../config/db.ts", () => ({
  db: { collection: mongoMocks.collection },
}));

const app = express();
app.use("/api/v1", router);

describe("GET /api/v1/all-doctors", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    const cursor = {
      project: mongoMocks.project,
      skip: mongoMocks.skip,
      limit: mongoMocks.limit,
      toArray: mongoMocks.toArray,
    };

    mongoMocks.project.mockReturnValue(cursor);
    mongoMocks.skip.mockReturnValue(cursor);
    mongoMocks.limit.mockReturnValue(cursor);
    mongoMocks.toArray.mockResolvedValue([]);
    mongoMocks.aggregate.mockReturnValue(cursor);
    mongoMocks.countDocuments.mockResolvedValue(0);
    mongoMocks.collection.mockReturnValue({
      countDocuments: mongoMocks.countDocuments,
      aggregate: mongoMocks.aggregate,
    });
  });

  it("is public, filters and paginates results, and returns only public fields", async () => {
    const doctorDocument = {
      _id: new ObjectId("65a000000000000000000001"),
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

    mongoMocks.countDocuments.mockResolvedValue(21);
    mongoMocks.toArray.mockResolvedValue([doctorDocument]);

    const response = await request(app)
      .get("/api/v1/all-doctors")
      .query({
        department: "Cardio.*",
        condition: "heart+",
        location: "Dhaka",
        minFee: "1000",
        maxFee: "2000",
        sortBy: "fee",
        sortOrder: "desc",
        page: "2",
        limit: "10",
      })
      .expect(200);

    expect(response.body).toEqual({
      items: [
        {
          id: "65a000000000000000000001",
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
        },
      ],
      total: 21,
      page: 2,
      limit: 10,
      totalPages: 3,
    });

    expect(mongoMocks.collection).toHaveBeenCalledWith("user");
    expect(mongoMocks.countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({
        role: "OPERATOR",
        status: "ACCEPTED",
        verificationStatus: "VERIFIED",
        department: { $regex: "Cardio\\.\\*", $options: "i" },
        city: { $regex: "Dhaka", $options: "i" },
        consultationFeeBdt: { $gte: 1000, $lte: 2000 },
      }),
    );
    expect(mongoMocks.aggregate).toHaveBeenCalledWith(
      expect.arrayContaining([
        {
          $match: expect.objectContaining({
            role: "OPERATOR",
            status: "ACCEPTED",
            verificationStatus: "VERIFIED",
          }),
        },
        { $sort: { consultationFeeBdt: -1 } },
      ]),
    );
    expect(mongoMocks.skip).toHaveBeenCalledWith(10);
    expect(mongoMocks.limit).toHaveBeenCalledWith(10);
    expect(mongoMocks.project).toHaveBeenCalledWith({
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
    expect(response.body.items[0]).not.toHaveProperty("email");
    expect(response.body.items[0]).not.toHaveProperty("password");
    expect(response.body.items[0]).not.toHaveProperty("bmdcLicenseNumber");
  });

  it("uses the documented defaults and clamps limit to 50", async () => {
    const response = await request(app)
      .get("/api/v1/all-doctors?limit=100")
      .expect(200);

    expect(response.body).toMatchObject({
      items: [],
      total: 0,
      page: 1,
      limit: 50,
      totalPages: 0,
    });
    expect(mongoMocks.skip).toHaveBeenCalledWith(0);
    expect(mongoMocks.limit).toHaveBeenCalledWith(50);

    const [pipeline] = mongoMocks.aggregate.mock.calls[0] as [Document[]];
    expect(pipeline[pipeline.length - 1]).toEqual({
      $sort: {
        _hasRatings: -1,
        rating: -1,
        reviewCount: -1,
        name: 1,
      },
    });
  });

  it("rejects invalid, unexpected, and NoSQL-shaped query values before database access", async () => {
    const invalidQueries = [
      "/api/v1/all-doctors?limit=abc",
      "/api/v1/all-doctors?role=ADMIN",
      "/api/v1/all-doctors?department%5B%24gt%5D=Cardiology",
    ];

    for (const path of invalidQueries) {
      const response = await request(app).get(path).expect(422);
      expect(response.body.message).toBe("Validation failed");
      expect(response.body.issues).toBeInstanceOf(Array);
    }

    expect(mongoMocks.collection).not.toHaveBeenCalled();
  });
});

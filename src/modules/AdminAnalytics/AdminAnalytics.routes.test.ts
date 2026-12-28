import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake MongoDB so tests never touch a real database.
const mocks = vi.hoisted(() => ({ bookings: vi.fn(), users: vi.fn() }));

vi.mock("../../config/db.ts", () => ({
  db: {
    collection: (name: string) => ({ aggregate: name === "bookings" ? mocks.bookings : mocks.users }),
  },
  client: {},
}));

const URL = "/api/v1/analytics/admin";

// The service asks the user collection twice: role counts first, then top specialties.
function answerWith(totals: object[], roles: object[], specialties: object[]) {
  mocks.bookings.mockReturnValueOnce({ toArray: async () => totals });
  for (const rows of [roles, specialties]) mocks.users.mockReturnValueOnce({ toArray: async () => rows });
}

const get = async (role = "ADMIN", query = "") =>
  request(app)
    .get(URL + query)
    .set("Authorization", `Bearer ${await signAuthToken({ userId: new ObjectId().toHexString(), role })}`);

beforeEach(() => {
  mocks.bookings.mockReset();
  mocks.users.mockReset();
});

describe("GET /api/v1/analytics/admin", () => {
  it("returns revenue, users, active appointments and top specialties", async () => {
    const cardiology = { name: "Cardiology", averageRating: 4.5, reviewCount: 2, doctors: 1 };
    answerWith(
      [{ totalRevenueBdt: 1400, activeAppointments: 3 }],
      [
        { _id: "PATIENT", count: 4 },
        { _id: "OPERATOR", count: 24 },
        { _id: "ADMIN", count: 1 },
        { _id: null, count: 1 },
      ],
      [cardiology],
    );
    const response = await get();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      totalRevenueBdt: 1400,
      activeAppointments: 3,
      totalUsers: 30,
      patients: 4,
      operators: 24,
      admins: 1,
      topSpecialties: [cardiology],
    });
  });

  it("builds fixed pipelines with the approved rules and ignores the query", async () => {
    answerWith([], [], []);
    expect((await get("ADMIN", "?role[$ne]=x&status=Cancelled")).status).toBe(200);

    // D-010 revenue and D-045 active appointments.
    const group = mocks.bookings.mock.calls[0][0][0].$group;
    expect(JSON.stringify(group.totalRevenueBdt)).toContain('"Completed"');
    expect(JSON.stringify(group.totalRevenueBdt)).toContain('"Paid"');
    expect(JSON.stringify(group.activeAppointments)).toContain('"Confirmed"');

    // Top specialties count only verified, active doctors that have real reviews.
    const [, [specialtyPipeline]] = mocks.users.mock.calls;
    expect(specialtyPipeline[0].$match).toEqual({
      role: "OPERATOR",
      status: "ACCEPTED",
      verificationStatus: "VERIFIED",
      accountStatus: { $ne: "INACTIVE" },
      reviewCount: { $gt: 0 },
      department: { $type: "string", $ne: "" },
    });
    expect(specialtyPipeline.at(-1)).toEqual({ $limit: 5 });
  });

  it("returns zeros for an empty platform", async () => {
    answerWith([], [], []);
    expect((await get()).body).toEqual({
      totalRevenueBdt: 0,
      activeAppointments: 0,
      totalUsers: 0,
      patients: 0,
      operators: 0,
      admins: 0,
      topSpecialties: [],
    });
  });

  it("rejects missing or malformed tokens (401) and other roles (403)", async () => {
    await request(app).get(URL).expect(401);
    await request(app).get(URL).set("Authorization", "Bearer nope").expect(401);
    for (const role of ["PATIENT", "OPERATOR"]) expect((await get(role)).status).toBe(403);
    expect(mocks.bookings).not.toHaveBeenCalled();
    expect(mocks.users).not.toHaveBeenCalled();
  });
});

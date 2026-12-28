import { jwtVerify } from "jose";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { env } from "../../config/env.ts";

const getSessionMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/auth.ts", () => ({
  auth: { api: { getSession: getSessionMock } },
}));

const operatorId = "65a000000000000000000001";

function makeSession(overrides: Record<string, unknown> = {}) {
  return {
    user: {
      id: operatorId,
      role: "OPERATOR",
      status: "ACCEPTED",
      ...overrides,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  getSessionMock.mockResolvedValue(makeSession());
});

describe("POST /api/v1/auth/token", () => {
  it("returns a valid 7-day Bearer JWT from the verified session", async () => {
    const response = await request(app)
      .post("/api/v1/auth/token")
      .set("Cookie", "better-auth.session_token=example-cookie")
      .expect(200);

    expect(typeof response.body.token).toBe("string");
    expect(Object.keys(response.body)).toEqual(["token"]);

    // The session cookie must reach Better Auth so the session can be verified.
    const callHeaders = getSessionMock.mock.calls[0][0].headers;
    expect(callHeaders).toBeInstanceOf(Headers);
    expect(callHeaders.get("cookie")).toContain("better-auth.session_token");

    const secret = new TextEncoder().encode(env.BETTER_AUTH_SECRET);
    const { payload } = await jwtVerify(response.body.token, secret, {
      algorithms: ["HS256"],
    });
    expect(payload.userId).toBe(operatorId);
    expect(payload.role).toBe("OPERATOR");
    expect(payload.exp).toBeGreaterThan(Math.floor(Date.now() / 1000) + 6 * 24 * 60 * 60);
  });

  it("preserves the session role and rejects a PATIENT token on operator slots", async () => {
    getSessionMock.mockResolvedValueOnce(makeSession({ role: "PATIENT" }));

    const tokenResponse = await request(app).post("/api/v1/auth/token").expect(200);
    const secret = new TextEncoder().encode(env.BETTER_AUTH_SECRET);
    const { payload } = await jwtVerify(tokenResponse.body.token, secret);
    expect(payload.role).toBe("PATIENT");

    await request(app)
      .post("/api/v1/operator/slots")
      .set("Authorization", `Bearer ${tokenResponse.body.token}`)
      .send({
        date: "2099-01-15",
        startTime: "10:00",
        endTime: "11:00",
        consultationFee: 1500,
        consultationMode: "IN_PERSON",
      })
      .expect(403);
  });

  it("defaults a missing role to PATIENT", async () => {
    getSessionMock.mockResolvedValueOnce(makeSession({ role: undefined }));

    const response = await request(app).post("/api/v1/auth/token").expect(200);
    const secret = new TextEncoder().encode(env.BETTER_AUTH_SECRET);
    const { payload } = await jwtVerify(response.body.token, secret);
    expect(payload.role).toBe("PATIENT");
  });

  it("returns 401 when there is no session", async () => {
    getSessionMock.mockResolvedValueOnce(null);

    const response = await request(app).post("/api/v1/auth/token").expect(401);
    expect(response.body).toEqual({ message: "Unauthorized" });
  });

  it("returns 403 for a deactivated account (D-023)", async () => {
    getSessionMock.mockResolvedValueOnce(makeSession({ accountStatus: "INACTIVE" }));

    const response = await request(app).post("/api/v1/auth/token").expect(403);
    expect(response.body).toEqual({ message: "Account is deactivated" });
  });

  it("hides unexpected session errors behind a safe 500", async () => {
    getSessionMock.mockRejectedValueOnce(new Error("secret session failure"));

    const response = await request(app).post("/api/v1/auth/token").expect(500);
    expect(response.body).toEqual({ message: "Internal Server Error" });
    expect(response.text).not.toContain("secret session failure");
  });
});

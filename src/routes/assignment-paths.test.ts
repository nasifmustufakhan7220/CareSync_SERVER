import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import app from "../app.ts";
import { signAuthToken } from "../middleware/auth.ts";

// No route here should reach the database: every request is stopped by auth first.
const collection = vi.hoisted(() => vi.fn());
vi.mock("../config/db.ts", () => ({ db: { collection }, client: {} }));

const userId = "65a000000000000000000001";
const tokenFor = (role: string) => signAuthToken({ userId, role });

// The paths the assignment names, without "/v1".
const PATHS = ["/api/analytics/operator", "/api/appointments", "/api/slots", "/api/admin/users"];

describe("assignment paths without /v1", () => {
  it("answer 401 without a token", async () => {
    for (const path of PATHS) {
      const response = await request(app).get(path);
      expect(response.status, path).toBe(401);
    }
  });

  it("answer 401 for a malformed token", async () => {
    for (const path of PATHS) {
      const response = await request(app).get(path).set("Authorization", "Bearer not-a-token");
      expect(response.status, path).toBe(401);
    }
  });

  it("answer 403 for the wrong role", async () => {
    const wrongRole: Record<string, string> = {
      "/api/analytics/operator": "PATIENT",
      "/api/appointments": "OPERATOR",
      "/api/slots": "PATIENT",
      "/api/admin/users": "OPERATOR",
    };
    for (const path of PATHS) {
      const response = await request(app)
        .get(path)
        .set("Authorization", `Bearer ${await tokenFor(wrongRole[path])}`);
      expect(response.status, path).toBe(403);
    }
    expect(collection).not.toHaveBeenCalled();
  });

  it("protects everything below /api/admin", async () => {
    for (const path of ["/api/admin/payments", "/api/admin/departments", "/api/admin/support-tickets"]) {
      expect((await request(app).get(path)).status, path).toBe(401);
      const asPatient = await request(app).get(path).set("Authorization", `Bearer ${await tokenFor("PATIENT")}`);
      expect(asPatient.status, path).toBe(403);
    }
  });

  it("returns a JSON 404 for an unknown /api path", async () => {
    const response = await request(app).get("/api/does-not-exist");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ message: "Not Found" });
  });
});

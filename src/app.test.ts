import { describe, expect, it } from "vitest";
import request from "supertest";
import app from "./app.ts";
import { env } from "./config/env.ts";

describe("env config", () => {
  it("loads all required variables (values never printed)", () => {
    for (const key of ["DB_USER", "DB_PASSWORD", "BETTER_AUTH_URL", "BETTER_AUTH_SECRET", "CLIENT_URL"] as const) {
      expect(env[key].length).toBeGreaterThan(0);
    }
  });
});

describe("app hardening", () => {
  it("returns a safe JSON 404 with security headers and rate-limit info", async () => {
    const res = await request(app).get("/api/v1/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Not Found" });
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["ratelimit-limit"]).toBe("300");
  });

  it("grants CORS only to the configured client origin", async () => {
    const allowed = await request(app).get("/api/v1/x").set("Origin", env.CLIENT_URL);
    expect(allowed.headers["access-control-allow-origin"]).toBe(env.CLIENT_URL);

    const evil = await request(app).get("/api/v1/x").set("Origin", "https://evil.example.com");
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects malformed JSON with a safe 400 (no internals leaked)", async () => {
    const res = await request(app)
      .post("/api/v1/x")
      .set("Content-Type", "application/json")
      .send("{bad json");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: "Invalid JSON body" });
  });

  it("rate-limits the API after the configured limit", async () => {
    let lastStatus = 0;
    for (let i = 0; i < 305; i++) {
      const res = await request(app).get("/api/v1/rate-check");
      lastStatus = res.status;
      if (res.status === 429) break;
    }
    expect(lastStatus).toBe(429);
  }, 60_000);
});

describe("auth vs session rate limits", () => {
  const sessionLimitMessage = "too many request and wait for  the 2 or more time";

  it("counts get-session in its own 300-request quota and shows the friendly message at 429", async () => {
    let lastStatus = 0;
    for (let i = 0; i < 300; i++) {
      const res = await request(app).get("/api/auth/get-session");
      lastStatus = res.status;
      expect(res.headers["ratelimit-limit"]).toBe("300");
      if (res.status === 429) break;
    }
    // The 300th allowed request must still succeed (not eat the 30-request auth quota).
    expect(lastStatus).toBe(200);

    const limited = await request(app).get("/api/auth/get-session");
    expect(limited.status).toBe(429);
    expect(limited.headers["ratelimit-limit"]).toBe("300");
    expect(limited.headers["retry-after"]).toBeDefined();
    expect(limited.body).toEqual({ message: sessionLimitMessage });
  }, 60_000);

  it("still applies the separate 30-request login quota after session checks are exhausted", async () => {
    let lastStatus = 0;
    for (let i = 0; i < 30; i++) {
      const res = await request(app).post("/api/auth/sign-in/email").send({});
      lastStatus = res.status;
      expect(res.headers["ratelimit-limit"]).toBe("30");
      if (res.status === 429) break;
    }
    // Empty sign-in body is rejected by Better Auth with 400, not by the rate limiter.
    expect(lastStatus).toBe(400);

    const limited = await request(app).post("/api/auth/sign-in/email").send({});
    expect(limited.status).toBe(429);
    expect(limited.headers["ratelimit-limit"]).toBe("30");
    expect(limited.text).not.toContain(sessionLimitMessage);
  }, 60_000);
});

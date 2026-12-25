import { describe, expect, it, vi } from "vitest";
import { requireAuth, requireRole, signAuthToken } from "./auth.ts";

function mockRes() {
  const res = {
    statusCode: 0,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

async function runAuth(req: Record<string, unknown>) {
  const res = mockRes();
  const next = vi.fn();
  await requireAuth(req as never, res as never, next);
  return { req, res, next };
}

describe("requireAuth", () => {
  it("accepts a valid token and attaches the verified user", async () => {
    const token = await signAuthToken({ userId: "u1", role: "patient" });
    const { req, res, next } = await runAuth({
      headers: { authorization: `Bearer ${token}` },
    });
    expect(next).toHaveBeenCalledOnce();
    expect(res.statusCode).toBe(0);
    expect(req.user).toEqual({ userId: "u1", role: "patient" });
  });

  it("rejects a missing token with 401", async () => {
    const { res, next } = await runAuth({ headers: {} });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it("rejects a tampered token with 401", async () => {
    const token = await signAuthToken({ userId: "u1", role: "patient" });
    const { res, next } = await runAuth({
      headers: { authorization: `Bearer ${token}x` },
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it("rejects a malformed (non-Bearer) header with 401", async () => {
    const { res, next } = await runAuth({ headers: { authorization: "u1" } });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });
});

describe("requireRole", () => {
  it("returns 401 when unauthenticated", () => {
    const res = mockRes();
    const next = vi.fn();
    requireRole("admin")({} as never, res as never, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 for the wrong role (e.g. patient hitting admin)", () => {
    const res = mockRes();
    const next = vi.fn();
    requireRole("admin")(
      { user: { userId: "u1", role: "patient" } } as never,
      res as never,
      next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it("calls next for an allowed role", () => {
    const res = mockRes();
    const next = vi.fn();
    requireRole("patient", "admin")(
      { user: { userId: "u1", role: "patient" } } as never,
      res as never,
      next,
    );
    expect(next).toHaveBeenCalledOnce();
  });
});

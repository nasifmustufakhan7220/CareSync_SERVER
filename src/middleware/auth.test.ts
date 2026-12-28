import { describe, expect, it, vi } from "vitest";
import { checkAccount } from "../lib/account-status.ts";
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

describe("requireAuth account check", () => {
  async function runWithValidToken() {
    const token = await signAuthToken({ userId: "u1", role: "OPERATOR" });
    return runAuth({ headers: { authorization: `Bearer ${token}` } });
  }

  it("rejects an old token with 401 after the role changed", async () => {
    vi.mocked(checkAccount).mockResolvedValueOnce("STALE");
    const { req, res, next } = await runWithValidToken();
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(req.user).toBeUndefined();
  });

  it("rejects a deactivated account with 403", async () => {
    vi.mocked(checkAccount).mockResolvedValueOnce("INACTIVE");
    const { res, next } = await runWithValidToken();
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it("passes a database failure to the error handler, not as 401", async () => {
    const failure = new Error("db down");
    vi.mocked(checkAccount).mockRejectedValueOnce(failure);
    const { res, next } = await runWithValidToken();
    expect(next).toHaveBeenCalledExactlyOnceWith(failure);
    expect(res.statusCode).toBe(0);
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

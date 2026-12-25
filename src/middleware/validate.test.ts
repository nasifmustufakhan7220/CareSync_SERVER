import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { validate } from "./validate.ts";

const schema = z.strictObject({
  name: z.string().trim().min(1),
});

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

async function run(body: unknown) {
  const req = { body } as never;
  const res = mockRes();
  const next = vi.fn();
  await validate(schema)(req, res as never, next);
  return { req: req as { body: unknown }, res, next };
}

describe("validate middleware", () => {
  it("passes valid input through, trimmed, and calls next", async () => {
    const { req, res, next } = await run({ name: "  Ayesha  " });
    expect(next).toHaveBeenCalledOnce();
    expect(req.body).toEqual({ name: "Ayesha" });
    expect(res.statusCode).toBe(0);
  });

  it("rejects a missing required field with 422 and does not call next", async () => {
    const { res, next } = await run({});
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(422);
  });

  it("rejects unexpected properties (mass-assignment attempt)", async () => {
    const { res, next } = await run({ name: "Ayesha", role: "admin" });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(422);
  });

  it("rejects NoSQL-injection-shaped input (object where string belongs)", async () => {
    const { res, next } = await run({ name: { $gt: "" } });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(422);
  });
});

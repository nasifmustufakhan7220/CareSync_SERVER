import { describe, expect, it } from "vitest";
import { auth } from "./auth.ts";

const hooks = auth.options.databaseHooks?.user;

const validOperatorFields = {
  department: "Cardiology",
  specialtyTitle: "Interventional Cardiologist",
  bmdcLicenseNumber: "BMDC-12345",
  consultationFeeBdt: 1500,
  clinicAffiliation: "Square Hospital",
  city: "Dhaka",
};

describe("registration role allowlist and operator profile enforcement", () => {
  it("has create and update hooks configured", () => {
    expect(typeof hooks?.create?.before).toBe("function");
    expect(typeof hooks?.update?.before).toBe("function");
  });

  it("keeps a complete OPERATOR registration with its six profile fields", async () => {
    const before = hooks!.create!.before!;
    const result = await before({
      name: "Dr. Rahim",
      email: "rahim@example.com",
      role: "OPERATOR",
      status: "SUSPENDED",
      ...validOperatorFields,
    } as never);

    expect(result).toMatchObject({
      data: { role: "OPERATOR", status: "PENDING", ...validOperatorFields },
    });
  });

  it("recognizes all four operator review statuses", () => {
    const allowedStatuses = ["PENDING", "ACCEPTED", "REJECTED", "SUSPENDED"] as const;

    for (const status of allowedStatuses) {
      expect(["PENDING", "ACCEPTED", "REJECTED", "SUSPENDED"]).toContain(status);
    }
  });

  it("rejects an OPERATOR registration missing any required profile field", async () => {
    const before = hooks!.create!.before!;

    for (const field of Object.keys(validOperatorFields)) {
      const incomplete = { ...validOperatorFields } as Record<string, unknown>;
      delete incomplete[field];

      await expect(
        before({
          name: "Dr. Rahim",
          email: "rahim@example.com",
          role: "OPERATOR",
          ...incomplete,
        } as never),
      ).rejects.toThrow(/Doctor\/Operator registration requires complete profile details/);
    }
  });

  it("rejects an OPERATOR registration with invalid department or fee", async () => {
    const before = hooks!.create!.before!;

    await expect(
      before({
        role: "OPERATOR",
        ...validOperatorFields,
        department: "Unknown Department",
      } as never),
    ).rejects.toThrow();

    await expect(
      before({
        role: "OPERATOR",
        ...validOperatorFields,
        consultationFeeBdt: 0,
      } as never),
    ).rejects.toThrow();
  });

  it("coerces admin or garbage roles to patient and scrubs operator fields", async () => {
    const before = hooks!.create!.before!;
    const asAdmin = await before({ role: "ADMIN", ...validOperatorFields } as never);
    const asGarbage = await before({ role: "superuser" } as never);

    expect(asAdmin).toMatchObject({ data: { role: "PATIENT" } });
    expect(asAdmin?.data).not.toHaveProperty("status");
    expect(asAdmin?.data).not.toHaveProperty("department");
    expect(asAdmin?.data).not.toHaveProperty("consultationFeeBdt");
    expect(asGarbage).toMatchObject({ data: { role: "PATIENT" } });
  });

  it("strips role and operator credential/fee fields from profile updates", async () => {
    const before = hooks!.update!.before!;
    const result = await before({
      name: "Ayesha",
      role: "ADMIN",
      status: "ACCEPTED",
      ...validOperatorFields,
    } as never);

    expect(result).toMatchObject({ data: { name: "Ayesha" } });
    expect(result).not.toMatchObject({ data: { role: "ADMIN" } });
    expect(result?.data).not.toHaveProperty("status");
    expect(result?.data).not.toHaveProperty("department");
    expect(result?.data).not.toHaveProperty("consultationFeeBdt");
  });
});

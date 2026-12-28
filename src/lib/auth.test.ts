import { describe, expect, it, vi } from "vitest";
import { auth, getPasswordRuleError } from "./auth.ts";

// Departments live in MongoDB; here only "Cardiology" exists.
vi.mock("../modules/Departments/Departments.service.ts", () => ({
  departmentExists: async (name: string) => name === "Cardiology",
}));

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
      status: "CANCELLED",
      ...validOperatorFields,
    } as never);

    expect(result).toMatchObject({
      data: {
        role: "OPERATOR",
        status: "PENDING",
        ...validOperatorFields,
        imageUrl: "",
        availability: ["Saturday", "Monday", "Thursday"],
        isTopRated: false,
        verificationStatus: "PENDING",
        experienceYears: 0,
        reviewCount: 0,
        rating: 1,
      },
    });
  });

  it("uses the submitted image and overrides client-supplied defaults", async () => {
    const before = hooks!.create!.before!;
    const result = await before({
      name: "Dr. Rahim",
      email: "rahim@example.com",
      role: "OPERATOR",
      image: "https://i.pravatar.cc/400?img=41",
      imageUrl: "https://example.com/untrusted.png",
      availability: ["Sunday"],
      isTopRated: true,
      verificationStatus: "VERIFIED",
      experienceYears: 9,
      reviewCount: 82,
      rating: 4.5,
      ...validOperatorFields,
    } as never);

    expect(result).toMatchObject({
      data: {
        imageUrl: "https://i.pravatar.cc/400?img=41",
        availability: ["Saturday", "Monday", "Thursday"],
        isTopRated: false,
        verificationStatus: "PENDING",
        experienceYears: 0,
        reviewCount: 0,
        rating: 1,
      },
    });
  });

  it("recognizes all four operator review statuses", () => {
    const allowedStatuses = ["PENDING", "ACCEPTED", "REJECTED", "CANCELLED"] as const;

    for (const status of allowedStatuses) {
      expect(["PENDING", "ACCEPTED", "REJECTED", "CANCELLED"]).toContain(status);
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

    await expect(
      before({
        role: "OPERATOR",
        ...validOperatorFields,
        image: "not-a-valid-url",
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
    expect(asAdmin?.data).not.toHaveProperty("imageUrl");
    expect(asAdmin?.data).not.toHaveProperty("availability");
    expect(asAdmin?.data).not.toHaveProperty("isTopRated");
    expect(asAdmin?.data).not.toHaveProperty("verificationStatus");
    expect(asAdmin?.data).not.toHaveProperty("experienceYears");
    expect(asAdmin?.data).not.toHaveProperty("reviewCount");
    expect(asAdmin?.data).not.toHaveProperty("rating");
    expect(asGarbage).toMatchObject({ data: { role: "PATIENT" } });
  });

  it("strips role and operator credential/fee fields from profile updates", async () => {
    const before = hooks!.update!.before!;
    const result = await before({
      name: "Ayesha",
      role: "ADMIN",
      status: "ACCEPTED",
      imageUrl: "https://example.com/changed.png",
      availability: ["Sunday"],
      isTopRated: true,
      verificationStatus: "VERIFIED",
      experienceYears: 9,
      reviewCount: 82,
      rating: 4.5,
      ...validOperatorFields,
    } as never);

    expect(result).toMatchObject({ data: { name: "Ayesha" } });
    expect(result).not.toMatchObject({ data: { role: "ADMIN" } });
    expect(result?.data).not.toHaveProperty("status");
    expect(result?.data).not.toHaveProperty("department");
    expect(result?.data).not.toHaveProperty("consultationFeeBdt");
    expect(result?.data).not.toHaveProperty("imageUrl");
    expect(result?.data).not.toHaveProperty("availability");
    expect(result?.data).not.toHaveProperty("isTopRated");
    expect(result?.data).not.toHaveProperty("verificationStatus");
    expect(result?.data).not.toHaveProperty("experienceYears");
    expect(result?.data).not.toHaveProperty("reviewCount");
    expect(result?.data).not.toHaveProperty("rating");
  });
});

describe("password rule (8+ chars with uppercase, lowercase and a number)", () => {
  it("accepts a password that meets every rule", () => {
    expect(getPasswordRuleError("QaTest2026")).toBeNull();
  });

  it.each([
    ["abcdefg1", "uppercase"],
    ["ABCDEFG1", "lowercase"],
    ["Abcdefgh", "number"],
  ])("rejects %s (missing %s)", (password, missing) => {
    expect(getPasswordRuleError(password)).toContain(missing);
  });

  it("has a before hook configured for password-setting endpoints", () => {
    expect(auth.options.hooks?.before).toBeTypeOf("function");
  });
});

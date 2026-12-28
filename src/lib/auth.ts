import { APIError, betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { createAuthMiddleware } from "better-auth/api";
import { client, db } from "../config/db.ts";
import { env } from "../config/env.ts";
import { ACCOUNT_STATUSES } from "./account-status.ts";
import { operatorProfileSchema } from "./validation/operator.schema.ts";
import { departmentExists } from "../modules/Departments/Departments.service.ts";

// Password rule (user decision): at least 8 characters (minPasswordLength below)
// plus at least one uppercase letter, one lowercase letter and one number.
// The client register form shows the same rule; this is the real enforcement.
const PASSWORD_RULES: Array<{ pattern: RegExp; message: string }> = [
  { pattern: /[A-Z]/, message: "Password must include at least one uppercase letter" },
  { pattern: /[a-z]/, message: "Password must include at least one lowercase letter" },
  { pattern: /[0-9]/, message: "Password must include at least one number" },
];

// Better Auth endpoints that set a password, and the body field holding it.
const PASSWORD_FIELD_BY_PATH: Record<string, string> = {
  "/sign-up/email": "password",
  "/change-password": "newPassword",
  "/reset-password": "newPassword",
};

// Returns the first broken rule's message, or null when the password is fine.
export function getPasswordRuleError(password: unknown): string | null {
  if (typeof password !== "string") return null; // Better Auth rejects non-strings itself.
  const broken = PASSWORD_RULES.find((rule) => !rule.pattern.test(password));
  return broken ? broken.message : null;
}

const PUBLIC_REGISTRATION_ROLES = ["PATIENT", "OPERATOR"] as const;
const OPERATOR_STATUSES: Array<"PENDING" | "ACCEPTED" | "REJECTED" | "CANCELLED"> = [
  "PENDING",
  "ACCEPTED",
  "REJECTED",
  "CANCELLED",
];
const VERIFICATION_STATUSES: Array<"PENDING" | "VERIFIED" | "REJECTED" | "CANCELLED"> = [
  "PENDING",
  "VERIFIED",
  "REJECTED",
  "CANCELLED",
];
const DEFAULT_OPERATOR_AVAILABILITY = ["Saturday", "Monday", "Thursday"] as const;

// Operator-only and server-managed fields stored on the Better Auth user document.
const OPERATOR_PROFILE_FIELDS = [
  "department",
  "specialtyTitle",
  "bmdcLicenseNumber",
  "consultationFeeBdt",
  "clinicAffiliation",
  "city",
  "imageUrl",
  "availability",
  "isTopRated",
  "verificationStatus",
  "experienceYears",
  "reviewCount",
  "rating",
  "status",
] as const;

function resolvePublicRole(
  role: unknown,
): (typeof PUBLIC_REGISTRATION_ROLES)[number] {
  return role === "OPERATOR" ? "OPERATOR" : "PATIENT";
}

export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: [env.CLIENT_URL],
  database: mongodbAdapter(db, { client }),
  user: {
    additionalFields: {
      role: {
        type: ["PATIENT", "OPERATOR", "ADMIN"],
        required: false,
        defaultValue: "PATIENT",
        input: true,
      },
      // Optional on the user document because Patients do not have these fields.
      // The create hook requires the six profile fields for every Operator.
      department: { type: "string", required: false, input: true },
      specialtyTitle: { type: "string", required: false, input: true },
      bmdcLicenseNumber: { type: "string", required: false, input: true },
      consultationFeeBdt: { type: "number", required: false, input: true },
      clinicAffiliation: { type: "string", required: false, input: true },
      city: { type: "string", required: false, input: true },
      // These defaults are assigned by the server, never by registration input.
      imageUrl: { type: "string", required: false, input: false },
      availability: { type: "string[]", required: false, input: false },
      isTopRated: { type: "boolean", required: false, input: false },
      verificationStatus: {
        type: VERIFICATION_STATUSES,
        required: false,
        input: false,
      },
      experienceYears: { type: "number", required: false, input: false },
      reviewCount: { type: "number", required: false, input: false },
      rating: { type: "number", required: false, input: false },
      status: { type: OPERATOR_STATUSES, required: false, input: false },
      // Every role has this one. Only an admin can change it.
      accountStatus: { type: [...ACCOUNT_STATUSES], required: false, input: false },
    },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
  },
  hooks: {
    // Runs before every Better Auth endpoint; only password-setting ones are checked.
    before: createAuthMiddleware(async (ctx) => {
      const field = PASSWORD_FIELD_BY_PATH[ctx.path];
      if (!field) return;

      const message = getPasswordRuleError(ctx.body?.[field]);
      if (message) {
        throw new APIError("BAD_REQUEST", { message });
      }
    }),
  },
  socialProviders: {
    google: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          const role = resolvePublicRole(user.role);
          const data: Record<string, unknown> = { ...user, role, accountStatus: "ACTIVE" };

          // Patients must not carry operator-only fields.
          if (role !== "OPERATOR") {
            for (const field of OPERATOR_PROFILE_FIELDS) {
              delete data[field];
            }
            return { data };
          }

          // Server-side enforcement: an OPERATOR account is only created when
          // all six required profile fields pass validation. The optional image
          // URL is validated here and defaults to an empty string.
          const parsed = operatorProfileSchema.safeParse({
            department: user.department,
            specialtyTitle: user.specialtyTitle,
            bmdcLicenseNumber: user.bmdcLicenseNumber,
            consultationFeeBdt: user.consultationFeeBdt,
            clinicAffiliation: user.clinicAffiliation,
            city: user.city,
            imageUrl: user.image ?? "",
          });

          if (!parsed.success) {
            const detail = parsed.error.issues[0]?.message ?? "complete all required fields";
            throw new APIError("BAD_REQUEST", {
              message: `Doctor/Operator registration requires complete profile details: ${detail}`,
            });
          }
          if (!(await departmentExists(parsed.data.department))) {
            throw new APIError("BAD_REQUEST", {
              message: "Doctor/Operator registration requires complete profile details: Select a department",
            });
          }

          return {
            data: {
              ...data,
              ...parsed.data,
              availability: [...DEFAULT_OPERATOR_AVAILABILITY],
              isTopRated: false,
              verificationStatus: "PENDING",
              experienceYears: 0,
              reviewCount: 0,
              rating: 1,
              status: "PENDING",
            },
          };
        },
      },
      update: {
        // Users must not change their role or operator credential/fee fields through
        // profile updates. Admin changes and validated profile edits happen
        // server-side, bypassing this hook.
        before: async (user) => {
          const { role: _ignoredRole, accountStatus: _ignoredAccountStatus, ...rest } = user;
          for (const field of OPERATOR_PROFILE_FIELDS) {
            delete rest[field];
          }
          return { data: rest };
        },
      },
    },
  },
});

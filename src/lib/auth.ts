import { APIError, betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { client, db } from "../config/db.ts";
import { env } from "../config/env.ts";
import { operatorProfileSchema } from "./validation/operator.schema.ts";

const PUBLIC_REGISTRATION_ROLES = ["PATIENT", "OPERATOR"] as const;
const OPERATOR_STATUSES: Array<"PENDING" | "ACCEPTED" | "REJECTED" | "SUSPENDED"> = [
  "PENDING",
  "ACCEPTED",
  "REJECTED",
  "SUSPENDED",
];

// Operator-only profile fields stored on the Better Auth user document.
const OPERATOR_PROFILE_FIELDS = [
  "department",
  "specialtyTitle",
  "bmdcLicenseNumber",
  "consultationFeeBdt",
  "clinicAffiliation",
  "city",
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
      // Optional on the user document because Patients do not have them.
      // The create hook below requires all six whenever role === "OPERATOR".
      department: { type: "string", required: false, input: true },
      specialtyTitle: { type: "string", required: false, input: true },
      bmdcLicenseNumber: { type: "string", required: false, input: true },
      consultationFeeBdt: { type: "number", required: false, input: true },
      clinicAffiliation: { type: "string", required: false, input: true },
      city: { type: "string", required: false, input: true },
      // Review status is set by the server and must never be client-assignable.
      status: { type: OPERATOR_STATUSES, required: false, input: false },
    },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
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
          const data: Record<string, unknown> = { ...user, role };

          // Patients must not carry operator-only fields.
          if (role !== "OPERATOR") {
            for (const field of OPERATOR_PROFILE_FIELDS) {
              delete data[field];
            }
            return { data };
          }

          // Server-side enforcement: an OPERATOR account is only created when
          // all six required profile fields pass validation, so an incomplete
          // signup can never become a login-able email/password account.
          const parsed = operatorProfileSchema.safeParse({
            department: user.department,
            specialtyTitle: user.specialtyTitle,
            bmdcLicenseNumber: user.bmdcLicenseNumber,
            consultationFeeBdt: user.consultationFeeBdt,
            clinicAffiliation: user.clinicAffiliation,
            city: user.city,
          });

          if (!parsed.success) {
            const detail = parsed.error.issues[0]?.message ?? "complete all required fields";
            throw new APIError("BAD_REQUEST", {
              message: `Doctor/Operator registration requires complete profile details: ${detail}`,
            });
          }

          return { data: { ...data, ...parsed.data, status: "PENDING" } };
        },
      },
      update: {
        // Users must not change their role or operator credential/fee fields through
        // profile updates. Admin changes and validated profile edits happen
        // server-side, bypassing this hook.
        before: async (user) => {
          const { role: _ignoredRole, ...rest } = user;
          for (const field of OPERATOR_PROFILE_FIELDS) {
            delete rest[field];
          }
          return { data: rest };
        },
      },
    },
  },
});

import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { client, db } from "../config/db.ts";
import { env } from "../config/env.ts";

// At registration a user may only choose patient or operator.
// "admin" is never self-assignable: the first admin is created directly
// in the database, afterwards an admin changes roles server-side.
const PUBLIC_REGISTRATION_ROLES = ["PATIENT", "OPERATOR"] as const;

function resolvePublicRole(role: unknown): (typeof PUBLIC_REGISTRATION_ROLES)[number] {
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
    },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => ({
          data: { ...user, role: resolvePublicRole(user.role) },
        }),
      },
      update: {
        // Users must not change their own role through profile updates.
        // Admin role changes happen server-side, bypassing this hook.
        before: async (user) => {
          const { role: _ignoredRole, ...rest } = user;
          return { data: rest };
        },
      },
    },
  },
});

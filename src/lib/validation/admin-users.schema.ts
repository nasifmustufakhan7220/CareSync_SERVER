import { z } from "zod";

import { ACCOUNT_STATUSES } from "../account-status.ts";

export const USER_ROLES = ["PATIENT", "OPERATOR", "ADMIN"] as const;
export const VERIFICATION_STATUSES = ["PENDING", "VERIFIED", "REJECTED", "CANCELLED"] as const;
// REVOKE takes the verified badge away from an approved doctor (back to pending review).
export const VERIFICATION_ACTIONS = ["APPROVE", "REJECT", "CANCEL", "REVOKE"] as const;

const pageNumberSchema = z
  .string()
  .regex(/^\d{1,6}$/, "Value must be a positive whole number")
  .transform(Number)
  .refine((value) => value > 0, "Value must be a positive whole number");

// GET /admin/users: optional filters plus the usual page/limit (max 50).
export const adminUsersQuerySchema = z
  .strictObject({
    role: z.enum(USER_ROLES).optional(),
    verificationStatus: z.enum(VERIFICATION_STATUSES).optional(),
    page: pageNumberSchema.optional(),
    limit: pageNumberSchema.optional(),
  })
  .transform((query) => ({
    ...query,
    page: query.page ?? 1,
    limit: Math.min(query.limit ?? 12, 50),
  }));

export const adminUserIdParamSchema = z.strictObject({
  userId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid user ID"),
});

export const verificationActionSchema = z.strictObject({
  action: z.enum(VERIFICATION_ACTIONS),
  // updatedAt of the profile the admin was looking at (see getAdminUser).
  updatedAt: z.iso.datetime().nullable(),
});

export const accountStatusSchema = z.strictObject({
  accountStatus: z.enum(ACCOUNT_STATUSES),
});

export const roleChangeSchema = z.strictObject({
  role: z.enum(USER_ROLES),
});

export type UserRole = (typeof USER_ROLES)[number];
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export type VerificationAction = (typeof VERIFICATION_ACTIONS)[number];
export type AdminUsersQuery = z.infer<typeof adminUsersQuerySchema>;
export type AdminUserIdParam = z.infer<typeof adminUserIdParamSchema>;

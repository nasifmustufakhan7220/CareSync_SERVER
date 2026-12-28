import { ObjectId } from "mongodb";

import { db } from "../config/db.ts";

// Account activation is separate from doctor verification: changing it never
// touches "status" or "verificationStatus".
export const ACCOUNT_STATUSES = ["ACTIVE", "INACTIVE"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

// Users created before this field existed have no value, and count as ACTIVE.
export function toAccountStatus(value: unknown): AccountStatus {
  return value === "INACTIVE" ? "INACTIVE" : "ACTIVE";
}

export type AccountCheck = "OK" | "STALE" | "INACTIVE";

// Compares a verified token with the current user document.
// STALE: the user is gone or their role changed after the token was signed.
export async function checkAccount(userId: string, tokenRole: string): Promise<AccountCheck> {
  if (!ObjectId.isValid(userId)) return "STALE";

  const user = await db
    .collection("user")
    .findOne(
      { _id: new ObjectId(userId) },
      { projection: { _id: 1, role: 1, accountStatus: 1 } },
    );

  if (!user || (user.role ?? "PATIENT") !== tokenRole) return "STALE";
  return toAccountStatus(user.accountStatus) === "INACTIVE" ? "INACTIVE" : "OK";
}

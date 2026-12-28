import { ObjectId, type Filter } from "mongodb";

import { db } from "../../config/db.ts";
import type { AccountStatus } from "../../lib/account-status.ts";
import { AppError } from "../../lib/errors.ts";
import type {
  AdminUsersQuery,
  UserRole,
  VerificationAction,
} from "../../lib/validation/admin-users.schema.ts";
import {
  ADMIN_USER_PROJECTION,
  getMissingProfileFields,
  isApprovedOperator,
  isPendingApplication,
  toAdminUserDetails,
  toAdminUserItem,
  type AdminUserDetails,
  type AdminUserDocument,
  type AdminUserItem,
} from "./AdminUsers.model.ts";

// Both fields always change together, so they can never disagree.
const VERIFICATION_RESULT = {
  APPROVE: { verificationStatus: "VERIFIED", status: "ACCEPTED" },
  REJECT: { verificationStatus: "REJECTED", status: "REJECTED" },
  CANCEL: { verificationStatus: "CANCELLED", status: "CANCELLED" },
  // Badge removed: the doctor waits for review again and can be approved again.
  REVOKE: { verificationStatus: "PENDING", status: "PENDING" },
} as const;

// What the doctor must be right now for each action to be allowed.
const PENDING_STATE = { status: "PENDING", verificationStatus: "PENDING" } as const;
const APPROVED_STATE = { status: "ACCEPTED", verificationStatus: "VERIFIED" } as const;

// Empty doctor fields given to a user who becomes an operator.
const EMPTY_OPERATOR_PROFILE = {
  department: "",
  specialtyTitle: "",
  bmdcLicenseNumber: "",
  consultationFeeBdt: 0,
  clinicAffiliation: "",
  city: "",
  imageUrl: "",
  availability: ["Saturday", "Monday", "Thursday"],
  isTopRated: false,
  experienceYears: 0,
  reviewCount: 0,
  rating: 1,
};

const EMPTY_PROFILE_PROJECTION = Object.fromEntries(
  Object.keys(EMPTY_OPERATOR_PROFILE).map((field) => [field, 1]),
);

const CHANGED_MESSAGE = "This user was changed in the meantime. Check the latest details and try again.";

function users() {
  return db.collection<AdminUserDocument>("user");
}

async function findUser(userId: string): Promise<AdminUserDocument> {
  const user = await users().findOne(
    { _id: new ObjectId(userId) },
    { projection: ADMIN_USER_PROJECTION },
  );
  if (!user) throw new AppError(404, "User not found");
  return user;
}

export async function getAdminUsers(query: AdminUsersQuery): Promise<{
  items: AdminUserItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const filter: Filter<AdminUserDocument> = {};
  if (query.role) filter.role = query.role;
  if (query.verificationStatus) {
    // Only operators have a verification status. $and keeps a chosen role filter.
    filter.$and = [{ role: "OPERATOR" }, { verificationStatus: query.verificationStatus }];
  }

  const [total, documents] = await Promise.all([
    users().countDocuments(filter),
    users()
      .find(filter, { projection: ADMIN_USER_PROJECTION })
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    items: documents.map(toAdminUserItem),
    total,
    page: query.page,
    limit: query.limit,
    totalPages: Math.ceil(total / query.limit),
  };
}

export async function getAdminUser(userId: string, adminId: string): Promise<AdminUserDetails> {
  return toAdminUserDetails(await findUser(userId), adminId);
}

export async function reviewOperator(
  userId: string,
  action: VerificationAction,
  seenUpdatedAt: string | null,
  adminId: string,
): Promise<AdminUserDetails> {
  const user = await findUser(userId);

  if (user.role !== "OPERATOR") {
    throw new AppError(409, "Only doctor/operator accounts can be verified");
  }
  if (action === "REVOKE") {
    if (!isApprovedOperator(user)) {
      throw new AppError(409, "Only a verified doctor's badge can be removed");
    }
  } else if (!isPendingApplication(user)) {
    throw new AppError(409, "Only a pending application can be reviewed");
  }
  const updatedAt = user.updatedAt instanceof Date ? user.updatedAt : null;
  if ((updatedAt?.toISOString() ?? null) !== seenUpdatedAt) {
    throw new AppError(409, CHANGED_MESSAGE);
  }
  if (action === "APPROVE") {
    const missing = getMissingProfileFields(user);
    if (missing.length > 0) {
      throw new AppError(409, `Doctor profile is incomplete: ${missing.join(", ")}`);
    }
  }

  // The filter repeats the rule, so two admins cannot both decide
  // and the doctor cannot change the profile at the same moment.
  const result = await users().updateOne(
    {
      _id: user._id,
      role: "OPERATOR",
      ...(action === "REVOKE" ? APPROVED_STATE : PENDING_STATE),
      updatedAt: updatedAt as Date,
    },
    { $set: { ...VERIFICATION_RESULT[action], updatedAt: new Date() } },
  );
  if (result.matchedCount === 0) throw new AppError(409, CHANGED_MESSAGE);

  return getAdminUser(userId, adminId);
}

export async function setAccountStatus(
  userId: string,
  accountStatus: AccountStatus,
  adminId: string,
): Promise<AdminUserDetails> {
  const user = await findUser(userId);
  const isInactive = user.accountStatus === "INACTIVE";

  if (accountStatus === "INACTIVE") {
    if (isInactive) throw new AppError(409, "Account is already inactive");
    if (!isApprovedOperator(user)) {
      throw new AppError(409, "Only an approved doctor/operator account can be deactivated");
    }
  } else if (!isInactive) {
    throw new AppError(409, "Account is already active");
  }

  // role is in the filter so a role change at the same moment cannot slip through.
  const result = await users().updateOne(
    { _id: user._id, role: user.role },
    { $set: { accountStatus, updatedAt: new Date() } },
  );
  if (result.matchedCount === 0) throw new AppError(409, CHANGED_MESSAGE);

  return getAdminUser(userId, adminId);
}

function countActiveAdmins(excludedId?: ObjectId): Promise<number> {
  return users().countDocuments({
    role: "ADMIN",
    accountStatus: { $ne: "INACTIVE" },
    ...(excludedId ? { _id: { $ne: excludedId } } : {}),
  });
}

export async function changeUserRole(
  userId: string,
  role: UserRole,
  adminId: string,
): Promise<AdminUserDetails> {
  if (userId.toLowerCase() === adminId.toLowerCase()) {
    throw new AppError(403, "You cannot change your own role");
  }

  const user = await findUser(userId);
  const currentRole = user.role ?? "PATIENT";
  if (currentRole === role) throw new AppError(409, "User already has this role");

  if (currentRole === "ADMIN" && (await countActiveAdmins(user._id)) === 0) {
    throw new AppError(409, "The last active admin's role cannot be changed");
  }

  const changes: Record<string, unknown> = { role, updatedAt: new Date() };
  if (role === "OPERATOR") {
    // A new operator always starts unverified. Doctor fields that already exist
    // are kept; missing ones are added empty for the operator to fill in later.
    changes.status = "PENDING";
    changes.verificationStatus = "PENDING";
    const stored = await users().findOne(
      { _id: user._id },
      { projection: EMPTY_PROFILE_PROJECTION },
    );
    for (const [field, value] of Object.entries(EMPTY_OPERATOR_PROFILE)) {
      if ((stored as Record<string, unknown> | null)?.[field] == null) changes[field] = value;
    }
  }

  const result = await users().updateOne(
    { _id: user._id, role: user.role },
    { $set: changes as Partial<AdminUserDocument> },
  );
  if (result.matchedCount === 0) throw new AppError(409, CHANGED_MESSAGE);

  // Two admins could demote each other at the same moment and both pass the check
  // above, so it is repeated after the update and undone if no active admin is left.
  if (currentRole === "ADMIN" && (await countActiveAdmins()) === 0) {
    await users().updateOne({ _id: user._id }, { $set: { role: "ADMIN" } });
    throw new AppError(409, "The last active admin's role cannot be changed");
  }

  return getAdminUser(userId, adminId);
}

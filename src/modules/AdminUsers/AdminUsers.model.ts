import type { ObjectId } from "mongodb";

import { toAccountStatus, type AccountStatus } from "../../lib/account-status.ts";
import type { UserRole, VerificationStatus } from "../../lib/validation/admin-users.schema.ts";
import { operatorProfileSchema } from "../../lib/validation/operator.schema.ts";

export type ApplicationStatus = "PENDING" | "ACCEPTED" | "REJECTED" | "CANCELLED";

// The user fields an admin may read. Passwords live in another collection.
export interface AdminUserDocument {
  _id: ObjectId;
  name?: string;
  email?: string;
  image?: string | null;
  imageUrl?: string | null;
  role?: UserRole;
  createdAt?: Date;
  updatedAt?: Date;
  accountStatus?: AccountStatus;
  status?: ApplicationStatus;
  verificationStatus?: VerificationStatus;
  department?: string;
  specialtyTitle?: string;
  bmdcLicenseNumber?: string;
  consultationFeeBdt?: number;
  clinicAffiliation?: string;
  city?: string;
  experienceYears?: number;
  availability?: string[];
  licenseDocument?: StoredLicenseDocument | null;
}

// Saved on the operator's user document. The file itself lives in GridFS.
export interface StoredLicenseDocument {
  fileId: ObjectId;
  contentType: string;
  size: number;
  uploadedAt: Date;
}

// What clients may know about the file. The file ID is never sent.
export interface LicenseDocumentInfo {
  contentType: string;
  size: number;
  uploadedAt: string;
}

export function toLicenseDocumentInfo(user: AdminUserDocument): LicenseDocumentInfo | null {
  const file = user.licenseDocument;
  if (!file) return null;
  return {
    contentType: file.contentType,
    size: file.size,
    uploadedAt: file.uploadedAt instanceof Date ? file.uploadedAt.toISOString() : "",
  };
}

export const ADMIN_USER_PROJECTION = {
  _id: 1,
  name: 1,
  email: 1,
  image: 1,
  imageUrl: 1,
  role: 1,
  createdAt: 1,
  updatedAt: 1,
  accountStatus: 1,
  status: 1,
  verificationStatus: 1,
  department: 1,
  specialtyTitle: 1,
  bmdcLicenseNumber: 1,
  consultationFeeBdt: 1,
  clinicAffiliation: 1,
  city: 1,
  experienceYears: 1,
  availability: 1,
  licenseDocument: 1,
} as const;

export interface AdminUserItem {
  id: string;
  name: string;
  email: string;
  imageUrl: string | null;
  role: UserRole;
  createdAt: string | null;
  accountStatus: AccountStatus;
  // Null for users who are not operators.
  status: ApplicationStatus | null;
  verificationStatus: VerificationStatus | null;
  department: string | null;
  specialtyTitle: string | null;
}

export interface AdminUserDetails extends AdminUserItem {
  // Sent back with a review, so an admin never approves data they have not seen.
  updatedAt: string | null;
  operatorProfile: {
    bmdcLicenseNumber: string | null;
    consultationFeeBdt: number | null;
    clinicAffiliation: string | null;
    city: string | null;
    experienceYears: number | null;
    availability: string[];
    // The uploaded medical license file, if any (D-015).
    licenseDocument: LicenseDocumentInfo | null;
    // Required doctor fields that are empty or invalid. Approve needs none.
    missingFields: string[];
  } | null;
  // What this admin may do now. The server checks again on every action.
  permissions: {
    canApprove: boolean;
    canRejectOrCancel: boolean;
    canRemoveBadge: boolean;
    canActivate: boolean;
    canDeactivate: boolean;
    canChangeRole: boolean;
  };
}

// The six doctor fields that registration requires, without the optional image.
const requiredProfileSchema = operatorProfileSchema.omit({ imageUrl: true });

export function getMissingProfileFields(user: AdminUserDocument): string[] {
  const parsed = requiredProfileSchema.safeParse({
    department: user.department,
    specialtyTitle: user.specialtyTitle,
    bmdcLicenseNumber: user.bmdcLicenseNumber,
    consultationFeeBdt: user.consultationFeeBdt,
    clinicAffiliation: user.clinicAffiliation,
    city: user.city,
  });
  if (parsed.success) return [];
  return [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
}

export function isPendingApplication(user: AdminUserDocument): boolean {
  return (
    user.role === "OPERATOR" && user.status === "PENDING" && user.verificationStatus === "PENDING"
  );
}

export function isApprovedOperator(user: AdminUserDocument): boolean {
  return (
    user.role === "OPERATOR" && user.status === "ACCEPTED" && user.verificationStatus === "VERIFIED"
  );
}

function toIsoDate(value: unknown): string | null {
  return value instanceof Date ? value.toISOString() : null;
}

export function toAdminUserItem(user: AdminUserDocument): AdminUserItem {
  const isOperator = user.role === "OPERATOR";
  return {
    id: user._id.toString(),
    name: user.name?.trim() || "Unnamed user",
    email: user.email ?? "",
    imageUrl: user.imageUrl?.trim() || user.image?.trim() || null,
    role: user.role ?? "PATIENT",
    createdAt: toIsoDate(user.createdAt),
    accountStatus: toAccountStatus(user.accountStatus),
    status: isOperator ? (user.status ?? null) : null,
    verificationStatus: isOperator ? (user.verificationStatus ?? null) : null,
    department: isOperator ? user.department || null : null,
    specialtyTitle: isOperator ? user.specialtyTitle || null : null,
  };
}

export function toAdminUserDetails(user: AdminUserDocument, adminId: string): AdminUserDetails {
  const item = toAdminUserItem(user);
  const isOperator = item.role === "OPERATOR";
  const missingFields = isOperator ? getMissingProfileFields(user) : [];
  const isPending = isPendingApplication(user);

  return {
    ...item,
    updatedAt: toIsoDate(user.updatedAt),
    operatorProfile: isOperator
      ? {
          bmdcLicenseNumber: user.bmdcLicenseNumber || null,
          consultationFeeBdt: user.consultationFeeBdt || null,
          clinicAffiliation: user.clinicAffiliation || null,
          city: user.city || null,
          experienceYears: user.experienceYears ?? null,
          availability: user.availability ?? [],
          licenseDocument: toLicenseDocumentInfo(user),
          missingFields,
        }
      : null,
    permissions: {
      canApprove: isPending && missingFields.length === 0,
      canRejectOrCancel: isPending,
      // Taking the verified badge away is only possible while the doctor has it.
      canRemoveBadge: isApprovedOperator(user),
      canActivate: item.accountStatus === "INACTIVE",
      canDeactivate: item.accountStatus === "ACTIVE" && isApprovedOperator(user),
      canChangeRole: item.id !== adminId,
    },
  };
}

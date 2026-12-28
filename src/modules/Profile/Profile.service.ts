import { ObjectId } from "mongodb";

import { db } from "../../config/db.ts";
import { AppError } from "../../lib/errors.ts";
import type { UserRole } from "../../lib/validation/admin-users.schema.ts";
import type { UpdateProfileInput } from "../../lib/validation/profile.schema.ts";
import {
  ADMIN_USER_PROJECTION,
  toLicenseDocumentInfo,
  type AdminUserDocument,
  type LicenseDocumentInfo,
  type ApplicationStatus,
} from "../AdminUsers/AdminUsers.model.ts";
import { departmentExists } from "../Departments/Departments.service.ts";

interface ProfileDocument extends AdminUserDocument {
  phone?: string;
  bio?: string;
}

export interface ProfileResponse {
  name: string;
  email: string;
  role: UserRole;
  phone: string;
  bio: string;
  image: string | null;
  // Null for users who are not operators.
  doctor: {
    department: string;
    specialtyTitle: string;
    bmdcLicenseNumber: string;
    consultationFeeBdt: number | null;
    clinicAffiliation: string;
    city: string;
  } | null;
  applicationStatus: ApplicationStatus | null;
  // The operator's uploaded medical license file. Null when there is none.
  licenseDocument: LicenseDocumentInfo | null;
}

const PROFILE_PROJECTION = { ...ADMIN_USER_PROJECTION, phone: 1, bio: 1 } as const;

// An admin approves these three, so changing one needs a new review.
const REVIEWED_FIELDS = ["bmdcLicenseNumber", "department", "specialtyTitle"] as const;

const IMGBB_HOST = "i.ibb.co";

function users() {
  return db.collection<ProfileDocument>("user");
}

function currentImage(user: ProfileDocument): string | null {
  return user.imageUrl?.trim() || user.image?.trim() || null;
}

function toProfile(user: ProfileDocument): ProfileResponse {
  const isOperator = user.role === "OPERATOR";
  return {
    name: user.name ?? "",
    email: user.email ?? "",
    role: user.role ?? "PATIENT",
    phone: user.phone ?? "",
    bio: user.bio ?? "",
    image: currentImage(user),
    doctor: isOperator
      ? {
          department: user.department ?? "",
          specialtyTitle: user.specialtyTitle ?? "",
          bmdcLicenseNumber: user.bmdcLicenseNumber ?? "",
          consultationFeeBdt: user.consultationFeeBdt || null,
          clinicAffiliation: user.clinicAffiliation ?? "",
          city: user.city ?? "",
        }
      : null,
    applicationStatus: isOperator ? (user.status ?? null) : null,
    licenseDocument: isOperator ? toLicenseDocumentInfo(user) : null,
  };
}

async function findProfile(userId: string): Promise<ProfileDocument> {
  const user = await users().findOne(
    { _id: new ObjectId(userId) },
    { projection: PROFILE_PROJECTION },
  );
  if (!user) throw new AppError(404, "Profile not found");
  return user;
}

// userId always comes from the verified JWT, so users only reach their own profile.
export async function getProfile(userId: string): Promise<ProfileResponse> {
  return toProfile(await findProfile(userId));
}

// A new review is needed when a rejected or cancelled doctor saves the profile, or
// when an approved doctor changes something the admin approved.
function needsReview(user: ProfileDocument, doctor: NonNullable<UpdateProfileInput["doctor"]>) {
  if (user.status === "REJECTED" || user.status === "CANCELLED") return true;
  return REVIEWED_FIELDS.some((field) => (user[field] ?? "").trim() !== doctor[field]);
}

export async function updateProfile(
  userId: string,
  input: UpdateProfileInput,
): Promise<ProfileResponse> {
  const user = await findProfile(userId);
  const isOperator = user.role === "OPERATOR";

  if (isOperator && !input.doctor) throw new AppError(422, "Doctor information is required");
  if (!isOperator && input.doctor) {
    throw new AppError(422, "Only doctors/operators have doctor information");
  }
  // The department must be one the admin has created.
  if (input.doctor && !(await departmentExists(input.doctor.department))) {
    throw new AppError(422, "Select a department from the list");
  }

  // A new photo must come from our ImgBB upload. The saved one (for example a
  // Google photo) may stay.
  if (
    input.image &&
    input.image !== currentImage(user) &&
    new URL(input.image).hostname !== IMGBB_HOST
  ) {
    throw new AppError(422, "Upload the photo from the profile page");
  }

  const changes: Partial<ProfileDocument> = {
    name: input.name,
    phone: input.phone,
    bio: input.bio,
    image: input.image,
    updatedAt: new Date(),
  };
  if (input.doctor) {
    Object.assign(changes, input.doctor, { imageUrl: input.image ?? "" });
    if (needsReview(user, input.doctor)) {
      changes.status = "PENDING";
      changes.verificationStatus = "PENDING";
    }
  } else if (user.imageUrl) {
    // Left over from an earlier operator role; it would hide the new photo.
    changes.imageUrl = input.image ?? "";
  }

  // The filter repeats what the rules above were based on. If an admin changed the
  // role or decided the application in the meantime, nothing is saved.
  const result = await users().updateOne(
    {
      _id: user._id,
      role: user.role,
      ...(isOperator
        ? { status: user.status, verificationStatus: user.verificationStatus }
        : {}),
    },
    { $set: changes },
  );
  if (result.matchedCount === 0) {
    throw new AppError(409, "Your account was changed in the meantime. Reload and try again.");
  }

  return getProfile(userId);
}

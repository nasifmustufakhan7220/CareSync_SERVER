import { ObjectId } from "mongodb";

import { db } from "../../config/db.ts";
import { AppError } from "../../lib/errors.ts";
import {
  ADMIN_USER_PROJECTION,
  toLicenseDocumentInfo,
  type AdminUserDocument,
  type LicenseDocumentInfo,
  type StoredLicenseDocument,
} from "../AdminUsers/AdminUsers.model.ts";
import { deleteLicenseFile, readLicenseFile, saveLicenseFile } from "./LicenseDocuments.storage.ts";

// User decision (D-054): PDF, JPG or PNG, at most 4 MB, one file per operator.
export const LICENSE_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export const LICENSE_FILE_MAX_BYTES = 4 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export interface LicenseFile {
  bytes: Buffer;
  contentType: string;
  fileName: string;
}

function users() {
  return db.collection<AdminUserDocument>("user");
}

// Looks at the first bytes of the file itself. The Content-Type header comes
// from the client, so it is never trusted alone.
function detectFileType(bytes: Buffer): string | null {
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  return null;
}

async function findOperator(userId: string): Promise<AdminUserDocument> {
  const user = await users().findOne(
    { _id: new ObjectId(userId) },
    { projection: ADMIN_USER_PROJECTION },
  );
  if (!user || user.role !== "OPERATOR") {
    throw new AppError(404, "Doctor profile not found");
  }
  return user;
}

// Saves the new status together with the document change. The filter repeats
// what we read, so an admin decision made at the same moment is never overwritten.
async function saveDocumentChange(
  user: AdminUserDocument,
  licenseDocument: StoredLicenseDocument | null,
  needsReview: boolean,
): Promise<boolean> {
  const result = await users().updateOne(
    {
      _id: user._id,
      role: "OPERATOR",
      status: user.status,
      verificationStatus: user.verificationStatus,
    },
    {
      $set: {
        licenseDocument,
        updatedAt: new Date(),
        ...(needsReview ? { status: "PENDING" as const, verificationStatus: "PENDING" as const } : {}),
      },
    },
  );
  return result.matchedCount === 1;
}

// Operator uploads (or replaces) the own license document. userId comes from the JWT.
export async function uploadLicenseDocument(
  userId: string,
  declaredType: string,
  bytes: Buffer,
): Promise<LicenseDocumentInfo> {
  if (bytes.length === 0) throw new AppError(422, "The file is empty");
  if (bytes.length > LICENSE_FILE_MAX_BYTES) throw new AppError(413, "The file is too large");

  const contentType = detectFileType(bytes);
  if (!contentType || contentType !== declaredType) {
    throw new AppError(422, "Upload a real PDF, JPG or PNG file");
  }

  const user = await findOperator(userId);
  // The server chooses the stored name; nothing from the client is used.
  const fileId = await saveLicenseFile(`license-${user._id.toString()}.${EXTENSIONS[contentType]}`, bytes);
  const licenseDocument = { fileId, contentType, size: bytes.length, uploadedAt: new Date() };

  // The admin approved the old document, so a new one needs a new review. A
  // rejected or cancelled doctor applies again by sending a new document.
  const needsReview = user.status !== "PENDING";
  if (!(await saveDocumentChange(user, licenseDocument, needsReview))) {
    await deleteLicenseFile(fileId);
    throw new AppError(409, "Your account was changed in the meantime. Reload and try again.");
  }
  if (user.licenseDocument) await deleteLicenseFile(user.licenseDocument.fileId);

  return toLicenseDocumentInfo({ ...user, licenseDocument })!;
}

// Operator removes the own document. An approved doctor then needs a new review.
export async function removeLicenseDocument(userId: string): Promise<void> {
  const user = await findOperator(userId);
  if (!user.licenseDocument) throw new AppError(404, "No license document uploaded");

  const needsReview = user.status === "ACCEPTED";
  if (!(await saveDocumentChange(user, null, needsReview))) {
    throw new AppError(409, "Your account was changed in the meantime. Reload and try again.");
  }
  await deleteLicenseFile(user.licenseDocument.fileId);
}

// Returns the file of one operator. Callers decide who may ask: the operator
// (own ID from the JWT) or an admin (ID from the validated URL).
export async function getLicenseDocument(operatorUserId: string): Promise<LicenseFile> {
  const user = await findOperator(operatorUserId);
  const stored = user.licenseDocument;
  const bytes = stored ? await readLicenseFile(stored.fileId) : null;
  if (!stored || !bytes) throw new AppError(404, "No license document uploaded");

  return {
    bytes,
    contentType: stored.contentType,
    fileName: `license-document.${EXTENSIONS[stored.contentType] ?? "bin"}`,
  };
}

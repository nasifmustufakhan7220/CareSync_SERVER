import { GridFSBucket, type ObjectId } from "mongodb";

import { db } from "../../config/db.ts";

// License files are kept in MongoDB GridFS (D-015), never on a public URL.
function bucket(): GridFSBucket {
  return new GridFSBucket(db, { bucketName: "licenseDocuments" });
}

// Saves the bytes and returns the new file's ID.
export function saveLicenseFile(fileName: string, bytes: Buffer): Promise<ObjectId> {
  return new Promise((resolve, reject) => {
    const upload = bucket().openUploadStream(fileName);
    upload.on("error", reject);
    upload.on("finish", () => resolve(upload.id as ObjectId));
    upload.end(bytes);
  });
}

// Reads the whole file (at most 4 MB). Returns null when it no longer exists.
export async function readLicenseFile(fileId: ObjectId): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of bucket().openDownloadStream(fileId)) {
      chunks.push(chunk as Buffer);
    }
  } catch {
    return null;
  }
  return Buffer.concat(chunks);
}

export async function deleteLicenseFile(fileId: ObjectId): Promise<void> {
  try {
    await bucket().delete(fileId);
  } catch {
    // Already gone: nothing left to remove.
  }
}

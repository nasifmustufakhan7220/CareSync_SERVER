import express, { Router, type Response } from "express";
import { rateLimit } from "express-rate-limit";

import { AppError } from "../../lib/errors.ts";
import { adminUserIdParamSchema } from "../../lib/validation/admin-users.schema.ts";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import {
  getLicenseDocument,
  LICENSE_FILE_MAX_BYTES,
  LICENSE_FILE_TYPES,
  removeLicenseDocument,
  uploadLicenseDocument,
  type LicenseFile,
} from "./LicenseDocuments.service.ts";

// The file is sent only to the signed-in owner or an admin, and never cached.
function sendFile(res: Response, file: LicenseFile): void {
  res
    .status(200)
    .set({
      "Content-Type": file.contentType,
      "Content-Disposition": `inline; filename="${file.fileName}"`,
      "Cache-Control": "private, no-store",
    })
    .send(file.bytes);
}

// Mounted at /api/v1/profile/license-document. Operators only, own document only.
export const licenseDocumentRoutes = Router();
licenseDocumentRoutes.use(requireAuth, requireRole("OPERATOR"));

const uploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user!.userId,
  message: { message: "You have uploaded several files. Please wait a few minutes." },
});

// The file is the request body itself. Only the three allowed types are read,
// and anything over 4 MB is refused with 413 before it is kept in memory.
const readFileBody = express.raw({ type: [...LICENSE_FILE_TYPES], limit: LICENSE_FILE_MAX_BYTES });

licenseDocumentRoutes.put("/", uploadLimiter, readFileBody, async (req, res) => {
  const declaredType = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (!Buffer.isBuffer(req.body)) {
    throw new AppError(415, "Upload a PDF, JPG or PNG file");
  }
  const licenseDocument = await uploadLicenseDocument(req.user!.userId, declaredType, req.body);
  res.status(200).json({ licenseDocument });
});

licenseDocumentRoutes.get("/", async (req, res) => {
  sendFile(res, await getLicenseDocument(req.user!.userId));
});

licenseDocumentRoutes.delete("/", async (req, res) => {
  await removeLicenseDocument(req.user!.userId);
  res.status(200).json({ deleted: true });
});

// Mounted at /api/v1/admin/users. Admins may inspect any operator's document (D-015).
export const adminLicenseDocumentRoutes = Router();

adminLicenseDocumentRoutes.get(
  "/:userId/license-document",
  requireAuth,
  requireRole("ADMIN"),
  validate({ params: adminUserIdParamSchema }),
  async (req, res) => {
    sendFile(res, await getLicenseDocument(req.params.userId as string));
  },
);

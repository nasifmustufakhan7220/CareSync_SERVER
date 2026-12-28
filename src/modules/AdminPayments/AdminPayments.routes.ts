import { Router } from "express";

import {
  adminPaymentsQuerySchema,
  type AdminPaymentsQuery,
} from "../../lib/validation/admin-payments.schema.ts";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import { getAdminPayments } from "./AdminPayments.service.ts";

const router = Router();

// Mounted at /api/v1/admin/payments. Admin only and read only.
router.get(
  "/",
  requireAuth,
  requireRole("ADMIN"),
  validate({ query: adminPaymentsQuerySchema }),
  async (req, res) => {
    res.status(200).json(await getAdminPayments(req.query as unknown as AdminPaymentsQuery));
  },
);

export default router;

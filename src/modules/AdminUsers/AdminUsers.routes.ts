import { Router } from "express";

import {
  accountStatusSchema,
  adminUserIdParamSchema,
  adminUsersQuerySchema,
  roleChangeSchema,
  verificationActionSchema,
} from "../../lib/validation/admin-users.schema.ts";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import {
  changeUserRoleHandler,
  getAdminUserHandler,
  getAdminUsersHandler,
  reviewOperatorHandler,
  setAccountStatusHandler,
} from "./AdminUsers.controller.ts";

const router = Router();

// Mounted at /api/v1/admin/users. The admin check covers every route below.
router.use(requireAuth, requireRole("ADMIN"));

router.get("/", validate({ query: adminUsersQuerySchema }), getAdminUsersHandler);

router.get("/:userId", validate({ params: adminUserIdParamSchema }), getAdminUserHandler);

router.patch(
  "/:userId/verification",
  validate({ params: adminUserIdParamSchema, body: verificationActionSchema }),
  reviewOperatorHandler,
);

router.patch(
  "/:userId/account-status",
  validate({ params: adminUserIdParamSchema, body: accountStatusSchema }),
  setAccountStatusHandler,
);

router.patch(
  "/:userId/role",
  validate({ params: adminUserIdParamSchema, body: roleChangeSchema }),
  changeUserRoleHandler,
);

export default router;

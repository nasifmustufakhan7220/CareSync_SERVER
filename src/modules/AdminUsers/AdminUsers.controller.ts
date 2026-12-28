import type { Request, Response } from "express";

import type { AdminUserIdParam, AdminUsersQuery } from "../../lib/validation/admin-users.schema.ts";
import {
  changeUserRole,
  getAdminUser,
  getAdminUsers,
  reviewOperator,
  setAccountStatus,
} from "./AdminUsers.service.ts";

// Every route runs requireAuth, requireRole("ADMIN") and validate() first, so
// req.user is the verified admin and params/query/body are already parsed.
// Express 5 passes a rejected promise to the global error handler.

export async function getAdminUsersHandler(req: Request, res: Response) {
  res.status(200).json(await getAdminUsers(req.query as unknown as AdminUsersQuery));
}

export async function getAdminUserHandler(req: Request, res: Response) {
  const { userId } = req.params as AdminUserIdParam;
  res.status(200).json(await getAdminUser(userId, req.user!.userId));
}

export async function reviewOperatorHandler(req: Request, res: Response) {
  const { userId } = req.params as AdminUserIdParam;
  res.status(200).json(await reviewOperator(userId, req.body.action, req.body.updatedAt, req.user!.userId));
}

export async function setAccountStatusHandler(req: Request, res: Response) {
  const { userId } = req.params as AdminUserIdParam;
  res.status(200).json(await setAccountStatus(userId, req.body.accountStatus, req.user!.userId));
}

export async function changeUserRoleHandler(req: Request, res: Response) {
  const { userId } = req.params as AdminUserIdParam;
  res.status(200).json(await changeUserRole(userId, req.body.role, req.user!.userId));
}

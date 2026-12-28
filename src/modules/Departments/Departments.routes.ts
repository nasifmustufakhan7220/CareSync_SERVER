import { Router } from "express";

import {
  deleteDepartmentQuerySchema,
  departmentBodySchema,
  departmentIdParamsSchema,
  type DeleteDepartmentQuery,
  type DepartmentBody,
  type DepartmentIdParams,
} from "../../lib/validation/departments.schema.ts";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import {
  createDepartment,
  deleteDepartment,
  listDepartments,
  updateDepartment,
} from "./Departments.service.ts";

// Mounted at /api/v1/departments. Public: anyone can read the department list.
export const publicDepartmentsRoutes = Router();

publicDepartmentsRoutes.get("/", async (_req, res) => {
  res.status(200).json({ departments: await listDepartments("public") });
});

// Mounted at /api/v1/admin/departments. Every route: valid JWT (401) + ADMIN role (403).
export const adminDepartmentsRoutes = Router();
adminDepartmentsRoutes.use(requireAuth, requireRole("ADMIN"));

adminDepartmentsRoutes.get("/", async (_req, res) => {
  res.status(200).json({ departments: await listDepartments("admin") });
});

adminDepartmentsRoutes.post("/", validate(departmentBodySchema), async (req, res) => {
  res.status(201).json({ department: await createDepartment(req.body as DepartmentBody) });
});

adminDepartmentsRoutes.patch(
  "/:departmentId",
  validate({ params: departmentIdParamsSchema, body: departmentBodySchema }),
  async (req, res) => {
    const { departmentId } = req.params as DepartmentIdParams;
    await updateDepartment(departmentId, req.body as DepartmentBody);
    res.status(200).json({ departments: await listDepartments("admin") });
  },
);

adminDepartmentsRoutes.delete(
  "/:departmentId",
  validate({ params: departmentIdParamsSchema, query: deleteDepartmentQuerySchema }),
  async (req, res) => {
    const { departmentId } = req.params as DepartmentIdParams;
    const { reassignTo } = req.query as unknown as DeleteDepartmentQuery;
    await deleteDepartment(departmentId, reassignTo);
    res.status(200).json({ departments: await listDepartments("admin") });
  },
);

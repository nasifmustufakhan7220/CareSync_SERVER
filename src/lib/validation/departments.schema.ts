import { z } from "zod";

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid department ID");

// A department name is shown publicly and given to the AI assistant, so only
// letters, spaces, "&" and "-" are allowed.
const fields = {
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(60, "Name must be at most 60 characters")
    .regex(/^[A-Za-z][A-Za-z &-]*$/, "Use letters, spaces, & and - only"),
  description: z.string().trim().max(200, "Description must be at most 200 characters").default(""),
};

// POST and PATCH send the same two fields. Anything else is rejected.
export const departmentBodySchema = z.strictObject(fields);

export const departmentIdParamsSchema = z.strictObject({ departmentId: objectId });

// DELETE /:departmentId?reassignTo=<another department's ID>
export const deleteDepartmentQuerySchema = z.strictObject({ reassignTo: objectId.optional() });

export type DepartmentBody = z.infer<typeof departmentBodySchema>;
export type DepartmentIdParams = z.infer<typeof departmentIdParamsSchema>;
export type DeleteDepartmentQuery = z.infer<typeof deleteDepartmentQuerySchema>;

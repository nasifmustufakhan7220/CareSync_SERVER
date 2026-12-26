import { z } from "zod"

const optionalSearchTextSchema = z
  .string()
  .trim()
  .max(100, "Search text must be at most 100 characters")
  .optional()
  .transform((value) => value || undefined)

const optionalFeeQuerySchema = z
  .string()
  .regex(/^\d+$/, "Fee must be a whole number of BDT")
  .transform(Number)
  .refine(
    (value) => Number.isSafeInteger(value) && value <= 100000,
    "Fee must be between 0 and 100000 BDT"
  )
  .optional()

const optionalPositiveIntegerQuerySchema = z
  .string()
  .regex(/^\d+$/, "Value must be a positive whole number")
  .transform(Number)
  .refine(
    (value) => Number.isSafeInteger(value) && value > 0,
    "Value must be a positive whole number"
  )
  .optional()

export const allDoctorsSearchQuerySchema = z
  .strictObject({
    department: optionalSearchTextSchema,
    condition: optionalSearchTextSchema,
    location: optionalSearchTextSchema,
    minFee: optionalFeeQuerySchema,
    maxFee: optionalFeeQuerySchema,
    sortBy: z.enum(["rating", "fee", "name"]).optional(),
    sortOrder: z.enum(["asc", "desc"]).optional(),
    page: optionalPositiveIntegerQuerySchema,
    limit: optionalPositiveIntegerQuerySchema,
  })
  .transform((query) => {
    const sortBy = query.sortBy ?? "rating"
    const sortOrder = query.sortOrder ?? (sortBy === "rating" ? "desc" : "asc")

    return {
      ...query,
      sortBy,
      sortOrder,
      page: query.page ?? 1,
      limit: Math.min(query.limit ?? 12, 50),
    }
  })

export type AllDoctorsSearchQuery = z.infer<typeof allDoctorsSearchQuerySchema>

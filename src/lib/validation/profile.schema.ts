import { z } from "zod";

import { operatorProfileSchema } from "./operator.schema.ts";

// The six doctor fields. The photo is sent separately as "image".
export const doctorFieldsSchema = operatorProfileSchema.omit({ imageUrl: true });

// PATCH /profile sends the whole form. Unknown fields such as role, email or
// status are rejected.
export const updateProfileSchema = z.strictObject({
  name: z.string().trim().min(1, "Name is required").max(100, "Name is too long"),
  // Bangladeshi mobile number, with or without +88. Stored as 01XXXXXXXXX.
  phone: z
    .string()
    .trim()
    .regex(/^(?:\+?88)?01[3-9]\d{8}$/, "Enter a valid Bangladeshi mobile number")
    .transform((value) => value.slice(-11)),
  bio: z.string().trim().max(500, "Bio must be at most 500 characters"),
  image: z.url({ protocol: /^https$/, message: "Invalid photo URL" }).max(2048).nullable(),
  doctor: doctorFieldsSchema.optional(),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

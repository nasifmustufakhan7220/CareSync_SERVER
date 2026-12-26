import { z } from "zod";

// Six departments confirmed by D-013 and the assignment PDF.
export const DEPARTMENTS = [
  "Cardiology",
  "Neurology",
  "Pediatrics",
  "Dermatology",
  "Orthopedics",
  "General Medicine",
] as const;

// Server-side allowlist for the extra fields required when registering as an Operator.
// Patients do not have these fields; the auth database hook enforces them for OPERATOR.
export const operatorProfileSchema = z.strictObject({
  department: z.enum(DEPARTMENTS, { message: "Select a department" }),
  specialtyTitle: z
    .string()
    .trim()
    .min(2, "Speciality title must be at least 2 characters")
    .max(100, "Speciality title is too long"),
  bmdcLicenseNumber: z
    .string()
    .trim()
    .min(3, "BMDC/License number must be at least 3 characters")
    .max(50, "BMDC/License number is too long"),
  consultationFeeBdt: z
    .number()
    .int("Consultation fee must be a whole number of BDT")
    .min(1, "Consultation fee must be at least 1 BDT")
    .max(100000, "Consultation fee must be at most 100000 BDT"),
  clinicAffiliation: z
    .string()
    .trim()
    .min(2, "Clinic affiliation must be at least 2 characters")
    .max(100, "Clinic affiliation is too long"),
  city: z
    .string()
    .trim()
    .min(2, "City must be at least 2 characters")
    .max(100, "City is too long"),
  imageUrl: z
    .string()
    .trim()
    .url("Enter a valid profile image URL")
    .or(z.literal(""))
    .default(""),
});

export type OperatorProfileInput = z.infer<typeof operatorProfileSchema>;

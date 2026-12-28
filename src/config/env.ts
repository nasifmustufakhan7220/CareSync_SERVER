import "dotenv/config";
import { z } from "zod";

// Single place where environment variables are read and validated.
// If a required variable is missing or invalid, startup fails immediately
// instead of running with silently broken security configuration.
// Optional values: an empty line in .env counts as "not set".
const optionalText = z
  .string()
  .trim()
  .optional()
  .transform((value) => value || undefined);

const envSchema = z.object({
  DB_USER: z.string().trim().min(1),
  DB_PASSWORD: z.string().trim().min(1),
  BETTER_AUTH_URL: z.url(),
  BETTER_AUTH_SECRET: z.string().trim().min(1),
  CLIENT_URL: z.url(),
  GOOGLE_CLIENT_ID: z.string().trim().min(1),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1),
  // Without these two, everything works except online payment.
  SSLCOMMERZ_STORE_ID: optionalText,
  SSLCOMMERZ_STORE_PASSWORD: optionalText,
  // Without these two, everything works except the AI Health Assistant.
  GEMENIE_API_KEY: optionalText,
  GEMENIE_AI_MODEL: optionalText,
  // Anything except "true" uses the sandbox (test money).
  SSLCOMMERZ_LIVE: optionalText.transform((value) => value === "true"),
});

export type Env = z.infer<typeof envSchema>;

export const env: Env = envSchema.parse(process.env);

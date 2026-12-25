import "dotenv/config";
import { z } from "zod";

// Single place where environment variables are read and validated.
// If a required variable is missing or invalid, startup fails immediately
// instead of running with silently broken security configuration.
const envSchema = z.object({
  DB_USER: z.string().trim().min(1),
  DB_PASSWORD: z.string().trim().min(1),
  BETTER_AUTH_URL: z.url(),
  BETTER_AUTH_SECRET: z.string().trim().min(1),
  CLIENT_URL: z.url(),
  GOOGLE_CLIENT_ID: z.string().trim().min(1),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1),
});

export type Env = z.infer<typeof envSchema>;

export const env: Env = envSchema.parse(process.env);

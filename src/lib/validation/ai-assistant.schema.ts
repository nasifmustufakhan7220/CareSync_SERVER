import { z } from "zod";

// POST /ai-assistant/messages: one text message. Extra fields are rejected.
export const aiMessageSchema = z.strictObject({
  message: z
    .string()
    .trim()
    .min(1, "Message is required")
    .max(1000, "Message must be at most 1000 characters"),
});

export type AiMessageInput = z.infer<typeof aiMessageSchema>;

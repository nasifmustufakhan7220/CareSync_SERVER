import { Router } from "express";
import { rateLimit } from "express-rate-limit";

import { aiMessageSchema, type AiMessageInput } from "../../lib/validation/ai-assistant.schema.ts";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import { clearChatMessages, getChatMessages, sendChatMessage } from "./AiAssistant.service.ts";

const router = Router();

// Mounted at /api/v1/ai-assistant. Patients only; every route uses the patient from the JWT.
router.use(requireAuth, requireRole("PATIENT"));

// Each AI answer costs money, so one patient may send 20 messages in 10 minutes.
const messageLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user!.userId,
  message: { message: "You have sent many messages. Please wait a few minutes." },
});

router.get("/messages", async (req, res) => {
  res.status(200).json({ messages: await getChatMessages(req.user!.userId) });
});

router.post("/messages", messageLimiter, validate({ body: aiMessageSchema }), async (req, res) => {
  const { message } = req.body as AiMessageInput;
  res.status(201).json({ messages: await sendChatMessage(req.user!.userId, message) });
});

router.delete("/messages", async (req, res) => {
  res.status(200).json({ deleted: await clearChatMessages(req.user!.userId) });
});

export default router;

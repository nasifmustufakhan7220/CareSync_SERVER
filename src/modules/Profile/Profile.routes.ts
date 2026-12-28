import { Router } from "express";

import { updateProfileSchema } from "../../lib/validation/profile.schema.ts";
import { requireAuth } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import { getProfileHandler, updateProfileHandler } from "./Profile.controller.ts";

const router = Router();

// Mounted at /api/v1/profile. Every role may use it, but only for their own profile.
router.get("/", requireAuth, getProfileHandler);
router.patch("/", requireAuth, validate({ body: updateProfileSchema }), updateProfileHandler);

export default router;

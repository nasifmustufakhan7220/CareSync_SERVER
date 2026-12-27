import { Router } from "express";

import { listPublicConsultationSlotsQuerySchema } from "../../lib/validation/consultation-slots.schema.ts";
import { validate } from "../../middleware/validate.ts";
import { getPublicDoctorSlotsHandler } from "./PublicSlot.controller.ts";

const router = Router();

// Public route (D-036): no JWT. The strict query (doctorId only, ObjectId format)
// is validated before any database query; invalid input returns 422.
router.get(
  "/",
  validate({ query: listPublicConsultationSlotsQuerySchema }),
  getPublicDoctorSlotsHandler,
);

export default router;

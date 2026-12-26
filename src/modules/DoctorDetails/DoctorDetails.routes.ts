import { Router } from "express";

import { doctorIdParamSchema } from "../../lib/validation/all-doctors.schema.ts";
import { validate } from "../../middleware/validate.ts";
import { getDoctorByIdHandler } from "./DoctorDetails.controller.ts";

const router = Router();

// Public route (D-023): validated ObjectId param before any database query.
router.get(
  "/:id",
  validate({ params: doctorIdParamSchema }),
  getDoctorByIdHandler,
);

export default router;

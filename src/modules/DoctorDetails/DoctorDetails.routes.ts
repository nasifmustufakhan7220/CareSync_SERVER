import { Router } from "express";

import { doctorIdParamSchema } from "../../lib/validation/all-doctors.schema.ts";
import { validate } from "../../middleware/validate.ts";
import { getPublicReviewsHandler } from "../Reviews/Reviews.controller.ts";
import { getDoctorByIdHandler } from "./DoctorDetails.controller.ts";

const router = Router();

// Public route (D-023): validated ObjectId param before any database query.
router.get(
  "/:id",
  validate({ params: doctorIdParamSchema }),
  getDoctorByIdHandler,
);

// Public: latest written reviews of the doctor (D-044).
router.get("/:id/reviews", validate({ params: doctorIdParamSchema }), getPublicReviewsHandler);

export default router;

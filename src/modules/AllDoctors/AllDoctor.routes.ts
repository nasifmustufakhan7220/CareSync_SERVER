import { Router } from "express";

import { validate } from "../../middleware/validate.ts";
import { allDoctorsSearchQuerySchema } from "../../lib/validation/all-doctors.schema.ts";
import { getAllDoctorsHandler } from "./AllDoctor.controller.ts";

const router = Router();

router.get(
  "/",
  validate({ query: allDoctorsSearchQuerySchema }),
  getAllDoctorsHandler,
);

export default router;

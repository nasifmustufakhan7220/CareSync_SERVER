import { Router } from "express";
import { getFeaturedMedicalSpecialistsHandler } from "./MedicalSpecialists.controller.ts";

const router = Router();

router.get("/featured", getFeaturedMedicalSpecialistsHandler);

export default router;

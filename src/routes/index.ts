import { Router } from "express";
import featuredMedicalSpecialistsRoutes from "../modules/FeaturedMedicalSpecialists/MedicalSpecialists.routes.ts";

const router = Router();

router.use("/doctors", featuredMedicalSpecialistsRoutes);

export default router;
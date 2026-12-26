import { Router } from "express";
import featuredMedicalSpecialistsRoutes from "../modules/FeaturedMedicalSpecialists/MedicalSpecialists.routes.ts";
import allDoctorsRoutes from "../modules/AllDoctors/AllDoctor.routes.ts";

const router = Router();

router.use("/doctors", featuredMedicalSpecialistsRoutes);
router.use("/all-doctors", allDoctorsRoutes);

export default router;
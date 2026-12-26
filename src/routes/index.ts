import { Router } from "express";
import featuredMedicalSpecialistsRoutes from "../modules/FeaturedMedicalSpecialists/MedicalSpecialists.routes.ts";
import allDoctorsRoutes from "../modules/AllDoctors/AllDoctor.routes.ts";
import doctorDetailsRoutes from "../modules/DoctorDetails/DoctorDetails.routes.ts";

const router = Router();

router.use("/doctors", featuredMedicalSpecialistsRoutes);
router.use("/all-doctors", allDoctorsRoutes);
router.use("/all-doctors", doctorDetailsRoutes);

export default router;
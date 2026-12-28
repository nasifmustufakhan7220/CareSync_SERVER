import { Router } from "express";
import featuredMedicalSpecialistsRoutes from "../modules/FeaturedMedicalSpecialists/MedicalSpecialists.routes.ts";
import allDoctorsRoutes from "../modules/AllDoctors/AllDoctor.routes.ts";
import doctorDetailsRoutes from "../modules/DoctorDetails/DoctorDetails.routes.ts";
import operatorSlotsRoutes from "../modules/ConsultationSlots/ConsultationSlot.routes.ts";
import authTokenRoutes from "../modules/AuthToken/AuthToken.routes.ts";
import publicSlotsRoutes from "../modules/PublicSlots/PublicSlot.routes.ts";
import bookingRoutes from "../modules/Booking/Booking.routes.ts";
import operatorQueueRoutes from "../modules/OperatorQueue/OperatorQueue.routes.ts";
import patientAppointmentsRoutes from "../modules/PatientAppointments/PatientAppointments.routes.ts";
import adminUsersRoutes from "../modules/AdminUsers/AdminUsers.routes.ts";
import {
  adminLicenseDocumentRoutes,
  licenseDocumentRoutes,
} from "../modules/LicenseDocuments/LicenseDocuments.routes.ts";
import profileRoutes from "../modules/Profile/Profile.routes.ts";
import { patientPaymentsRoutes, paymentCallbackRoutes } from "../modules/Payments/Payments.routes.ts";
import operatorAnalyticsRoutes from "../modules/OperatorAnalytics/OperatorAnalytics.routes.ts";
import adminAnalyticsRoutes from "../modules/AdminAnalytics/AdminAnalytics.routes.ts";
import adminPaymentsRoutes from "../modules/AdminPayments/AdminPayments.routes.ts";
import aiAssistantRoutes from "../modules/AiAssistant/AiAssistant.routes.ts";
import { adminDepartmentsRoutes, publicDepartmentsRoutes } from "../modules/Departments/Departments.routes.ts";
import {
  operatorPrescriptionRoutes,
  patientPrescriptionRoutes,
} from "../modules/Prescriptions/Prescriptions.routes.ts";
import {
  adminSupportTicketsRoutes,
  supportTicketsRoutes,
} from "../modules/SupportTickets/SupportTickets.routes.ts";

const router = Router();

router.use("/doctors", featuredMedicalSpecialistsRoutes);
router.use("/all-doctors", allDoctorsRoutes);
router.use("/all-doctors", doctorDetailsRoutes);
router.use("/operator/slots", operatorSlotsRoutes);
router.use("/auth", authTokenRoutes);
router.use("/slots", publicSlotsRoutes);
router.use("/booking", bookingRoutes);
router.use("/operator/queue", operatorQueueRoutes);
router.use("/patient/appointments", patientAppointmentsRoutes);
router.use("/admin/users", adminLicenseDocumentRoutes);
router.use("/admin/users", adminUsersRoutes);
router.use("/admin/payments", adminPaymentsRoutes);
router.use("/profile/license-document", licenseDocumentRoutes);
router.use("/profile", profileRoutes);
router.use("/patient/payments", patientPaymentsRoutes);
router.use("/payments/sslcommerz", paymentCallbackRoutes);
router.use("/analytics", operatorAnalyticsRoutes);
router.use("/analytics", adminAnalyticsRoutes);
router.use("/ai-assistant", aiAssistantRoutes);
router.use("/departments", publicDepartmentsRoutes);
router.use("/admin/departments", adminDepartmentsRoutes);
router.use("/operator/queue", operatorPrescriptionRoutes);
router.use("/patient/appointments", patientPrescriptionRoutes);
router.use("/support-tickets", supportTicketsRoutes);
router.use("/admin/support-tickets", adminSupportTicketsRoutes);

// The assignment names these paths without "/v1": /api/analytics/operator,
// /api/appointments, /api/slots and /api/admin/*. They are extra addresses for the
// same routers as above, so the JWT, role and validation checks are identical.
export const assignmentPathsRouter = Router();

assignmentPathsRouter.use("/analytics", operatorAnalyticsRoutes);
assignmentPathsRouter.use("/analytics", adminAnalyticsRoutes);
assignmentPathsRouter.use("/appointments", patientAppointmentsRoutes);
assignmentPathsRouter.use("/appointments", patientPrescriptionRoutes);
assignmentPathsRouter.use("/slots", operatorSlotsRoutes);
assignmentPathsRouter.use("/admin/users", adminLicenseDocumentRoutes);
assignmentPathsRouter.use("/admin/users", adminUsersRoutes);
assignmentPathsRouter.use("/admin/payments", adminPaymentsRoutes);
assignmentPathsRouter.use("/admin/departments", adminDepartmentsRoutes);
assignmentPathsRouter.use("/admin/support-tickets", adminSupportTicketsRoutes);

export default router;
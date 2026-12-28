import { z } from "zod";

// The only three consultation progress values an appointment can have.
export const CONSULTATION_PROGRESS_VALUES = ["PENDING", "IN_PROGRESS", "COMPLETED"] as const;

export type ConsultationProgress = (typeof CONSULTATION_PROGRESS_VALUES)[number];

// URL params for PATCH /operator/queue/:appointmentId/progress.
// A MongoDB ObjectId is exactly 24 hexadecimal characters.
export const appointmentIdParamsSchema = z.strictObject({
  appointmentId: z
    .string()
    .regex(/^[a-f\d]{24}$/i, "Invalid appointment ID"),
});

// Request body for updating consultation progress.
// strictObject rejects any extra field (for example doctorId or status).
export const updateConsultationProgressSchema = z.strictObject({
  consultationProgress: z.enum(CONSULTATION_PROGRESS_VALUES, {
    message: "Consultation progress must be PENDING, IN_PROGRESS, or COMPLETED",
  }),
});

// Attendance of the patient at the consultation. Not marked yet = no value stored.
export const ATTENDANCE_VALUES = ["ATTENDED", "NOT_ATTENDED"] as const;

export type Attendance = (typeof ATTENDANCE_VALUES)[number];

// Request body for marking attendance. strictObject rejects any extra field.
export const updateAttendanceSchema = z.strictObject({
  attendance: z.enum(ATTENDANCE_VALUES, {
    message: "Attendance must be ATTENDED or NOT_ATTENDED",
  }),
});

export type AppointmentIdParams = z.infer<typeof appointmentIdParamsSchema>;
export type UpdateAttendanceInput = z.infer<typeof updateAttendanceSchema>;
export type UpdateConsultationProgressInput = z.infer<typeof updateConsultationProgressSchema>;

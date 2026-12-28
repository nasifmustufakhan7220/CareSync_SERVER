import { z } from "zod";

// Request body for POST /booking/createBooking.
// strictObject rejects any extra field (for example status, paymentStatus,
// feeBdt or patientId), so the client can never set them.
export const createBookingSchema = z.strictObject({
  // A MongoDB ObjectId is exactly 24 hexadecimal characters.
  slotId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid slot ID"),
  // The client form sends this, but the server always uses the slot's own mode.
  consultationMode: z.enum(["IN_PERSON", "ONLINE"]).optional(),
  contactPhone: z.string().trim().min(1, "Contact phone is required"),
  symptoms: z.string().trim().min(1, "Symptoms are required"),
  medicalHistory: z.string().trim().optional(),
});

export type CreateBookingBody = z.infer<typeof createBookingSchema>;

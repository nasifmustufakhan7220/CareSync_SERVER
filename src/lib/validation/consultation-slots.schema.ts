import { z } from "zod";

// Slot dates and times are stored as plain strings in Asia/Dhaka (D-020).
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD format")
  .refine((value) => {
    const [year, month, day] = value.split("-").map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return (
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day
    );
  }, "Date must be a real calendar date");

const timeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must use HH:mm format");

// Strict object: the client may send ONLY these four fields. Any identity or
// relationship field (doctorId, doctorName, clinicAffiliation, consultationFee, operatorId,
// role, status, ...) is rejected before the handler runs.
export const createConsultationSlotSchema = z
  .strictObject({
    date: dateSchema,
    startTime: timeSchema,
    endTime: timeSchema,
    consultationMode: z.enum(["IN_PERSON", "ONLINE"]),
  })
  .refine((slot) => slot.endTime > slot.startTime, {
    path: ["endTime"],
    message: "End time must be after start time",
  });

export type CreateConsultationSlotInput = z.infer<typeof createConsultationSlotSchema>;

// PATCH /operator/slots/:slotId uses the same four fields as creating a slot.
export const updateConsultationSlotSchema = createConsultationSlotSchema;

// URL params for editing or removing one slot.
export const slotIdParamsSchema = z.strictObject({
  slotId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid slot ID"),
});

export type SlotIdParams = z.infer<typeof slotIdParamsSchema>;

// The operator slot-list endpoint does not accept query parameters.
// In particular, doctorId/operatorId cannot be supplied to select another user's slots.
export const listOperatorConsultationSlotsQuerySchema = z.strictObject({});

// Query for the public GET /api/v1/slots endpoint (D-036).
// Only doctorId is accepted. It must be a MongoDB ObjectId hex string, so untrusted
// values (objects such as { "$gt": "" }, arrays from repeated parameters, or other
// strings) never reach ObjectId construction or the database query.
// Any other query parameter is rejected by the strict object.
export const listPublicConsultationSlotsQuerySchema = z.strictObject({
  doctorId: z
    .string()
    .regex(/^[a-f\d]{24}$/i, "Doctor ID must be a 24-character hexadecimal ObjectId"),
});

export type ListPublicConsultationSlotsQuery = z.infer<
  typeof listPublicConsultationSlotsQuerySchema
>;

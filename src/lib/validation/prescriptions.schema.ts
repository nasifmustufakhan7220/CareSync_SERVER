import { z } from "zod";

const requiredText = (label: string) =>
  z.string().trim().min(1, `${label} is required`).max(100, `${label} must be at most 100 characters`);

// One medicine line of a prescription (D-015 structured fields).
const medicationSchema = z.strictObject({
  name: requiredText("Medicine name"),
  dosage: requiredText("Dosage"),
  frequency: requiredText("Frequency"),
  duration: requiredText("Duration"),
  instructions: z.string().trim().max(300, "Instructions must be at most 300 characters").default(""),
});

// PUT body. The doctor's name, registration number, patient and date are set by
// the server, so sending them (or any other field) is rejected.
export const savePrescriptionSchema = z
  .strictObject({
    medications: z.array(medicationSchema).max(20, "At most 20 medicines"),
    consultationNotes: z.string().trim().max(5000, "Notes must be at most 5000 characters"),
  })
  .refine((value) => value.medications.length > 0 || value.consultationNotes.length > 0, {
    message: "Add at least one medicine or a consultation note",
  });

export type SavePrescriptionInput = z.infer<typeof savePrescriptionSchema>;

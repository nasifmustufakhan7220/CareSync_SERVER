import type { ObjectId } from "mongodb";
export interface CreateBookingInput {
    _id: ObjectId;
    doctorId: string;
    slotId: string;
    consultationMode: "IN_PERSON" | "ONLINE";
    contactPhone: string;
    symptoms: string;
    medicalHistory: string;
    consultationFeeBdt: number;
    paymentStatus: "PENDING" | "PAID" | "FAILED";
    createdAt: Date;
    updatedAt: Date;
    patientId: ObjectId;
}
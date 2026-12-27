import type { ObjectId } from "mongodb";

import type { CreateConsultationSlotInput } from "../../lib/validation/consultation-slots.schema.ts";

export type ConsultationMode = CreateConsultationSlotInput["consultationMode"];
export type ConsultationSlotStatus = "Available";

// Document shape stored in the dedicated `consultationSlots` collection.
// doctorId and createdBy.operatorId are ObjectIds referencing the Better Auth
// `user` document of the OPERATOR (who is also the doctor).
export interface ConsultationSlotDocument {
  _id: ObjectId;
  doctorId: ObjectId;
  doctorName: string;
  clinicAffiliation: string;
  date: string;
  startTime: string;
  endTime: string;
  consultationFee: number;
  consultationMode: ConsultationMode;
  createdBy: {
    operatorId: ObjectId;
  };
  status: ConsultationSlotStatus;
  createdAt: Date;
  updatedAt: Date;
}

// JSON-safe response shape: ObjectIds become strings, Dates become ISO strings.
export interface ConsultationSlotResponse {
  id: string;
  doctorId: string;
  doctorName: string;
  clinicAffiliation: string;
  date: string;
  startTime: string;
  endTime: string;
  consultationFee: number;
  consultationMode: ConsultationMode;
  createdBy: {
    operatorId: string;
  };
  status: ConsultationSlotStatus;
  createdAt: string;
  updatedAt: string;
}

export function toConsultationSlotResponse(
  slot: ConsultationSlotDocument,
): ConsultationSlotResponse {
  return {
    id: slot._id.toString(),
    doctorId: slot.doctorId.toString(),
    doctorName: slot.doctorName,
    clinicAffiliation: slot.clinicAffiliation,
    date: slot.date,
    startTime: slot.startTime,
    endTime: slot.endTime,
    consultationFee: slot.consultationFee,
    consultationMode: slot.consultationMode,
    createdBy: { operatorId: slot.createdBy.operatorId.toString() },
    status: slot.status,
    createdAt: slot.createdAt.toISOString(),
    updatedAt: slot.updatedAt.toISOString(),
  };
}

// Public list response contains only fields needed by the Operator dashboard.
// MongoDB ObjectIds and Dates are converted to JSON-safe strings.
export interface OperatorConsultationSlotListItem {
  id: string;
  doctorId: string;
  doctorName: string;
  clinicAffiliation: string;
  date: string;
  startTime: string;
  endTime: string;
  consultationFee: number;
  consultationMode: ConsultationMode;
  status: ConsultationSlotStatus;
  createdAt: string;
  updatedAt: string;
}

// `items` follow the existing list API convention; `total` is their count.
// Each item includes its actual status, so the client can calculate status counts.
export interface OperatorConsultationSlotsResponse {
  items: OperatorConsultationSlotListItem[];
  total: number;
}

export function toOperatorConsultationSlotListItem(
  slot: ConsultationSlotDocument,
): OperatorConsultationSlotListItem {
  return {
    id: slot._id.toString(),
    doctorId: slot.doctorId.toString(),
    doctorName: slot.doctorName,
    clinicAffiliation: slot.clinicAffiliation,
    date: slot.date,
    startTime: slot.startTime,
    endTime: slot.endTime,
    consultationFee: slot.consultationFee,
    consultationMode: slot.consultationMode,
    status: slot.status,
    createdAt: slot.createdAt.toISOString(),
    updatedAt: slot.updatedAt.toISOString(),
  };
}

import { ObjectId } from "mongodb";

import { db } from "../../config/db.ts";
import {
  ALL_DOCTORS_PUBLIC_FIELDS,
  PUBLIC_DOCTOR_ELIGIBILITY,
} from "../AllDoctors/AllDoctor.service.ts";
import {
  toAllDoctorItem,
  type AllDoctorDocument,
  type AllDoctorItem,
} from "../AllDoctors/AllDoctor.model.ts";

// Fetches one public doctor profile by its MongoDB ObjectId.
// Returns null when the ID does not belong to an accepted, verified operator.
// The caller validates the ID format with doctorIdParamSchema before calling this.
export async function getDoctorById(id: string): Promise<AllDoctorItem | null> {
  const collection = db.collection<AllDoctorDocument>("user");

  const document = await collection.findOne(
    {
      ...PUBLIC_DOCTOR_ELIGIBILITY,
      _id: new ObjectId(id),
    },
    { projection: ALL_DOCTORS_PUBLIC_FIELDS },
  );

  return document ? toAllDoctorItem(document) : null;
}

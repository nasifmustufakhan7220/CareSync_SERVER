import { db } from "../../config/db.ts";
import {
  toFeaturedMedicalSpecialistItem,
  type FeaturedMedicalSpecialistDocument,
  type FeaturedMedicalSpecialistsResponse,
  type OperatorStatus,
  type VerificationStatus,
} from "./MedicalSpecialists.model.ts";
import type { Filter } from "mongodb";

const FEATURED_LIMIT = 6;

export async function getFeaturedMedicalSpecialists(): Promise<FeaturedMedicalSpecialistsResponse> {
  const collection = db.collection<FeaturedMedicalSpecialistDocument>("user");

  const filter: Filter<FeaturedMedicalSpecialistDocument> = {
    role: "OPERATOR" as const,
    status: "ACCEPTED" as OperatorStatus,
    verificationStatus: "VERIFIED" as VerificationStatus,
    accountStatus: { $ne: "INACTIVE" },
    reviewCount: { $gt: 0 },
  };

  const [total, documents] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter, {
        projection: {
          _id: 1,
          name: 1,
          imageUrl: 1,
          department: 1,
          specialtyTitle: 1,
          clinicAffiliation: 1,
          city: 1,
          consultationFeeBdt: 1,
          experienceYears: 1,
          rating: 1,
          reviewCount: 1,
          status: 1,
          verificationStatus: 1,
        },
      })
      .sort({ rating: -1, reviewCount: -1, name: 1 })
      .limit(FEATURED_LIMIT)
      .toArray(),
  ]);

  return {
    items: documents.map(toFeaturedMedicalSpecialistItem),
    total,
  };
}

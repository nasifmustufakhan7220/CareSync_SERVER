import type { ObjectId } from "mongodb";

export type OperatorStatus = "PENDING" | "ACCEPTED" | "REJECTED" | "CANCELLED";
export type VerificationStatus = "PENDING" | "VERIFIED" | "REJECTED" | "CANCELLED";

// The Mongo document shape read by the Featured Specialists service.
// Private fields such as password, email, and BMDC/license are intentionally absent.
export interface FeaturedMedicalSpecialistDocument {
  _id: ObjectId;
  name?: string;
  role?: "OPERATOR";
  status?: OperatorStatus;
  verificationStatus?: VerificationStatus;
  accountStatus?: "ACTIVE" | "INACTIVE";
  department?: string;
  specialtyTitle?: string;
  clinicAffiliation?: string;
  city?: string;
  consultationFeeBdt?: number;
  experienceYears?: number;
  imageUrl?: string;
  rating?: number;
  reviewCount?: number;
}

export interface FeaturedMedicalSpecialistItem {
  id: string;
  name: string;
  imageUrl: string | null;
  department: string | null;
  specialtyTitle: string | null;
  clinicAffiliation: string | null;
  city: string | null;
  consultationFeeBdt: number | null;
  experienceYears: number | null;
  rating: number;
  reviewCount: number;
  status: "ACCEPTED";
  verificationStatus: "VERIFIED";
}

export interface FeaturedMedicalSpecialistsResponse {
  items: FeaturedMedicalSpecialistItem[];
  total: number;
}

export function toFeaturedMedicalSpecialistItem(
  doctor: FeaturedMedicalSpecialistDocument,
): FeaturedMedicalSpecialistItem {
  return {
    id: doctor._id.toString(),
    name: doctor.name?.trim() || "Unknown Specialist",
    imageUrl: doctor.imageUrl?.trim() || null,
    department: doctor.department?.trim() || null,
    specialtyTitle: doctor.specialtyTitle?.trim() || null,
    clinicAffiliation: doctor.clinicAffiliation?.trim() || null,
    city: doctor.city?.trim() || null,
    consultationFeeBdt:
      typeof doctor.consultationFeeBdt === "number" && Number.isFinite(doctor.consultationFeeBdt)
        ? doctor.consultationFeeBdt
        : null,
    experienceYears:
      typeof doctor.experienceYears === "number" &&
      Number.isInteger(doctor.experienceYears) &&
      doctor.experienceYears >= 0
        ? doctor.experienceYears
        : null,
    rating: typeof doctor.rating === "number" && Number.isFinite(doctor.rating) ? doctor.rating : 0,
    reviewCount:
      typeof doctor.reviewCount === "number" && Number.isInteger(doctor.reviewCount)
        ? Math.max(0, doctor.reviewCount)
        : 0,
    status: "ACCEPTED",
    verificationStatus: "VERIFIED",
  };
}

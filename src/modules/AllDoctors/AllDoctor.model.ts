import type { ObjectId } from "mongodb";

export type OperatorReviewStatus = "PENDING" | "ACCEPTED" | "REJECTED" | "CANCELLED";
export type DoctorVerificationStatus = "PENDING" | "VERIFIED" | "REJECTED" | "CANCELLED";

// The public fields read from Better Auth's MongoDB user document.
export interface AllDoctorDocument {
  _id: ObjectId;
  name: string;
  role?: "PATIENT" | "OPERATOR" | "ADMIN";
  status?: OperatorReviewStatus;
  verificationStatus?: DoctorVerificationStatus;
  accountStatus?: "ACTIVE" | "INACTIVE";
  image?: string | null;
  imageUrl?: string | null;
  department?: string;
  specialtyTitle?: string;
  clinicAffiliation?: string;
  city?: string;
  bio?: string;
  consultationFeeBdt?: number;
  experienceYears?: number;
  rating?: number;
  reviewCount?: number;
}

export interface AllDoctorItem {
  id: string;
  name: string;
  imageUrl: string | null;
  department: string | null;
  specialtyTitle: string | null;
  clinicAffiliation: string | null;
  city: string | null;
  consultationFeeBdt: number | null;
  experienceYears: number | null;
  rating: number | null;
  reviewCount: number;
}

export interface AllDoctorsResponse {
  items: AllDoctorItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

function trimmedOrNull(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

export function toAllDoctorItem(doctor: AllDoctorDocument): AllDoctorItem {
  const reviewCount =
    typeof doctor.reviewCount === "number" &&
    Number.isInteger(doctor.reviewCount) &&
    doctor.reviewCount >= 0
      ? doctor.reviewCount
      : 0;

  const rating =
    reviewCount > 0 &&
    typeof doctor.rating === "number" &&
    Number.isFinite(doctor.rating) &&
    doctor.rating >= 1 &&
    doctor.rating <= 5
      ? doctor.rating
      : null;

  return {
    id: doctor._id.toString(),
    name: doctor.name.trim(),
    imageUrl: trimmedOrNull(doctor.imageUrl) ?? trimmedOrNull(doctor.image),
    department: trimmedOrNull(doctor.department),
    specialtyTitle: trimmedOrNull(doctor.specialtyTitle),
    clinicAffiliation: trimmedOrNull(doctor.clinicAffiliation),
    city: trimmedOrNull(doctor.city),
    consultationFeeBdt:
      typeof doctor.consultationFeeBdt === "number" &&
      Number.isFinite(doctor.consultationFeeBdt)
        ? doctor.consultationFeeBdt
        : null,
    experienceYears:
      typeof doctor.experienceYears === "number" &&
      Number.isInteger(doctor.experienceYears) &&
      doctor.experienceYears >= 0
        ? doctor.experienceYears
        : null,
    rating,
    reviewCount,
  };
}

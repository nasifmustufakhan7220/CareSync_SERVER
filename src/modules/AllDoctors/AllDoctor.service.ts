import type { Document, Filter } from "mongodb";

import { db } from "../../config/db.ts";
import type { AllDoctorsSearchQuery } from "../../lib/validation/all-doctors.schema.ts";
import {
  toAllDoctorItem,
  type AllDoctorDocument,
  type AllDoctorsResponse,
} from "./AllDoctor.model.ts";

// Shared public allowlist used by both the All Doctors list and Doctor Details APIs.
export const ALL_DOCTORS_PUBLIC_FIELDS = {
  _id: 1,
  name: 1,
  image: 1,
  imageUrl: 1,
  department: 1,
  specialtyTitle: 1,
  clinicAffiliation: 1,
  city: 1,
  consultationFeeBdt: 1,
  experienceYears: 1,
  rating: 1,
  reviewCount: 1,
} as const;

// Eligibility rule confirmed in D-028 for every public doctor profile.
// Deactivated accounts are hidden; a missing accountStatus counts as ACTIVE.
export const PUBLIC_DOCTOR_ELIGIBILITY = {
  role: "OPERATOR",
  status: "ACCEPTED",
  verificationStatus: "VERIFIED",
  accountStatus: { $ne: "INACTIVE" },
} as const;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function partialMatch(value: string) {
  return { $regex: escapeRegex(value), $options: "i" };
}

function buildDoctorFilter(query: AllDoctorsSearchQuery): Filter<AllDoctorDocument> {
  const filter: Filter<AllDoctorDocument> = { ...PUBLIC_DOCTOR_ELIGIBILITY };

  if (query.department) {
    filter.department = partialMatch(query.department);
  }

  if (query.location) {
    filter.city = partialMatch(query.location);
  }

  if (query.condition) {
    const condition = partialMatch(query.condition);
    filter.$or = [
      { department: condition },
      { specialtyTitle: condition },
      { bio: condition },
    ];
  }

  const feeRange: { $gte?: number; $lte?: number } = {};
  if (query.minFee !== undefined) feeRange.$gte = query.minFee;
  if (query.maxFee !== undefined) feeRange.$lte = query.maxFee;
  if (Object.keys(feeRange).length > 0) {
    filter.consultationFeeBdt = feeRange;
  }

  return filter;
}

function buildSort(query: AllDoctorsSearchQuery): Record<string, 1 | -1> {
  const direction: 1 | -1 = query.sortOrder === "asc" ? 1 : -1;

  if (query.sortBy === "fee") {
    return { consultationFeeBdt: direction };
  }

  if (query.sortBy === "name") {
    return { name: direction };
  }

  return {
    _hasRatings: -1,
    rating: direction,
    reviewCount: -1,
    name: 1,
  };
}

export async function getAllDoctors(
  query: AllDoctorsSearchQuery,
): Promise<AllDoctorsResponse> {
  const collection = db.collection<AllDoctorDocument>("user");
  const filter = buildDoctorFilter(query);
  const skip = (query.page - 1) * query.limit;
  const sort = buildSort(query);
  const isRatingSort = query.sortBy === "rating";

  const pipeline: Document[] = [{ $match: filter }];
  if (isRatingSort) {
    pipeline.push({
      $addFields: {
        _hasRatings: {
          $gt: [{ $ifNull: ["$reviewCount", 0] }, 0],
        },
      },
    });
  }
  pipeline.push({ $sort: sort });

  const [total, documents] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .aggregate<AllDoctorDocument>(pipeline)
      .project<AllDoctorDocument>(ALL_DOCTORS_PUBLIC_FIELDS)
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    items: documents.map(toAllDoctorItem),
    total,
    page: query.page,
    limit: query.limit,
    totalPages: Math.ceil(total / query.limit),
  };
}

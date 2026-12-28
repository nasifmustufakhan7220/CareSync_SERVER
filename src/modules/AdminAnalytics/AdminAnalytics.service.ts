import { db } from "../../config/db.ts";
import { PUBLIC_DOCTOR_ELIGIBILITY } from "../AllDoctors/AllDoctor.service.ts";

const TOP_SPECIALTIES_SHOWN = 5;

interface BookingTotals {
  // D-010: fees of Completed + Paid appointments only.
  totalRevenueBdt: number;
  // D-045: paid and Confirmed, consultation not completed yet.
  activeAppointments: number;
}

interface RoleCount {
  _id: string | null;
  count: number;
}

interface TopSpecialty {
  name: string;
  // Average of all stars given to the specialty's verified doctors.
  averageRating: number;
  reviewCount: number;
  doctors: number;
}

export interface AdminAnalytics extends BookingTotals {
  totalUsers: number;
  patients: number;
  operators: number;
  admins: number;
  topSpecialties: TopSpecialty[];
}

// Platform-wide numbers for the admin. Only totals leave this function:
// no names, emails or clinical data (the admin is blocked from clinical content).
export async function getAdminAnalytics(): Promise<AdminAnalytics> {
  const users = db.collection("user");

  const [totals, roles, topSpecialties] = await Promise.all([
    db
      .collection("bookings")
      .aggregate<BookingTotals>([
        {
          $group: {
            _id: null,
            totalRevenueBdt: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ["$status", "Completed"] }, { $eq: ["$paymentStatus", "Paid"] }] },
                  "$feeBdt",
                  0,
                ],
              },
            },
            activeAppointments: { $sum: { $cond: [{ $eq: ["$status", "Confirmed"] }, 1, 0] } },
          },
        },
        { $project: { _id: 0 } },
      ])
      .toArray(),

    users.aggregate<RoleCount>([{ $group: { _id: "$role", count: { $sum: 1 } } }]).toArray(),

    // D-045: specialties (departments) ranked by the rating of their verified doctors.
    // A doctor's rating is an average, so it is weighted by that doctor's review count.
    users
      .aggregate<TopSpecialty>([
        {
          $match: {
            ...PUBLIC_DOCTOR_ELIGIBILITY,
            reviewCount: { $gt: 0 },
            department: { $type: "string", $ne: "" },
          },
        },
        {
          $group: {
            _id: "$department",
            stars: { $sum: { $multiply: ["$rating", "$reviewCount"] } },
            reviewCount: { $sum: "$reviewCount" },
            doctors: { $sum: 1 },
          },
        },
        {
          $project: {
            _id: 0,
            name: "$_id",
            averageRating: { $divide: ["$stars", "$reviewCount"] },
            reviewCount: 1,
            doctors: 1,
          },
        },
        { $sort: { averageRating: -1, reviewCount: -1, name: 1 } },
        { $limit: TOP_SPECIALTIES_SHOWN },
      ])
      .toArray(),
  ]);

  const countOf = (role: string) => roles.find((item) => item._id === role)?.count ?? 0;

  return {
    ...(totals[0] ?? { totalRevenueBdt: 0, activeAppointments: 0 }),
    totalUsers: roles.reduce((sum, item) => sum + item.count, 0),
    patients: countOf("PATIENT"),
    operators: countOf("OPERATOR"),
    admins: countOf("ADMIN"),
    topSpecialties,
  };
}

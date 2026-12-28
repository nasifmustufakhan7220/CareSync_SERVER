import { ObjectId } from "mongodb";

import { db } from "../../config/db.ts";
import { AppError } from "../../lib/errors.ts";
import type { DepartmentBody } from "../../lib/validation/departments.schema.ts";
import { PUBLIC_DOCTOR_ELIGIBILITY } from "../AllDoctors/AllDoctor.service.ts";

interface DepartmentDocument {
  _id: ObjectId;
  name: string;
  // Lowercase name. A unique index on it stops "Cardiology" and "cardiology" both existing.
  nameKey: string;
  description: string;
  createdAt: Date;
}

export interface DepartmentItem {
  id: string;
  name: string;
  description: string;
  doctorCount: number;
}

// The six departments from the assignment (D-013). Saved once, when the collection is empty.
const DEFAULT_DEPARTMENTS: [string, string][] = [
  ["Cardiology", "Heart and blood vessel care, from checkups to ongoing treatment."],
  ["Neurology", "Brain, nerve, and spine care for headaches, seizures, and more."],
  ["Pediatrics", "Gentle, complete care for infants, children, and growing teens."],
  ["Dermatology", "Skin, hair, and nail care for common concerns and conditions."],
  ["Orthopedics", "Bone, joint, and muscle care to help you move comfortably."],
  ["General Medicine", "Everyday primary care, diagnosis, and guidance for your health."],
];

const DUPLICATE_KEY = 11000;
const departments = () => db.collection<DepartmentDocument>("departments");
const isDuplicate = (error: unknown) => (error as { code?: number }).code === DUPLICATE_KEY;

// Called at startup: the unique index, and the six default departments on first run.
export async function ensureDepartments(): Promise<void> {
  await departments().createIndex({ nameKey: 1 }, { unique: true });
  if ((await departments().countDocuments()) > 0) return;

  const now = Date.now();
  try {
    await departments().insertMany(
      DEFAULT_DEPARTMENTS.map(([name, description], index) => ({
        _id: new ObjectId(),
        name,
        nameKey: name.toLowerCase(),
        description,
        // One millisecond apart, so the list keeps this order.
        createdAt: new Date(now + index),
      })),
      { ordered: false },
    );
  } catch (error) {
    // Another server instance saved them at the same moment: nothing to do.
    if (!isDuplicate(error)) throw error;
  }
}

async function findAll(): Promise<DepartmentDocument[]> {
  return departments().find({}).sort({ createdAt: 1, name: 1 }).toArray();
}

// Department names in display order (registration check, AI assistant).
export async function getDepartmentNames(): Promise<string[]> {
  return (await findAll()).map((item) => item.name);
}

// True when a doctor may choose this department.
export async function departmentExists(name: string): Promise<boolean> {
  const found = await departments().findOne({ nameKey: name.toLowerCase() }, { projection: { _id: 1 } });
  return found !== null;
}

// All departments with a doctor count. The public list counts only the doctors
// patients can see (D-028); the admin list counts every user in the department.
export async function listDepartments(scope: "public" | "admin"): Promise<DepartmentItem[]> {
  const match = scope === "public" ? PUBLIC_DOCTOR_ELIGIBILITY : { role: "OPERATOR" };
  const [items, counts] = await Promise.all([
    findAll(),
    db
      .collection("user")
      .aggregate<{ _id: string; count: number }>([
        { $match: match },
        { $group: { _id: "$department", count: { $sum: 1 } } },
      ])
      .toArray(),
  ]);

  return items.map((item) => ({
    id: item._id.toString(),
    name: item.name,
    description: item.description,
    doctorCount: counts.find((count) => count._id === item.name)?.count ?? 0,
  }));
}

export async function createDepartment(input: DepartmentBody): Promise<DepartmentItem> {
  const _id = new ObjectId();
  try {
    await departments().insertOne({
      _id,
      name: input.name,
      nameKey: input.name.toLowerCase(),
      description: input.description,
      createdAt: new Date(),
    });
  } catch (error) {
    if (isDuplicate(error)) throw new AppError(409, "A department with this name already exists");
    throw error;
  }
  return { id: _id.toString(), name: input.name, description: input.description, doctorCount: 0 };
}

// Renames a department and/or changes its description. Doctors of the department
// keep it: their stored department name is renamed too.
export async function updateDepartment(departmentId: string, input: DepartmentBody): Promise<void> {
  const _id = new ObjectId(departmentId);
  const current = await departments().findOne({ _id });
  if (!current) throw new AppError(404, "Department not found");

  try {
    await departments().updateOne(
      { _id },
      { $set: { name: input.name, nameKey: input.name.toLowerCase(), description: input.description } },
    );
  } catch (error) {
    if (isDuplicate(error)) throw new AppError(409, "A department with this name already exists");
    throw error;
  }

  if (current.name !== input.name) await moveDepartmentUsers(current.name, input.name);
}

// Deletes a department. While doctors still belong to it, the admin must name
// another department to move them to first (D-013).
export async function deleteDepartment(departmentId: string, reassignToId?: string): Promise<void> {
  const _id = new ObjectId(departmentId);
  const current = await departments().findOne({ _id });
  if (!current) throw new AppError(404, "Department not found");

  if ((await departments().countDocuments()) <= 1) {
    throw new AppError(409, "At least one department is required");
  }

  const assigned = await db.collection("user").countDocuments({ department: current.name });
  if (assigned > 0) {
    if (!reassignToId) {
      throw new AppError(409, "Move this department's doctors to another department first");
    }
    const target = reassignToId === departmentId ? null : await departments().findOne({ _id: new ObjectId(reassignToId) });
    if (!target) throw new AppError(422, "Choose another existing department for the doctors");
    await moveDepartmentUsers(current.name, target.name);
  }

  await departments().deleteOne({ _id });
  // Old AI chat suggestions for the deleted department no longer point anywhere.
  await db.collection("aiChatMessages").updateMany({ department: current.name }, { $set: { department: null } });
}

// Only the department field changes: approval and account status stay as they are.
async function moveDepartmentUsers(from: string, to: string): Promise<void> {
  await db.collection("user").updateMany({ department: from }, { $set: { department: to } });
  await db.collection("aiChatMessages").updateMany({ department: from }, { $set: { department: to } });
}

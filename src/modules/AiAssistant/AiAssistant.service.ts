import { ObjectId } from "mongodb";

import { db } from "../../config/db.ts";
import { askAssistant, type Department } from "../../lib/gemini.ts";
import { PUBLIC_DOCTOR_ELIGIBILITY } from "../AllDoctors/AllDoctor.service.ts";

const HISTORY_SHOWN = 100;
const DOCTORS_SUGGESTED = 3;

interface ChatMessageDocument {
  _id: ObjectId;
  patientId: ObjectId;
  role: "user" | "assistant";
  text: string;
  // Assistant messages only: the recommended department and Google's turn ID.
  department: Department | null;
  interactionId: string | null;
  createdAt: Date;
}

interface SuggestedDoctor {
  id: string;
  name: string;
  specialtyTitle: string | null;
  clinicAffiliation: string | null;
  consultationFeeBdt: number | null;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  department: Department | null;
  doctors: SuggestedDoctor[];
  createdAt: Date;
}

const messages = () => db.collection<ChatMessageDocument>("aiChatMessages");

export async function ensureAiChatIndexes(): Promise<void> {
  await messages().createIndex({ patientId: 1, createdAt: 1 });
}

// Top verified doctors of each department, by rating. These come from CareSync's own
// database, so the assistant can never invent a doctor.
async function findDoctors(departments: Department[]): Promise<Map<Department, SuggestedDoctor[]>> {
  const found = new Map<Department, SuggestedDoctor[]>();
  for (const department of new Set(departments)) {
    const doctors = await db
      .collection("user")
      .find(
        { ...PUBLIC_DOCTOR_ELIGIBILITY, department },
        { projection: { name: 1, specialtyTitle: 1, clinicAffiliation: 1, consultationFeeBdt: 1 } },
      )
      .sort({ rating: -1, reviewCount: -1, name: 1 })
      .limit(DOCTORS_SUGGESTED)
      .toArray();

    found.set(
      department,
      doctors.map((doctor) => ({
        id: doctor._id.toString(),
        name: doctor.name ?? "Doctor",
        specialtyTitle: doctor.specialtyTitle ?? null,
        clinicAffiliation: doctor.clinicAffiliation ?? null,
        consultationFeeBdt: doctor.consultationFeeBdt ?? null,
      })),
    );
  }
  return found;
}

async function toChatMessages(documents: ChatMessageDocument[]): Promise<ChatMessage[]> {
  const departments = documents.flatMap((item) => (item.department ? [item.department] : []));
  const doctors = await findDoctors(departments);

  return documents.map((item) => ({
    id: item._id.toString(),
    role: item.role,
    text: item.text,
    department: item.department,
    doctors: item.department ? (doctors.get(item.department) ?? []) : [],
    createdAt: item.createdAt,
  }));
}

// The patient's own saved conversation, oldest first.
export async function getChatMessages(patientUserId: string): Promise<ChatMessage[]> {
  const latest = await messages()
    .find({ patientId: new ObjectId(patientUserId) })
    .sort({ createdAt: -1, _id: -1 })
    .limit(HISTORY_SHOWN)
    .toArray();
  return toChatMessages(latest.reverse());
}

// Asks the assistant and saves both messages. Nothing is saved when the AI fails.
export async function sendChatMessage(patientUserId: string, text: string): Promise<ChatMessage[]> {
  const patientId = new ObjectId(patientUserId);

  // Continue this patient's own conversation only.
  const previous = await messages().findOne(
    { patientId, role: "assistant" },
    { sort: { createdAt: -1, _id: -1 }, projection: { interactionId: 1 } },
  );
  const sentAt = new Date();
  const answer = await askAssistant(text, previous?.interactionId ?? null);

  const saved: ChatMessageDocument[] = [
    { _id: new ObjectId(), patientId, role: "user", text, department: null, interactionId: null, createdAt: sentAt },
    {
      _id: new ObjectId(),
      patientId,
      role: "assistant",
      text: answer.text,
      department: answer.department,
      interactionId: answer.interactionId,
      createdAt: new Date(),
    },
  ];
  await messages().insertMany(saved);
  return toChatMessages(saved);
}

// Deletes the patient's own conversation, which also starts a fresh one.
export async function clearChatMessages(patientUserId: string): Promise<number> {
  const result = await messages().deleteMany({ patientId: new ObjectId(patientUserId) });
  return result.deletedCount;
}

import { ObjectId } from "mongodb";

import { db } from "../../config/db.ts";
import { AppError } from "../../lib/errors.ts";
import type {
  AdminTicketsQuery,
  CreateTicketInput,
  TicketStatus,
} from "../../lib/validation/support-tickets.schema.ts";

interface TicketDocument {
  _id: ObjectId;
  // Who sent it. Copied from the account at that moment (D-014: identity from the JWT).
  userId: ObjectId;
  name: string;
  email: string;
  role: string;
  subject: string;
  message: string;
  status: TicketStatus;
  createdAt: Date;
  resolvedAt: Date | null;
}

export interface TicketItem {
  id: string;
  name: string;
  email: string;
  role: string;
  subject: string;
  message: string;
  status: TicketStatus;
  createdAt: string;
  resolvedAt: string | null;
}

const tickets = () => db.collection<TicketDocument>("supportTickets");

export async function ensureSupportTicketIndexes(): Promise<void> {
  // The admin list is sorted by newest and filtered by status.
  await tickets().createIndex({ status: 1, createdAt: -1 });
}

function toItem(ticket: TicketDocument): TicketItem {
  return {
    id: ticket._id.toString(),
    name: ticket.name,
    email: ticket.email,
    role: ticket.role,
    subject: ticket.subject,
    message: ticket.message,
    status: ticket.status,
    createdAt: ticket.createdAt.toISOString(),
    resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
  };
}

// Saves a new Open ticket for the signed-in user. No email is sent (D-014).
export async function createTicket(userId: string, input: CreateTicketInput): Promise<{ id: string }> {
  const _id = new ObjectId(userId);
  const user = await db.collection("user").findOne({ _id }, { projection: { name: 1, email: 1, role: 1 } });
  if (!user) throw new AppError(401, "Unauthorized");

  const ticket: TicketDocument = {
    _id: new ObjectId(),
    userId: _id,
    name: user.name ?? "",
    email: user.email ?? "",
    role: user.role ?? "PATIENT",
    subject: input.subject,
    message: input.message,
    status: "Open",
    createdAt: new Date(),
    resolvedAt: null,
  };
  await tickets().insertOne(ticket);
  return { id: ticket._id.toString() };
}

// Admin: one page of tickets, newest first, with the totals of both statuses.
export async function getAdminTickets(query: AdminTicketsQuery) {
  const filter = query.status ? { status: query.status } : {};
  const [items, total, open, resolved] = await Promise.all([
    tickets()
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .toArray(),
    tickets().countDocuments(filter),
    tickets().countDocuments({ status: "Open" }),
    tickets().countDocuments({ status: "Resolved" }),
  ]);

  return {
    tickets: items.map(toItem),
    summary: { open, resolved },
    total,
    page: query.page,
    limit: query.limit,
    totalPages: Math.max(1, Math.ceil(total / query.limit)),
  };
}

// Admin: marks an Open ticket Resolved. A resolved ticket stays resolved.
export async function resolveTicket(ticketId: string): Promise<TicketItem> {
  const _id = new ObjectId(ticketId);
  const updated = await tickets().findOneAndUpdate(
    { _id, status: "Open" },
    { $set: { status: "Resolved", resolvedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (updated) return toItem(updated);

  const exists = await tickets().findOne({ _id }, { projection: { _id: 1 } });
  if (!exists) throw new AppError(404, "Ticket not found");
  throw new AppError(409, "This ticket is already resolved");
}

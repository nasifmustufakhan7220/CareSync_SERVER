import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import app from "../../app.ts";
import { AppError } from "../../lib/errors.ts";
import { readAnswer } from "../../lib/gemini.ts";
import { signAuthToken } from "../../middleware/auth.ts";

// Fake MongoDB and a fake AI, so tests never call a real database or Google.
const mocks = vi.hoisted(() => ({
  ask: vi.fn(),
  find: vi.fn(),
  findOne: vi.fn(),
  insertMany: vi.fn(),
  deleteMany: vi.fn(),
  userFind: vi.fn(),
}));

vi.mock("../../config/db.ts", () => ({
  db: {
    collection: (name: string) =>
      name === "user"
        ? { find: mocks.userFind }
        : { find: mocks.find, findOne: mocks.findOne, insertMany: mocks.insertMany, deleteMany: mocks.deleteMany },
  },
  client: {},
}));

vi.mock("../../lib/gemini.ts", async (original) => ({
  ...(await original<typeof import("../../lib/gemini.ts")>()),
  askAssistant: mocks.ask,
}));

const URL = "/api/v1/ai-assistant/messages";
const patientId = new ObjectId();
const cursor = (rows: object[]) => {
  const self = { sort: () => self, limit: () => self, toArray: async () => rows };
  return self;
};
const call = async (method: "get" | "post" | "delete", body?: object, role = "PATIENT", userId = patientId) =>
  request(app)
    [method](URL)
    .set("Authorization", `Bearer ${await signAuthToken({ userId: userId.toHexString(), role })}`)
    .send(body);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findOne.mockResolvedValue(null);
  mocks.find.mockReturnValue(cursor([]));
  mocks.userFind.mockReturnValue(cursor([]));
  mocks.deleteMany.mockResolvedValue({ deletedCount: 0 });
});

describe("POST /ai-assistant/messages", () => {
  it("asks the AI, saves both messages for this patient and suggests real doctors", async () => {
    const doctorId = new ObjectId();
    mocks.findOne.mockResolvedValue({ interactionId: "turn-1" });
    mocks.ask.mockResolvedValue({ text: "Please see a heart doctor.", department: "Cardiology", interactionId: "turn-2" });
    mocks.userFind.mockReturnValue(
      cursor([{ _id: doctorId, name: "Dr. Karim", specialtyTitle: "Cardiologist", clinicAffiliation: "City Clinic", consultationFeeBdt: 800 }]),
    );

    const response = await call("post", { message: "  I have chest pain  " });
    expect(response.status).toBe(201);
    expect(response.body.messages).toMatchObject([
      { role: "user", text: "I have chest pain", department: null, doctors: [] },
      {
        role: "assistant",
        text: "Please see a heart doctor.",
        department: "Cardiology",
        doctors: [{ id: doctorId.toHexString(), name: "Dr. Karim", consultationFeeBdt: 800 }],
      },
    ]);

    // The conversation continues from this patient's own last turn.
    expect(mocks.findOne.mock.calls[0][0]).toEqual({ patientId, role: "assistant" });
    expect(mocks.ask).toHaveBeenCalledWith("I have chest pain", "turn-1");
    const saved = mocks.insertMany.mock.calls[0][0];
    expect(saved.map((item: { patientId: ObjectId }) => item.patientId)).toEqual([patientId, patientId]);
    expect(saved[1].interactionId).toBe("turn-2");
    // Only verified, active doctors of that department are suggested.
    expect(mocks.userFind.mock.calls[0][0]).toMatchObject({
      role: "OPERATOR",
      status: "ACCEPTED",
      verificationStatus: "VERIFIED",
      department: "Cardiology",
    });
    // Google's turn ID stays on the server.
    expect(JSON.stringify(response.body)).not.toContain("turn-2");
  });

  it("saves nothing when the AI fails", async () => {
    mocks.ask.mockRejectedValue(new AppError(502, "The AI assistant could not answer right now. Please try again."));
    const response = await call("post", { message: "hello" });
    expect(response.status).toBe(502);
    expect(mocks.insertMany).not.toHaveBeenCalled();
  });

  it.each([{}, { message: "" }, { message: "   " }, { message: "x".repeat(1001) }, { message: { $gt: "" } }, { message: "hi", patientId: "1" }])(
    "rejects invalid input %j with 422",
    async (body) => {
      expect((await call("post", body)).status).toBe(422);
      expect(mocks.ask).not.toHaveBeenCalled();
    },
  );

  it("limits one patient to 20 messages in 10 minutes without blocking others", async () => {
    const busyPatient = new ObjectId();
    mocks.ask.mockResolvedValue({ text: "ok", department: null, interactionId: "t" });
    for (let count = 0; count < 20; count++) {
      expect((await call("post", { message: "hi" }, "PATIENT", busyPatient)).status).toBe(201);
    }
    expect((await call("post", { message: "hi" }, "PATIENT", busyPatient)).status).toBe(429);
    expect((await call("post", { message: "hi" }, "PATIENT", new ObjectId())).status).toBe(201);
  });
});

describe("GET and DELETE /ai-assistant/messages", () => {
  it("returns only this patient's messages, oldest first", async () => {
    const newer = { _id: new ObjectId(), role: "assistant", text: "b", department: null, interactionId: "t", createdAt: new Date() };
    const older = { _id: new ObjectId(), role: "user", text: "a", department: null, interactionId: null, createdAt: new Date() };
    mocks.find.mockReturnValue(cursor([newer, older]));

    const response = await call("get");
    expect(response.status).toBe(200);
    expect(response.body.messages.map((item: { text: string }) => item.text)).toEqual(["a", "b"]);
    expect(mocks.find.mock.calls[0][0]).toEqual({ patientId });
  });

  it("deletes only this patient's messages", async () => {
    mocks.deleteMany.mockResolvedValue({ deletedCount: 4 });
    const response = await call("delete");
    expect(response.body).toEqual({ deleted: 4 });
    expect(mocks.deleteMany).toHaveBeenCalledWith({ patientId });
  });

  it("rejects missing tokens (401) and other roles (403) on every route", async () => {
    for (const method of ["get", "post", "delete"] as const) {
      expect((await request(app)[method](URL)).status).toBe(401);
      for (const role of ["OPERATOR", "ADMIN"]) expect((await call(method, { message: "hi" }, role)).status).toBe(403);
    }
    expect(mocks.ask).not.toHaveBeenCalled();
    expect(mocks.find).not.toHaveBeenCalled();
    expect(mocks.deleteMany).not.toHaveBeenCalled();
  });
});

const LIST = ["Cardiology", "General Medicine"];

describe("readAnswer", () => {
  it("reads the department line and removes it from the text", () => {
    expect(readAnswer("Rest and drink water.\nDEPARTMENT: general medicine", LIST)).toEqual({
      text: "Rest and drink water.",
      department: "General Medicine",
    });
  });

  it("accepts only departments from the fixed list", () => {
    expect(readAnswer("Hello.\nDEPARTMENT: NONE", LIST).department).toBeNull();
    expect(readAnswer("Hello.\nDEPARTMENT: Astrology", LIST).department).toBeNull();
    expect(readAnswer("Hello.", LIST)).toEqual({ text: "Hello.", department: null });
  });
});

import { ObjectId } from "mongodb";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

// These tests need the real payment service, not the no-op version from test/setup.ts.
vi.unmock("./Payments.service.ts");

type Doc = Record<string, any>;

// A tiny in-memory database, so each test can check what was really stored.
const store = vi.hoisted(() => {
  const data: Record<string, Record<string, any>[]> = {};
  const same = (a: any, b: any) => a === b || (a?.equals && b && a.equals(b)) || false;
  const matches = (doc: any, filter: any) =>
    Object.entries(filter).every(([key, want]: [string, any]) => {
      if (want?.$in) return want.$in.some((item: any) => same(doc[key], item));
      if (want?.$ne !== undefined) return !same(doc[key], want.$ne);
      if (want?.$lte) return doc[key] instanceof Date && doc[key] <= want.$lte;
      return same(doc[key], want);
    });
  const collection = (name: string) => {
    const docs = (data[name] ??= []);
    const update = async (filter: any, change: any) => {
      const doc = docs.find((item) => matches(item, filter));
      const before = doc ? { ...doc } : null;
      if (doc) Object.assign(doc, change.$set);
      return before;
    };
    const cursor = (list: any[]) => ({ sort: () => cursor(list), toArray: async () => list.map((d) => ({ ...d })) });
    return {
      find: (filter: any) => cursor(docs.filter((item) => matches(item, filter))),
      findOne: async (filter: any) => {
        const doc = docs.find((item) => matches(item, filter));
        return doc ? { ...doc } : null;
      },
      insertOne: async (doc: any) => void docs.push(doc),
      updateOne: update,
      findOneAndUpdate: update,
      updateMany: async (filter: any, change: any) =>
        docs.filter((item) => matches(item, filter)).forEach((doc) => Object.assign(doc, change.$set)),
    };
  };
  return { data, collection };
});

vi.mock("../../config/db.ts", () => ({
  db: { collection: store.collection },
  client: {
    startSession: () => ({
      withTransaction: (work: () => Promise<void>) => work(),
      endSession: async () => {},
    }),
  },
}));

vi.mock("../../config/env.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../config/env.ts")>();
  return {
    ...original,
    env: {
      ...original.env,
      CLIENT_URL: "http://client.test",
      SSLCOMMERZ_STORE_ID: "store",
      SSLCOMMERZ_STORE_PASSWORD: "top-secret",
      SSLCOMMERZ_LIVE: false,
    },
  };
});

const { default: app } = await import("../../app.ts");
const { env } = await import("../../config/env.ts");
const { signAuthToken } = await import("../../middleware/auth.ts");
const service = await import("./Payments.service.ts");

const patientId = new ObjectId();
const doctorId = new ObjectId();
const slotId = new ObjectId();
const bookingId = new ObjectId();
const TRANSACTION = `CS${"a".repeat(28)}`;
const GATEWAY_URL = "https://sandbox.sslcommerz.com/pay/123";
const CALLBACK = "/api/v1/payments/sslcommerz";
const PAY_URL = `/api/v1/patient/appointments/${bookingId}/payment`;

// What the fake SSLCommerz answers. Each test changes what it needs.
let gateway: { session: Doc; validation: Doc; found: Doc[]; isDown: boolean };
const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
  if (gateway.isDown) throw new Error("connect failed top-secret");
  const url = String(input);
  if (url.includes("/gwprocess/")) return Response.json(gateway.session);
  if (url.includes("validationserverAPI")) return Response.json(gateway.validation);
  return Response.json({ APIConnect: "DONE", no_of_trans_found: gateway.found.length, element: gateway.found });
});

const booking = () => store.data.bookings[0];
const slot = () => store.data.consultationSlots[0];
const payment = () => store.data.payments[0];

function addPayment(changes: Doc = {}) {
  store.data.payments.push({
    _id: new ObjectId(),
    transactionId: TRANSACTION,
    bookingId,
    patientId,
    amountBdt: 800,
    currency: "BDT",
    status: "Unpaid",
    outcome: "OPEN",
    needsRefund: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...changes,
  });
}

async function auth(role = "PATIENT", id = patientId) {
  return `Bearer ${await signAuthToken({ userId: id.toHexString(), role })}`;
}

const callback = (page: string, body: Doc = { tran_id: TRANSACTION, val_id: "v1" }) =>
  request(app).post(`${CALLBACK}/${page}`).type("form").send(body);

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(env, { SSLCOMMERZ_STORE_ID: "store" });
  gateway = {
    session: { status: "SUCCESS", GatewayPageURL: GATEWAY_URL },
    validation: { status: "VALID", tran_id: TRANSACTION, val_id: "v1", amount: "800.00", currency_type: "BDT", card_type: "BKASH" },
    found: [],
    isDown: false,
  };
  store.data.user = [{ _id: patientId, name: "Pat", email: "pat@example.com" }];
  store.data.payments = [];
  store.data.consultationSlots = [
    { _id: slotId, doctorId, doctorName: "Dr. A", date: "2099-01-10", startTime: "10:00", endTime: "10:30", status: "Booked" },
  ];
  store.data.bookings = [
    {
      _id: bookingId,
      patientId,
      doctorId,
      slotId,
      feeBdt: 800,
      contactPhone: "01700000000",
      status: "Pending",
      paymentStatus: "Unpaid",
      paymentDueAt: new Date(Date.now() + 60_000),
    },
  ];
});

describe("POST /patient/appointments/:id/payment", () => {
  it("starts a payment with the stored fee and saves the record first", async () => {
    const response = await request(app)
      .post(PAY_URL)
      .set("Authorization", await auth())
      .send({ amount: 1, total_amount: 1 })
      .expect(201);

    expect(response.body).toEqual({ checkoutUrl: GATEWAY_URL });
    const form = fetchMock.mock.calls.at(-1)![1]!.body as URLSearchParams;
    expect(form.get("total_amount")).toBe("800.00");
    expect(form.get("currency")).toBe("BDT");
    expect(form.get("success_url")).toBe(`http://client.test${CALLBACK}/success`);
    expect(form.get("tran_id")).toBe(payment().transactionId);
    expect(form.get("tran_id")!.length).toBeLessThanOrEqual(30);
    expect(payment()).toMatchObject({ amountBdt: 800, status: "Unpaid", outcome: "OPEN" });
  });

  it("rejects a missing token, other roles, other patients and bad IDs", async () => {
    await request(app).post(PAY_URL).expect(401);
    await request(app).post(PAY_URL).set("Authorization", await auth("OPERATOR")).expect(403);
    await request(app).post(PAY_URL).set("Authorization", await auth("PATIENT", new ObjectId())).expect(404);
    await request(app)
      .post("/api/v1/patient/appointments/bad/payment")
      .set("Authorization", await auth())
      .expect(422);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["confirmed", { status: "Confirmed", paymentStatus: "Paid" }],
    ["cancelled", { status: "Cancelled" }],
    ["expired", { paymentDueAt: new Date(0) }],
    ["below the minimum fee", { feeBdt: 5 }],
  ])("rejects a booking that is %s with 409", async (_name, changes) => {
    Object.assign(booking(), changes);
    await request(app).post(PAY_URL).set("Authorization", await auth()).expect(409);
    expect(store.data.payments).toHaveLength(0);
  });

  it("does not start a second payment when the first one already succeeded", async () => {
    addPayment();
    gateway.found = [{ status: "VALID", val_id: "v1" }];
    await request(app).post(PAY_URL).set("Authorization", await auth()).expect(409);
    expect(booking()).toMatchObject({ status: "Confirmed", paymentStatus: "Paid" });
    expect(store.data.payments).toHaveLength(1);
  });

  it("answers 503 without credentials and 502 when SSLCommerz is down, without details", async () => {
    gateway.isDown = true;
    const down = await request(app).post(PAY_URL).set("Authorization", await auth()).expect(502);
    expect(JSON.stringify(down.body)).not.toContain("top-secret");
    expect(booking().status).toBe("Pending");
    expect(payment().outcome).toBe("FAILED");

    Object.assign(env, { SSLCOMMERZ_STORE_ID: undefined });
    await request(app).post(PAY_URL).set("Authorization", await auth()).expect(503);
    expect(service.getPaymentDueAt(800)).toBeNull();
  });

  it("never returns a payment page outside sslcommerz.com", async () => {
    gateway.session.GatewayPageURL = "https://sslcommerz.com.evil.test/pay";
    await request(app).post(PAY_URL).set("Authorization", await auth()).expect(502);
  });
});

describe("SSLCommerz callbacks", () => {
  it("confirms the appointment after a verified success, only once", async () => {
    addPayment();
    const response = await callback("success").expect(303);
    expect(response.headers.location).toBe(`http://client.test/payment/success?transaction=${TRANSACTION}`);
    expect(booking()).toMatchObject({ status: "Confirmed", paymentStatus: "Paid" });
    expect(payment()).toMatchObject({ status: "Paid", outcome: "SUCCESS", needsRefund: false, method: "BKASH" });

    const paidAt = payment().paidAt;
    await callback("ipn").expect(200);
    expect(payment().paidAt).toBe(paidAt);
    expect(payment().needsRefund).toBe(false);
  });

  it.each([
    ["an invalid payment", { status: "INVALID_TRANSACTION" }],
    ["a payment for another transaction", { tran_id: `CS${"b".repeat(28)}` }],
    ["a smaller amount", { amount: "1.00" }],
    ["another currency", { currency_type: "USD" }],
  ])("does not confirm %s", async (_name, changes) => {
    addPayment();
    Object.assign(gateway.validation, changes);
    await callback("success").expect(303);
    expect(booking()).toMatchObject({ status: "Pending", paymentStatus: "Unpaid" });
    expect(payment().status).toBe("Unpaid");
  });

  it.each([
    ["fail", "FAILED"],
    ["cancel", "CANCELLED"],
  ])("%s cancels the booking and frees the slot", async (page, outcome) => {
    addPayment();
    // SSLCommerz can send an empty val_id here.
    await callback(page, { tran_id: TRANSACTION, val_id: "" }).expect(303);
    expect(booking()).toMatchObject({ status: "Cancelled", paymentStatus: "Unpaid" });
    expect(slot().status).toBe("Available");
    expect(payment()).toMatchObject({ status: "Unpaid", outcome });
  });

  it("keeps a paid appointment when someone opens the fail URL", async () => {
    addPayment();
    gateway.found = [{ status: "VALID", val_id: "v1" }];
    await callback("fail").expect(303);
    expect(booking().status).toBe("Confirmed");
    await callback("cancel").expect(303);
    expect(booking().status).toBe("Confirmed");
    expect(slot().status).toBe("Booked");
  });

  it("ignores malformed callbacks", async () => {
    addPayment();
    const response = await callback("success", { "tran_id[$ne]": "x" }).expect(303);
    expect(response.headers.location).toBe("http://client.test/payment/success");
    await callback("ipn", { "tran_id[$ne]": "x" }).expect(422);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(booking().status).toBe("Pending");
  });

  it("asks for a refund when the money arrives after the patient cancelled", async () => {
    addPayment({ outcome: "CANCELLED" });
    booking().status = "Cancelled";
    slot().status = "Available";
    await callback("ipn").expect(200);
    expect(payment()).toMatchObject({ status: "Paid", needsRefund: true });
    expect(booking().status).toBe("Cancelled");
  });
});

describe("the 15-minute limit", () => {
  beforeEach(() => {
    booking().paymentDueAt = new Date(Date.now() - 1000);
    addPayment();
  });

  it("cancels an unpaid booking and frees its slot", async () => {
    await service.releaseExpiredBookings({ doctorId });
    expect(booking()).toMatchObject({ status: "Cancelled", paymentStatus: "Unpaid" });
    expect(slot().status).toBe("Available");
    expect(payment().outcome).toBe("EXPIRED");
  });

  it("confirms instead when SSLCommerz says it was paid", async () => {
    gateway.found = [{ status: "VALID", val_id: "v1" }];
    await service.releaseExpiredBookings({ doctorId });
    expect(booking().status).toBe("Confirmed");
  });

  it("changes nothing while SSLCommerz is unreachable", async () => {
    gateway.isDown = true;
    await service.releaseExpiredBookings({ doctorId });
    expect(booking().status).toBe("Pending");
  });

  it("never expires older bookings without a deadline", async () => {
    delete booking().paymentDueAt;
    await service.releaseExpiredBookings({ doctorId });
    expect(booking().status).toBe("Pending");
  });

  it("keeps a late payment if the slot is still free, otherwise asks for a refund", async () => {
    await service.releaseExpiredBookings({ doctorId });
    await callback("ipn").expect(200);
    expect(booking().status).toBe("Confirmed");
    expect(slot().status).toBe("Booked");

    Object.assign(booking(), { status: "Cancelled", paymentStatus: "Unpaid" });
    Object.assign(payment(), { status: "Unpaid", outcome: "EXPIRED" });
    await callback("ipn").expect(200);
    expect(booking().status).toBe("Cancelled");
    expect(payment()).toMatchObject({ status: "Paid", needsRefund: true });
  });
});

describe("GET /patient/payments", () => {
  it("returns only the patient's own payments, without internal IDs", async () => {
    addPayment({ validationId: "secret-val" });
    addPayment({ transactionId: `CS${"c".repeat(28)}`, patientId: new ObjectId() });
    const response = await request(app)
      .get("/api/v1/patient/payments")
      .set("Authorization", await auth())
      .expect(200);

    expect(response.body.payments).toHaveLength(1);
    expect(response.body.payments[0]).toMatchObject({
      transactionId: TRANSACTION,
      amountBdt: 800,
      appointment: { doctorName: "Dr. A", date: "2099-01-10", status: "Pending" },
    });
    expect(JSON.stringify(response.body)).not.toContain("secret-val");
  });

  it("shows one payment to its owner only and checks its status again", async () => {
    addPayment();
    const url = `/api/v1/patient/payments/${TRANSACTION}`;
    await request(app).get(url).expect(401);
    await request(app).get(url).set("Authorization", await auth("ADMIN")).expect(403);
    await request(app).get(url).set("Authorization", await auth("PATIENT", new ObjectId())).expect(404);
    await request(app).get("/api/v1/patient/payments/x").set("Authorization", await auth()).expect(422);

    gateway.isDown = true;
    const waiting = await request(app).get(url).set("Authorization", await auth()).expect(200);
    expect(waiting.body.status).toBe("Unpaid");

    gateway.isDown = false;
    gateway.found = [{ status: "VALID", val_id: "v1" }];
    const paid = await request(app).get(url).set("Authorization", await auth()).expect(200);
    expect(paid.body).toMatchObject({ status: "Paid", appointment: { status: "Confirmed" } });
  });
});

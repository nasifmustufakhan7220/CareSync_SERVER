import { z } from "zod";

import { env } from "../config/env.ts";
import { AppError } from "./errors.ts";

// The sandbox uses test money. Set SSLCOMMERZ_LIVE=true only for a real store.
const BASE_URL = env.SSLCOMMERZ_LIVE
  ? "https://securepay.sslcommerz.com"
  : "https://sandbox.sslcommerz.com";
const TIMEOUT_MS = 10_000;

// SSLCommerz accepts payments from 10 to 500000 BDT.
export const MIN_PAYMENT_BDT = 10;

export function isPaymentConfigured(): boolean {
  return Boolean(env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASSWORD);
}

function credentials() {
  if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWORD) {
    throw new AppError(503, "Online payment is not available yet");
  }
  return { store_id: env.SSLCOMMERZ_STORE_ID, store_passwd: env.SSLCOMMERZ_STORE_PASSWORD };
}

// The request URL can contain the store password, so errors never include details.
async function callGateway<T>(schema: z.ZodType<T>, url: string, init?: RequestInit): Promise<T> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error("bad status");
    return schema.parse(await response.json());
  } catch {
    throw new AppError(502, "The payment service did not respond. Please try again.");
  }
}

const sessionSchema = z.object({ status: z.string(), GatewayPageURL: z.string().optional() });

export interface CheckoutInput {
  transactionId: string;
  amountBdt: number;
  callbackBaseUrl: string;
  customer: { name: string; email: string; phone: string };
}

// Starts a payment and returns the SSLCommerz page the patient must open.
export async function startCheckout(input: CheckoutInput): Promise<string> {
  const form = new URLSearchParams({
    ...credentials(),
    total_amount: input.amountBdt.toFixed(2),
    currency: "BDT",
    tran_id: input.transactionId,
    success_url: `${input.callbackBaseUrl}/success`,
    fail_url: `${input.callbackBaseUrl}/fail`,
    cancel_url: `${input.callbackBaseUrl}/cancel`,
    ipn_url: `${input.callbackBaseUrl}/ipn`,
    cus_name: input.customer.name,
    cus_email: input.customer.email,
    cus_phone: input.customer.phone,
    // Required by SSLCommerz, but CareSync does not collect an address.
    cus_add1: "N/A",
    cus_city: "N/A",
    cus_postcode: "N/A",
    cus_country: "Bangladesh",
    shipping_method: "NO",
    num_of_item: "1",
    product_name: "Doctor consultation",
    product_category: "Healthcare",
    product_profile: "non-physical-goods",
  });

  const session = await callGateway(sessionSchema, `${BASE_URL}/gwprocess/v4/api.php`, {
    method: "POST",
    body: form,
  });
  const url = URL.canParse(session.GatewayPageURL ?? "") ? new URL(session.GatewayPageURL!) : null;
  if (
    session.status !== "SUCCESS" ||
    url?.protocol !== "https:" ||
    !url.hostname.endsWith(".sslcommerz.com")
  ) {
    throw new AppError(502, "Could not start the payment. Please try again.");
  }
  return url.href;
}

const validationSchema = z.object({
  status: z.string(),
  tran_id: z.string().optional(),
  val_id: z.string().optional(),
  amount: z.coerce.number().optional(),
  // The currency that was requested. For BDT, `amount` is the paid amount.
  currency_type: z.string().optional(),
  bank_tran_id: z.string().optional(),
  card_type: z.string().optional(),
});

export interface VerifiedPayment {
  transactionId: string;
  amountBdt: number;
  validationId: string;
  bankTransactionId: string | null;
  method: string | null;
}

// Asks SSLCommerz whether a payment is real. Null means it is not a valid payment.
export async function verifyPayment(validationId: string): Promise<VerifiedPayment | null> {
  const query = new URLSearchParams({ ...credentials(), val_id: validationId, v: "1", format: "json" });
  const result = await callGateway(
    validationSchema,
    `${BASE_URL}/validator/api/validationserverAPI.php?${query}`,
  );

  // VALIDATED means the same valid payment was already checked once.
  if (result.status !== "VALID" && result.status !== "VALIDATED") return null;
  if (!result.tran_id || result.amount === undefined || result.currency_type !== "BDT") return null;
  return {
    transactionId: result.tran_id,
    amountBdt: result.amount,
    validationId,
    bankTransactionId: result.bank_tran_id || null,
    method: result.card_type || null,
  };
}

const transactionSchema = z.object({
  APIConnect: z.literal("DONE"),
  element: z
    .array(z.object({ status: z.string(), val_id: z.string().optional() }))
    .nullish(),
});

// Looks a payment up by our own transaction ID. Used when the patient paid but the
// browser never came back. Null means no successful payment exists.
export async function findPayment(transactionId: string): Promise<VerifiedPayment | null> {
  const query = new URLSearchParams({ ...credentials(), tran_id: transactionId, v: "1", format: "json" });
  const result = await callGateway(
    transactionSchema,
    `${BASE_URL}/validator/api/merchantTransIDvalidationAPI.php?${query}`,
  );
  const paid = result.element?.find(
    (item) => (item.status === "VALID" || item.status === "VALIDATED") && item.val_id,
  );
  return paid?.val_id ? verifyPayment(paid.val_id) : null;
}

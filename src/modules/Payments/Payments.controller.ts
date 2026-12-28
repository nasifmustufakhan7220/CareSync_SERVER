import type { Request, Response } from "express";

import { env } from "../../config/env.ts";
import { gatewayCallbackSchema } from "../../lib/validation/payments.schema.ts";
import {
  createCheckout,
  getPatientPayment,
  getPatientPayments,
  handlePaymentNotice,
  handlePaymentStopped,
} from "./Payments.service.ts";

export async function createCheckoutHandler(req: Request, res: Response) {
  const { appointmentId } = req.params as { appointmentId: string };
  res.status(201).json(await createCheckout(req.user!.userId, appointmentId));
}

export async function getPatientPaymentsHandler(req: Request, res: Response) {
  res.status(200).json({ payments: await getPatientPayments(req.user!.userId) });
}

export async function getPatientPaymentHandler(req: Request, res: Response) {
  const { transactionId } = req.params as { transactionId: string };
  res.status(200).json(await getPatientPayment(req.user!.userId, transactionId));
}

type RedirectPage = "success" | "fail" | "cancel";

// SSLCommerz sends the patient's browser here with a POST. Whatever happens, the
// patient must land on a CareSync page, which then reads the real payment status.
export function paymentRedirectHandler(page: RedirectPage) {
  return async (req: Request, res: Response) => {
    const target = new URL(`/payment/${page}`, env.CLIENT_URL);
    const parsed = gatewayCallbackSchema.safeParse(req.body ?? {});

    if (parsed.success) {
      const { tran_id: transactionId, val_id: validationId } = parsed.data;
      target.searchParams.set("transaction", transactionId);
      try {
        if (page === "success") await handlePaymentNotice(transactionId, validationId);
        else await handlePaymentStopped(transactionId, page === "fail" ? "FAILED" : "CANCELLED");
      } catch (error) {
        console.error(`Payment ${page} callback:`, error instanceof Error ? error.message : "");
      }
    }
    res.redirect(303, target.href);
  };
}

// Server-to-server notice. An error status makes SSLCommerz aware it was not handled.
export async function paymentIpnHandler(req: Request, res: Response) {
  const { tran_id: transactionId, val_id: validationId } = req.body;
  await handlePaymentNotice(transactionId, validationId);
  res.status(200).json({ message: "OK" });
}

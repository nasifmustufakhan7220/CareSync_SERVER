import express, { Router } from "express";

import { gatewayCallbackSchema, transactionParamSchema } from "../../lib/validation/payments.schema.ts";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import {
  getPatientPaymentHandler,
  getPatientPaymentsHandler,
  paymentIpnHandler,
  paymentRedirectHandler,
} from "./Payments.controller.ts";

// Mounted at /api/v1/patient/payments.
export const patientPaymentsRoutes = Router();
patientPaymentsRoutes.use(requireAuth, requireRole("PATIENT"));
patientPaymentsRoutes.get("/", getPatientPaymentsHandler);
patientPaymentsRoutes.get(
  "/:transactionId",
  validate({ params: transactionParamSchema }),
  getPatientPaymentHandler,
);

// Mounted at /api/v1/payments/sslcommerz. No JWT, because SSLCommerz makes these
// requests. Nothing in them is trusted; see handlePaymentNotice.
export const paymentCallbackRoutes = Router();
paymentCallbackRoutes.use(express.urlencoded({ extended: false, limit: "20kb" }));
paymentCallbackRoutes.post("/success", paymentRedirectHandler("success"));
paymentCallbackRoutes.post("/fail", paymentRedirectHandler("fail"));
paymentCallbackRoutes.post("/cancel", paymentRedirectHandler("cancel"));
paymentCallbackRoutes.post("/ipn", validate({ body: gatewayCallbackSchema }), paymentIpnHandler);

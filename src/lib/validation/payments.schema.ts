import { z } from "zod";

export const transactionIdSchema = z.string().regex(/^CS[a-f\d]{28}$/, "Invalid transaction ID");

export const transactionParamSchema = z.strictObject({ transactionId: transactionIdSchema });

// SSLCommerz sends many more fields. Only these two are used, and neither is
// trusted: the server asks SSLCommerz about the payment itself.
export const gatewayCallbackSchema = z.object({
  tran_id: transactionIdSchema,
  // Empty when the payment failed or was cancelled.
  val_id: z
    .string()
    .max(100)
    .optional()
    .transform((value) => value || undefined),
});

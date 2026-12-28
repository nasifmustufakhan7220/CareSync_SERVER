import { Router } from "express";

import {
  createConsultationSlotSchema,
  listOperatorConsultationSlotsQuerySchema,
  slotIdParamsSchema,
  updateConsultationSlotSchema,
  type CreateConsultationSlotInput,
  type SlotIdParams,
} from "../../lib/validation/consultation-slots.schema.ts";
import { requireAuth, requireRole } from "../../middleware/auth.ts";
import { validate } from "../../middleware/validate.ts";
import {
  createConsultationSlotHandler,
  getOperatorConsultationSlotsHandler,
} from "./ConsultationSlot.controller.ts";
import { deleteConsultationSlot, updateConsultationSlot } from "./ConsultationSlot.service.ts";

const router = Router();

// Mounted at /api/v1/operator/slots in routes/index.ts.
// Order matters: verify JWT first, then check role, then validate the request.
router.post(
  "/",
  requireAuth,
  requireRole("OPERATOR"),
  validate(createConsultationSlotSchema),
  createConsultationSlotHandler,
);

// Returns only the authenticated operator's own slots. Query params are rejected
// so a client cannot ask for another operator's/doctor's data.
router.get(
  "/",
  requireAuth,
  requireRole("OPERATOR"),
  validate({ query: listOperatorConsultationSlotsQuerySchema }),
  getOperatorConsultationSlotsHandler,
);

// Edit or remove one of the operator's own slots that nobody has booked.
router.patch(
  "/:slotId",
  requireAuth,
  requireRole("OPERATOR"),
  validate({ params: slotIdParamsSchema, body: updateConsultationSlotSchema }),
  async (req, res) => {
    const { slotId } = req.params as SlotIdParams;
    const input = req.body as CreateConsultationSlotInput;
    res.status(200).json(await updateConsultationSlot(req.user!.userId, slotId, input));
  },
);

router.delete(
  "/:slotId",
  requireAuth,
  requireRole("OPERATOR"),
  validate({ params: slotIdParamsSchema }),
  async (req, res) => {
    const { slotId } = req.params as SlotIdParams;
    await deleteConsultationSlot(req.user!.userId, slotId);
    res.status(200).json({ deleted: true });
  },
);

export default router;

import type { NextFunction, Request, Response } from "express";

import type {
  AppointmentIdParams,
  UpdateConsultationProgressInput,
} from "../../lib/validation/operator-queue.schema.ts";
import { getOperatorQueue, updateConsultationProgress } from "./OperatorQueue.service.ts";

// GET /operator/queue
export const getOperatorQueueHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.user) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }

    const queue = await getOperatorQueue(req.user.userId);
    res.status(200).json({ queue });
  } catch (error) {
    next(error);
  }
};

// PATCH /operator/queue/:appointmentId/progress
export const updateConsultationProgressHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) {
      res.status(401).json({ message: "Unauthorized" });
      return;
    }

    // Already checked by the validate() middleware before this handler runs.
    const { appointmentId } = req.params as AppointmentIdParams;
    const { consultationProgress } = req.body as UpdateConsultationProgressInput;

    const updatedProgress = await updateConsultationProgress(
      req.user.userId,
      appointmentId,
      consultationProgress,
    );

    res.status(200).json({ appointmentId, consultationProgress: updatedProgress });
  } catch (error) {
    next(error);
  }
};

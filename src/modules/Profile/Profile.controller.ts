import type { Request, Response } from "express";

import { getProfile, updateProfile } from "./Profile.service.ts";

// requireAuth sets req.user. Express 5 sends a rejected promise to the error handler.

export async function getProfileHandler(req: Request, res: Response) {
  res.status(200).json(await getProfile(req.user!.userId));
}

export async function updateProfileHandler(req: Request, res: Response) {
  res.status(200).json(await updateProfile(req.user!.userId, req.body));
}

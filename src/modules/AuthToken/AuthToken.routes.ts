import type { IncomingHttpHeaders } from "node:http";

import { Router } from "express";

import { AppError } from "../../lib/errors.ts";
import { signAuthToken } from "../../middleware/auth.ts";

const router = Router();

// Better Auth expects standard Fetch Headers, while Express gives Node headers.
// This small conversion copies the cookie and other request headers safely.
function toFetchHeaders(nodeHeaders: IncomingHttpHeaders) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(nodeHeaders)) {
    if (typeof value === "string") {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    }
  }
  return headers;
}

// Mounted at /api/v1/auth in routes/index.ts, so this handler serves POST /api/v1/auth/token.
// The browser sends its Better Auth session cookie; the server verifies the
// session and returns the D-023 Bearer JWT used by protected /api/v1 routes.
router.post("/token", async (req, res, next) => {
  try {
    // Loaded on demand so route tests that mock the database are unaffected.
    const { auth } = await import("../../lib/auth.ts");
    const session = await auth.api.getSession({ headers: toFetchHeaders(req.headers) });

    if (!session) {
      throw new AppError(401, "Unauthorized");
    }

    if (session.user.accountStatus === "INACTIVE") {
      throw new AppError(403, "Account is deactivated");
    }

    const token = await signAuthToken({
      userId: session.user.id,
      role: session.user.role ?? "PATIENT",
    });

    res.status(200).json({ token });
  } catch (error) {
    next(error);
  }
});

export default router;

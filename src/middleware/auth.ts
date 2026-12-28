import type { NextFunction, Request, Response } from "express";
import { jwtVerify, SignJWT } from "jose";
import { env } from "../config/env.ts";
import { checkAccount } from "../lib/account-status.ts";

export interface AuthUser {
  userId: string;
  role: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const secret = new TextEncoder().encode(env.BETTER_AUTH_SECRET);
const TOKEN_TTL = "7d";

// Signs the D-023 Bearer JWT (claims: userId, role, exp; 7-day expiry).
export async function signAuthToken(user: AuthUser): Promise<string> {
  return new SignJWT({ userId: user.userId, role: user.role })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(TOKEN_TTL)
    .sign(secret);
}

// Verifies the Bearer JWT. Identity/role only ever come from the verified
// token — never from the request body, query, or client-sent headers.
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;

  if (!token) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  let user: AuthUser;
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });

    if (typeof payload.userId !== "string" || typeof payload.role !== "string") {
      return res.status(401).json({ message: "Unauthorized" });
    }

    user = { userId: payload.userId, role: payload.role };
  } catch {
    return res.status(401).json({ message: "Unauthorized" });
  }

  // The token lives for 7 days, so the account is checked again on every request:
  // a changed role ends old tokens (401) and a deactivated account is blocked (403).
  try {
    const account = await checkAccount(user.userId, user.role);
    if (account === "STALE") {
      return res.status(401).json({ message: "Unauthorized" });
    }
    if (account === "INACTIVE") {
      return res.status(403).json({ message: "Account is deactivated" });
    }
  } catch (error) {
    // A database failure is a server error, not a bad token.
    return next(error);
  }

  req.user = user;
  next();
}

// Use after requireAuth. Rejects authenticated users with the wrong role.
export function requireRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ message: "Forbidden" });
    }
    next();
  };
}

import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { toNodeHandler } from "better-auth/node";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { auth } from "./lib/auth.ts";
import { env } from "./config/env.ts";
import { AppError } from "./lib/errors.ts";
import router, { assignmentPathsRouter } from "./routes/index.ts";

const app: Express = express();

// Vercel sits in front of the app as one proxy, so trust its X-Forwarded-For
// header. Without this, every user shares the proxy IP and one rate-limit bucket.
app.set("trust proxy", 1);

// Security response headers (CSP, clickjacking protection, etc.).
app.use(helmet());

// Explicit single-origin CORS allowlist from validated env config.
app.use(
  cors({
    // Only the configured client origin is allowed; other origins get no CORS grant.
    origin: (origin, callback) => {
      callback(null, !origin || origin === env.CLIENT_URL);
    },
    credentials: true,
  }),
);

// Friendly message shown when the session-check quota is exhausted.
const sessionRateLimitMessage = "too many request and wait for  the 2 or more time";

// Session checks (get-session) run on every page load, so they get their own,
// larger quota instead of consuming the strict login/signup limit.
const sessionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: sessionRateLimitMessage },
});

// Login/signup/OAuth requests keep the stricter 30-per-15-minutes limit.
// get-session is excluded here because it is counted by sessionLimiter above.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === "/get-session",
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use("/api/auth/get-session", sessionLimiter);
app.use("/api/auth", authLimiter);
app.all("/api/auth/*splat", toNodeHandler(auth));

app.use(express.json({ limit: "100kb" }));

app.use("/api/v1", apiLimiter, router);

app.get("/", (req: Request, res: Response) => {
  res.send("Hello World!");
});

app.use("/api/v1", (req: Request, res: Response) => {
  res.status(404).json({ message: "Not Found" });
});

// The paths the assignment names without "/v1" (same routers, same checks, same limit).
app.use("/api", apiLimiter, assignmentPathsRouter);

app.use("/api", (req: Request, res: Response) => {
  res.status(404).json({ message: "Not Found" });
});

// Global error handler: clients only see safe messages.
// Malformed JSON bodies get 400, expected business failures get their AppError status,
// and everything else is a generic 500.
app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
  if (error instanceof SyntaxError && "body" in error) {
    return res.status(400).json({ message: "Invalid JSON body" });
  }
  // A request body over the size limit (for example a license file over 4 MB).
  if (typeof error === "object" && error !== null && "type" in error && error.type === "entity.too.large") {
    return res.status(413).json({ message: "The file is too large" });
  }
  if (error instanceof AppError) {
    return res.status(error.statusCode).json({ message: error.message });
  }
  console.error(error);
  return res.status(500).json({ message: "Internal Server Error" });
});

export default app;

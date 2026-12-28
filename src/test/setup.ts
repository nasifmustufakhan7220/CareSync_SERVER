import { vi } from "vitest";

// Payment upkeep has its own tests. Elsewhere it does nothing, so the fake databases
// of other modules do not need payment data.
vi.mock("../modules/Payments/Payments.service.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../modules/Payments/Payments.service.ts")>()),
  releaseExpiredBookings: vi.fn(async () => {}),
  checkOpenPayments: vi.fn(async () => {}),
  closeOpenPayments: vi.fn(async () => {}),
}));

// requireAuth reads the user from the database on every request. Route tests use
// fake tokens and a fake database, so by default every token's account is usable.
// Tests about stale or inactive accounts override this with mockResolvedValueOnce.
vi.mock("../lib/account-status.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/account-status.ts")>()),
  checkAccount: vi.fn(async () => "OK"),
}));

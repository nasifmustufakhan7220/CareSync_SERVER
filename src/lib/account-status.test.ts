import { beforeEach, describe, expect, it, vi } from "vitest";

const findOne = vi.hoisted(() => vi.fn());

vi.mock("../config/db.ts", () => ({ db: { collection: () => ({ findOne }) }, client: {} }));
vi.unmock("./account-status.ts");

const { checkAccount } = await vi.importActual<typeof import("./account-status.ts")>(
  "./account-status.ts",
);

const ID = "65a000000000000000000001";

describe("checkAccount", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ["missing accountStatus counts as active", { role: "OPERATOR" }, "OK"],
    ["active", { role: "OPERATOR", accountStatus: "ACTIVE" }, "OK"],
    ["inactive", { role: "OPERATOR", accountStatus: "INACTIVE" }, "INACTIVE"],
    ["role changed", { role: "PATIENT" }, "STALE"],
    ["user deleted", null, "STALE"],
  ])("%s", async (_label, user, expected) => {
    findOne.mockResolvedValueOnce(user);
    expect(await checkAccount(ID, "OPERATOR")).toBe(expected);
  });

  it("treats an invalid user ID as stale without a query", async () => {
    expect(await checkAccount("bad", "OPERATOR")).toBe("STALE");
    expect(findOne).not.toHaveBeenCalled();
  });
});

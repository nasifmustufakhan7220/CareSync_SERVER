import { describe, expect, it } from "vitest";
import { auth } from "./auth.ts";

const hooks = auth.options.databaseHooks?.user;

describe("registration role allowlist", () => {
  it("has create and update hooks configured", () => {
    expect(typeof hooks?.create?.before).toBe("function");
    expect(typeof hooks?.update?.before).toBe("function");
  });

  it("keeps operator chosen at registration, coerces admin to patient", async () => {
    const before = hooks!.create!.before!;
    const asOperator = await before({ role: "OPERATOR"} as never);
    const asAdmin = await before({ role: "ADMIN"} as never);
    const asGarbage = await before({ role: "superuser"} as never);

    expect(asOperator).toMatchObject({ data: { role: "OPERATOR" } });
    expect(asAdmin).toMatchObject({ data: { role: "PATIENT" } });
    expect(asGarbage).toMatchObject({ data: { role: "PATIENT" } });
  });

  it("strips role from profile updates (no self-escalation)", async () => {
    const before = hooks!.update!.before!;
    const result = await before({ name: "Ayesha", role: "ADMIN"} as never);
    expect(result).toMatchObject({ data: { name: "Ayesha" } });
    expect(result).not.toMatchObject({ data: { role: "ADMIN" } });
  });
});

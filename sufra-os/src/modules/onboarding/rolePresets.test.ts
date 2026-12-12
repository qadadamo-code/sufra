import { describe, expect, it } from "vitest";
import { roleChanges } from "./rolePresets";
import { rolesFor } from "./presets";

describe("role presets → staff", () => {
  const presets = rolesFor("medium", "grill");
  const m = (id: string, role: string, active = true) => ({ id, name: id, role, active }) as never;
  it("changes only what differs, never the owner, the person applying it or inactive staff", () => {
    const members = [m("o", "owner"), m("me", "manager"), m("a", "waiter"), m("b", "cashier"), m("c", "chef", false), m("d", "kitchen")];
    const picks = { o: "cashier", me: "cashier", a: "cashier", b: "cashier", c: "kitchen", d: "nope" };
    expect(roleChanges(members, picks, presets, "me")).toEqual([{ membershipId: "a", name: "a", from: "waiter", to: "cashier", preset: "كاشير" }]);
  });
  it("every preset maps to a real app role", () => {
    for (const p of rolesFor("chain", "fine")) expect(["admin", "manager", "chef", "kitchen", "cashier"]).toContain(p.role);
  });
});

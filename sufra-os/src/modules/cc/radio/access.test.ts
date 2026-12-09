import { describe, expect, it } from "vitest";
import { groupsOf, mayTalk, radioLive, radioOn } from "./access";

const owner = { id: "o", role: "owner" };
const chef = { id: "c", role: "chef" };
const waiter = { id: "w", role: "waiter" };
const r = { access: { c: { on: true, peers: ["o"] }, w: { on: true, peers: "all" as const } }, groups: [{ id: "g", name: "المطبخ", memberIds: ["c", "w", "x"] }] };

describe("radio access", () => {
  it("owner always on; others only when ticked", () => {
    expect(radioOn(r, owner)).toBe(true);
    expect(radioOn(r, chef)).toBe(true);
    expect(radioOn(r, { id: "x", role: "kitchen" })).toBe(false);
  });
  it("direct talk follows the sender's list", () => {
    expect(mayTalk(r, chef, owner)).toBe(true);
    expect(mayTalk(r, chef, waiter)).toBe(false);
    expect(mayTalk(r, waiter, chef)).toBe(true);
    expect(mayTalk(r, owner, waiter)).toBe(true);
    expect(mayTalk(r, waiter, { id: "x", role: "kitchen" })).toBe(false);
  });
  it("groups need the member allowed", () => {
    expect(groupsOf(r, chef).map((g) => g.id)).toEqual(["g"]);
    expect(groupsOf(r, { id: "x", role: "kitchen" })).toEqual([]);
  });
  it("live: owner by default, others when ticked", () => {
    expect(radioLive(r, owner)).toBe(true);
    expect(radioLive(r, chef)).toBe(false);
    expect(radioLive({ ...r, access: { ...r.access, c: { on: true, peers: ["o"], live: true } } }, chef)).toBe(true);
  });
});

describe("withDriverTeam (لاسلكي المندوبين)", () => {
  it("supervisors talk to every driver and the team group; drivers talk to supervisors only", async () => {
    const { withDriverTeam, maySend, mayTalk, groupsOf, DRIVERS_GROUP } = await import("./access");
    const r = withDriverTeam({ access: { d1: { on: true, peers: "all" } }, groups: [] }, ["d1", "d2"], ["s1", "d1"]);
    const m = (id: string) => ({ id, role: "cashier" });
    expect(mayTalk(r, m("s1"), m("d2"))).toBe(true);
    expect(mayTalk(r, m("d1"), m("s1"))).toBe(true);
    expect(mayTalk(r, m("d1"), m("d2"))).toBe(false);
    const g = groupsOf(r, m("d2")).find((x) => x.id === DRIVERS_GROUP)!;
    expect(maySend(g, "d2")).toBe(false);
    expect(maySend(g, "s1")).toBe(true);
  });
});

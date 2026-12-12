import { describe, expect, it } from "vitest";
import { addLine, type CartLine } from "./cart";
import { emptyGroup, groupCode, groupSummary, isGroupCode, mergedCart, parseGroupEvent, pruneIdle, reduceGroup, type GroupEvent, type MemberSnapshot } from "./group";

const lines = (...a: [string, number, string[]?, string?][]): CartLine[] => a.reduce<CartLine[]>((acc, [itemId, qty, mods = [], notes = ""]) => addLine(acc, { itemId, qty, modifierIds: mods, notes }), []);
const snap = (id: string, rev: number, l: CartLine[], o: Partial<MemberSnapshot> = {}): GroupEvent => ({ t: "snap", s: { member: { id, name: id, avatar: "🍋" }, rev, at: rev * 10, round: 0, lines: l, ready: false, ...o } });
const run = (evs: GroupEvent[], max?: number) => evs.reduce((s, e) => reduceGroup(s, e, max), emptyGroup());

describe("group cart", () => {
  it("merges members' lines: same item + options collapse, different options stay apart", () => {
    const s = run([snap("a", 1, lines(["kofta", 1, ["rice"]], ["cola", 2])), snap("b", 1, lines(["kofta", 2, ["rice"]], ["kofta", 1, ["fries"]]))]);
    const m = mergedCart(s);
    const kr = m.find((l) => l.itemId === "kofta" && l.modifierIds.includes("rice"))!;
    expect(kr.qty).toBe(3);
    expect(kr.by).toEqual([{ memberId: "a", qty: 1 }, { memberId: "b", qty: 2 }]);
    expect(m.find((l) => l.modifierIds.includes("fries"))!.qty).toBe(1);
    expect(groupSummary(s)).toMatchObject({ members: 2, items: 6 });
  });

  it("latest rev wins; late / duplicate / out-of-order messages converge", () => {
    const e1 = snap("a", 1, lines(["kofta", 1]));
    const e2 = snap("a", 2, lines(["kofta", 3]));
    const inOrder = run([e1, e2]);
    const shuffled = run([e2, e1, e2]);
    expect(mergedCart(inOrder)).toEqual(mergedCart(shuffled));
    expect(mergedCart(shuffled)[0]!.qty).toBe(3);
  });

  it("placed clears everyone for the round and ignores stale snapshots from before it", () => {
    let s = run([snap("a", 1, lines(["kofta", 1]), { ready: true }), snap("b", 1, lines(["cola", 1]), { ready: true })]);
    expect(groupSummary(s).allReady).toBe(true);
    s = reduceGroup(s, { t: "placed", round: 0, by: "a", orderNo: 12, at: 99 });
    expect(mergedCart(s)).toEqual([]);
    expect(s.round).toBe(1);
    expect(s.lastPlaced?.orderNo).toBe(12);
    // a late snapshot from round 0 must not resurrect the old cart
    s = reduceGroup(s, snap("b", 5, lines(["cola", 1])));
    expect(mergedCart(s)).toEqual([]);
    s = reduceGroup(s, snap("b", 6, lines(["tea", 1]), { round: 1 }));
    expect(mergedCart(s).map((l) => l.itemId)).toEqual(["tea"]);
  });

  it("caps members, handles leave, prunes idle empty phones", () => {
    const s = run([snap("a", 1, []), snap("b", 1, lines(["x", 1])), snap("c", 1, [])], 2);
    expect(Object.keys(s.members)).toEqual(["a", "b"]);
    expect(Object.keys(reduceGroup(s, { t: "leave", memberId: "a", at: 1 }).members)).toEqual(["b"]);
    expect(Object.keys(pruneIdle(s, 100_000, 60_000).members)).toEqual(["b"]);
  });

  it("group codes are 4 digits without a leading zero", () => {
    expect(isGroupCode(groupCode(() => 0))).toBe(true);
    expect(isGroupCode(groupCode(() => 0.9999))).toBe(true);
    expect(isGroupCode("0123")).toBe(false);
  });
});

describe("group wire validation", () => {
  it("drops malformed events, unknown items, clamps qty and strips control chars", () => {
    expect(parseGroupEvent(null)).toBeNull();
    expect(parseGroupEvent({ t: "snap", s: { member: {} } })).toBeNull();
    const e = parseGroupEvent({ t: "snap", s: { member: { id: "a", name: "Ali‮" }, rev: 2, at: 5, round: 0, lines: [{ itemId: "kofta", qty: 999, modifierIds: [] , notes: "x" }, { itemId: "hack", qty: 1 }] } }, new Set(["kofta"]));
    expect(e?.t).toBe("snap");
    if (e?.t !== "snap") return;
    expect(e.s.member.name).toBe("Ali");
    expect(e.s.lines).toHaveLength(1);
    expect(e.s.lines[0]!.qty).toBe(50);
  });
});

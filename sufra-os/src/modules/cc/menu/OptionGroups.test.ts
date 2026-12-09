import { describe, expect, it } from "vitest";
import type { Modifier, ModifierGroup } from "@/data/types";
import { similarGroups } from "./OptionGroups";

const g = (id: string, ar: string, at = "2026-01-01"): ModifierGroup => ({ id, name: { ar, en: ar }, min: 0, max: 3, sort: 0, createdAt: at, updatedAt: at, restaurantId: "r" } as ModifierGroup);
const m = (groupId: string, ar: string, price: number): Modifier => ({ id: groupId + ar, groupId, name: { ar, en: ar }, price, isDefault: false, available: true, sort: 0 } as Modifier);

describe("similarGroups", () => {
  it("joins copies with the same options and keeps the one on most items", () => {
    const groups = [g("a", "الإضافات"), g("b", "الإضافات "), g("c", "الإضافات"), g("d", "الصوص")];
    const mods = [m("a", "جبنة", 10), m("b", "جبنة", 10), m("c", "جبنة", 15), m("d", "جبنة", 10)];
    const items = [{ modifierGroupIds: ["b"] }, { modifierGroupIds: ["b", "a"] }, { modifierGroupIds: ["c"] }];
    const out = similarGroups(groups, mods, items);
    expect(out).toHaveLength(1);
    expect(out[0].groups.map((x) => x.id)).toEqual(["b", "a"]);
    expect(out[0].items).toBe(2);
  });
});

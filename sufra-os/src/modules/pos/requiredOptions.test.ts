import { describe, expect, it } from "vitest";
import { incompleteLines, missingGroups } from "./requiredOptions";

const g = (id: string, min: number, required = false) => ({ id, min, max: 1, sort: 0, required, name: { ar: id, en: id } }) as never;
const groups = [g("size", 1), g("sauce", 0), g("bread", 0, true), g("empty", 1)];
const mods = [{ groupId: "size" }, { groupId: "sauce" }, { groupId: "bread" }];
const item = { modifierGroupIds: ["size", "sauce", "bread", "empty"] };

describe("required options", () => {
  it("finds required groups not filled, skipping groups with nothing on sale", () => {
    expect(missingGroups(item, [], groups, mods).map((x: { id: string }) => x.id)).toEqual(["size", "bread"]);
    expect(missingGroups(item, [{ groupId: "size" }, { groupId: "bread" }], groups, mods)).toEqual([]);
  });
  it("marks incomplete bill lines, ignoring void ones", () => {
    const lines = [
      { id: "a", itemId: "i", status: "new", modifiers: [] },
      { id: "b", itemId: "i", status: "void", modifiers: [] },
      { id: "c", itemId: "i", status: "new", modifiers: [{ groupId: "size" }, { groupId: "bread" }] },
    ] as never;
    expect([...incompleteLines(lines, [{ id: "i", ...item }] as never, groups, mods)]).toEqual(["a"]);
  });
});

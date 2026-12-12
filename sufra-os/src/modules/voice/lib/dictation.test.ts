import { describe, expect, it } from "vitest";
import { extractTableGuests, parseDictation } from "./dictation";
import { MENU } from "./testMenu";

describe("waiter dictation", () => {
  it("parses table, guests, quantities, sizes and notes", () => {
    const d = parseDictation("ترابيزة ٥ لـ ٤ أفراد، اتنين كشري كبير من غير بصل وواحد بيبسي", MENU);
    expect(d.table).toBe("5");
    expect(d.guests).toBe(4);
    expect(d.lines).toHaveLength(2);
    expect(d.lines[0]).toMatchObject({ itemId: "i-koshary", qty: 2 });
    expect(d.lines[0].modifierIds).toEqual(expect.arrayContaining(["m-large", "m-noonion"]));
    expect(d.lines[1]).toMatchObject({ itemId: "i-pepsi", qty: 1 });
  });
  it("splits on numbers without separators and merges repeats", () => {
    const d = parseDictation("2 كشري 3 بيبسي وكمان كشري", MENU);
    expect(d.lines.find((l) => l.itemId === "i-koshary")?.qty).toBe(3);
    expect(d.lines.find((l) => l.itemId === "i-pepsi")?.qty).toBe(3);
  });
  it("turns unknown options into notes and keeps unknown words", () => {
    const d = parseDictation("كفتة مشوية من غير طحينة، وبيتزا", MENU);
    expect(parseDictation("كفتة من غير طحينة وبيبسي", MENU).lines.map((l) => l.itemId)).toEqual(["i-kofta", "i-pepsi"]);
    expect(d.lines[0]).toMatchObject({ itemId: "i-kofta", notes: "بدون طحينه" });
    expect(d.unknown).toEqual(["بيتزا"]);
  });
  it("English dictation", () => {
    const d = parseDictation("table 7, two koshary large and one lemon mint", MENU);
    expect(d.table).toBe("7");
    expect(d.lines.map((l) => [l.itemId, l.qty])).toEqual([["i-koshary", 2], ["i-lemon", 1]]);
    expect(d.lines[0].modifierIds).toContain("m-large");
  });
  it("only one option per pick-one group (last said wins)", () => {
    const d = parseDictation("كشري صغير لا كبير", MENU);
    expect(d.lines[0].modifierIds.filter((id) => id === "m-small" || id === "m-large")).toHaveLength(1);
  });
  it("spicy maps to the item's hot option", () => {
    expect(parseDictation("كشري حار", MENU).lines[0].modifierIds).toContain("m-hot");
    expect(parseDictation("بيبسي حار", MENU).lines[0].notes).toBe("حار");
  });
  it("extracts table/guests only when said", () => {
    expect(extractTableGuests("كشري").table).toBeNull();
    expect(extractTableGuests("احنا 3").guests).toBe(3);
  });
});

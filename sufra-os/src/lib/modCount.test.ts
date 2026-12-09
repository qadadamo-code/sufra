import { describe, expect, it } from "vitest";
import { modText } from "./modCount";

describe("modText", () => {
  const mods = [{ name: "قطعة لحمة" }, { name: "شريحة جبنة" }, { name: "شريحة جبنة" }];
  it("scales the options with the line qty", () => {
    expect(modText(mods, 2, (m) => m.name)).toEqual(["+2 قطعة لحمة", "+4 شريحة جبنة"]);
    expect(modText(mods, 3, (m) => m.name)).toEqual(["+3 قطعة لحمة", "+6 شريحة جبنة"]);
    expect(modText([{ name: "صوص" }], 1, (m) => m.name)).toEqual(["صوص"]);
  });
});

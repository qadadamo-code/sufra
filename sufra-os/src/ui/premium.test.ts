import { describe, expect, it } from "vitest";
import { moveItem } from "./ReorderList";
import { otpDigits } from "./OtpInput";
import { periodPresets, parseDay, isoDay } from "./DatePicker";
import { activeFilterCount } from "./data/FilterBar";
import { clampMenu, groupItems } from "@/lib/ux/ctxMenu";
import { kindForPath } from "@/shell/Skeletons";

describe("premium components (pure parts)", () => {
  it("moveItem reorders without mutating", () => {
    const l = ["a", "b", "c", "d"];
    expect(moveItem(l, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(l, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveItem(l, 1, 99)).toEqual(["a", "c", "d", "b"]);
    expect(l).toEqual(["a", "b", "c", "d"]);
  });
  it("otpDigits keeps digits, turns Arabic-Indic into Latin, caps the length", () => {
    expect(otpDigits("١٢٣ ٤٥٦٧", 6)).toBe("123456");
    expect(otpDigits("a1-2b3", 6)).toBe("123");
    expect(otpDigits("۱۲", 4)).toBe("12");
  });
  it("period presets follow an Egyptian week (Saturday first) and local days", () => {
    const p = periodPresets(new Date(2026, 11, 9)); // Wed 9 Dec 2026
    expect(p.today).toEqual({ from: "2026-12-09", to: "2026-12-09" });
    expect(p.week.from).toBe("2026-12-05"); // Saturday
    expect(p.month.from).toBe("2026-12-01");
    expect(p.last7.from).toBe("2026-12-03");
    expect(p.lastMonth).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(isoDay(parseDay("2026-02-28"))).toBe("2026-02-28");
  });
  it("activeFilterCount counts fields with a value", () => {
    const f = [{ key: "a", label: "a", options: [] }, { key: "b", label: "b", multi: true, options: [] }, { key: "c", label: "c", options: [] }];
    expect(activeFilterCount(f, { a: "x", b: [], c: undefined })).toBe(1);
    expect(activeFilterCount(f, { a: "", b: ["1", "2"] })).toBe(1);
  });
  it("context menu: groups keep order; the menu stays on screen", () => {
    const it = (id: string, group?: string) => ({ id, label: id, group, perform: () => {} });
    expect(groupItems([it("a", "x"), it("b"), it("c", "x")]).map((g) => g.map((i) => i.id))).toEqual([["a", "c"], ["b"]]);
    expect(clampMenu(1000, 700, 200, 150, 1024, 768)).toEqual({ x: 1024 - 200 - 8, y: 550 });
    expect(clampMenu(-5, 10, 200, 150, 1024, 768)).toEqual({ x: 8, y: 10 });
  });
  it("shell skeleton follows the screen kind", () => {
    expect(kindForPath("/pos")).toBe("pos");
    expect(kindForPath("/floor")).toBe("board");
    expect(kindForPath("/summary")).toBe("dashboard");
    expect(kindForPath("/finance/journal")).toBe("list");
    expect(kindForPath("/settings/tax")).toBe("form");
  });
});

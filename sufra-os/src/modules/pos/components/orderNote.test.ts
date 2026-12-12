import { describe, expect, it } from "vitest";
import { splitNote, toggleNotePart } from "./OrderNoteDialog";

describe("order note chips", () => {
  it("splits on Arabic comma, comma and middle dot", () => {
    expect(splitNote("بسرعة · حساسية، تيك أواي,x")).toEqual(["بسرعة", "حساسية", "تيك أواي", "x"]);
  });
  it("toggles a part on and off without touching free text", () => {
    const a = toggleNotePart("العميل مستعجل", "التقديم مع بعض");
    expect(a).toBe("العميل مستعجل · التقديم مع بعض");
    expect(toggleNotePart(a, "التقديم مع بعض")).toBe("العميل مستعجل");
  });
});

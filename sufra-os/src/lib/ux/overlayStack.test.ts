import { describe, expect, it, vi } from "vitest";
import { createOverlayStack, isTypingTarget, resolveOverlayKey, stepIn } from "./overlayStack";

const h = (o: Partial<Parameters<typeof resolveOverlayKey>[1]> = {}) => ({ onClose: vi.fn(), ...o });

describe("resolveOverlayKey", () => {
  it("Esc closes the top overlay, even while typing", () => {
    expect(resolveOverlayKey({ key: "Escape" }, h(), { rtl: true, typing: true })).toBe("close");
    expect(resolveOverlayKey({ key: "Esc" }, h(), { rtl: false, typing: false })).toBe("close");
  });
  it("does nothing without an overlay, while composing, or when already handled", () => {
    expect(resolveOverlayKey({ key: "Escape" }, null, { rtl: true, typing: false })).toBeNull();
    expect(resolveOverlayKey({ key: "Escape", isComposing: true }, h(), { rtl: true, typing: false })).toBeNull();
    expect(resolveOverlayKey({ key: "Escape", defaultPrevented: true }, h(), { rtl: true, typing: false })).toBeNull();
  });
  it("arrows follow the visual direction: RTL → is previous, ← is next", () => {
    const top = h({ onPrev: vi.fn(), onNext: vi.fn() });
    expect(resolveOverlayKey({ key: "ArrowLeft" }, top, { rtl: true, typing: false })).toBe("next");
    expect(resolveOverlayKey({ key: "ArrowRight" }, top, { rtl: true, typing: false })).toBe("prev");
    expect(resolveOverlayKey({ key: "ArrowLeft" }, top, { rtl: false, typing: false })).toBe("prev");
    expect(resolveOverlayKey({ key: "ArrowRight" }, top, { rtl: false, typing: false })).toBe("next");
  });
  it("arrows are left alone when typing, with a modifier, or when the overlay cannot move", () => {
    const top = h({ onPrev: vi.fn(), onNext: vi.fn(), onDown: vi.fn() });
    expect(resolveOverlayKey({ key: "ArrowLeft" }, top, { rtl: true, typing: true })).toBeNull();
    expect(resolveOverlayKey({ key: "ArrowLeft", altKey: true }, top, { rtl: true, typing: false })).toBeNull();
    expect(resolveOverlayKey({ key: "ArrowLeft" }, h(), { rtl: true, typing: false })).toBeNull();
    expect(resolveOverlayKey({ key: "ArrowDown" }, top, { rtl: true, typing: false })).toBe("down");
    expect(resolveOverlayKey({ key: "ArrowUp" }, top, { rtl: true, typing: false })).toBeNull();
  });
});

describe("createOverlayStack", () => {
  it("top is the last opened; removing it reveals the one below", () => {
    const s = createOverlayStack();
    const a = s.push(h());
    const b = s.push(h());
    expect(s.top()).toBe(b);
    s.remove(b);
    expect(s.top()).toBe(a);
    s.remove(a);
    expect(s.top()).toBeNull();
    expect(s.size()).toBe(0);
  });
  it("an overlay INSIDE another is on top even if it registered first (effects run child-first)", () => {
    type El = { id: string };
    const outer = { id: "outer" } as unknown as HTMLElement;
    const inner = { id: "inner" } as unknown as HTMLElement;
    const contains = (o: HTMLElement, i: HTMLElement) => (o as unknown as El).id === "outer" && (i as unknown as El).id === "inner";
    const s = createOverlayStack(contains);
    const child = s.push(h({ el: () => inner }));
    s.push(h({ el: () => outer }));
    expect(s.top()).toBe(child);
  });
  it("notifies subscribers and survives a throwing listener", () => {
    const s = createOverlayStack();
    const ok = vi.fn();
    s.subscribe(() => {
      throw new Error("boom");
    });
    s.subscribe(ok);
    const e = s.push(h());
    s.remove(e);
    expect(ok).toHaveBeenCalledTimes(2);
  });
  it("update changes handlers in place (dismissible)", () => {
    const s = createOverlayStack();
    const e = s.push(h({ dismissible: false }));
    s.update(e, { dismissible: true });
    expect(s.top()?.dismissible).toBe(true);
  });
});

describe("helpers", () => {
  it("stepIn moves without wrapping", () => {
    const l = ["a", "b", "c"];
    expect(stepIn(l, "b", 1)).toBe("c");
    expect(stepIn(l, "c", 1)).toBeNull();
    expect(stepIn(l, "a", -1)).toBeNull();
    expect(stepIn(l, "z", 1)).toBeNull();
  });
  it("isTypingTarget knows text boxes from buttons", () => {
    expect(isTypingTarget({ tagName: "INPUT", type: "text" } as unknown as HTMLElement)).toBe(true);
    expect(isTypingTarget({ tagName: "INPUT", type: "checkbox" } as unknown as HTMLElement)).toBe(false);
    expect(isTypingTarget({ tagName: "TEXTAREA" } as unknown as HTMLElement)).toBe(true);
    expect(isTypingTarget({ tagName: "BUTTON", isContentEditable: false } as unknown as HTMLElement)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

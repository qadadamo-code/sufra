import { describe, expect, it } from "vitest";
import { LAST_PLACE_MAX_AGE_MS, PAGE_QUERY_MAX_AGE_MS, cleanQuery, pageQueryToRestore, placeToRestore, previousPlace, rememberPageQuery, rememberPlace, rememberScroll, scrollToRestore, type Store } from "./lastPlace";

const mem = (): Store => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

describe("last place", () => {
  it("remembers the screen and gives it back within 12 hours", () => {
    const s = mem();
    rememberPlace("/finance/journal?month=2026-12", 1000, s);
    expect(placeToRestore(2000, s)).toBe("/finance/journal?month=2026-12");
    expect(placeToRestore(1000 + LAST_PLACE_MAX_AGE_MS + 1, s)).toBe("");
  });
  it("keeps the previous screen when the page changes, not when only the query changes", () => {
    const s = mem();
    rememberPlace("/orders", 1, s);
    rememberPlace("/orders?q=5", 2, s);
    expect(previousPlace(s)).toBe("");
    rememberPlace("/customers", 3, s);
    expect(previousPlace(s)).toBe("/orders?q=5");
  });
  it("never remembers sign-in, guest pages or the root", () => {
    const s = mem();
    rememberPlace("/login/pin", 1, s);
    rememberPlace("/r/sufra-zamalek", 1, s);
    rememberPlace("/", 1, s);
    expect(placeToRestore(2, s)).toBe("");
  });
  it("survives broken storage values", () => {
    const s = mem();
    s.setItem("sufra.lastPlace", "{not json");
    expect(placeToRestore(1, s)).toBe("");
  });
});

describe("page query memory", () => {
  it("restores the last query on a bare page; a deep link wins", () => {
    const s = mem();
    rememberPageQuery("/customers", "?tier=gold&q=محمد", 1000, s);
    expect(pageQueryToRestore("/customers", "", 2000, s)).toBe("?tier=gold&q=%D9%85%D8%AD%D9%85%D8%AF");
    expect(pageQueryToRestore("/customers", "?tier=silver", 2000, s)).toBe("");
    expect(pageQueryToRestore("/customers", "", 1000 + PAGE_QUERY_MAX_AGE_MS + 1, s)).toBe("");
  });
  it("keys that open things are never restored", () => {
    expect(cleanQuery("?new=1&tier=gold&edit=5")).toBe("?tier=gold");
    expect(cleanQuery("?new=1")).toBe("");
    const s = mem();
    rememberPageQuery("/stores/count", "?new=1", 1, s);
    expect(pageQueryToRestore("/stores/count", "", 2, s)).toBe("");
  });
  it("clearing the filters forgets the saved query", () => {
    const s = mem();
    rememberPageQuery("/orders", "?q=12", 1, s);
    rememberPageQuery("/orders", "", 2, s);
    expect(pageQueryToRestore("/orders", "", 3, s)).toBe("");
  });
  it("scroll memory per page", () => {
    const s = mem();
    rememberScroll("/orders", 640, s);
    expect(scrollToRestore("/orders", s)).toBe(640);
    rememberScroll("/orders", 10, s);
    expect(scrollToRestore("/orders", s)).toBe(0);
  });
});

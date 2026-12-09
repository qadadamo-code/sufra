import { describe, expect, it } from "vitest";
import { calmDuration, notifAlerts, notifLevel } from "./notifCalm";
import { DIGEST_WINDOW_MS, DUP_MS, digestLines, mergeNotif, whoPhrase, type DigestItem } from "./notifDigest";

describe("notifLevel", () => {
  it("an explicit level wins", () => {
    expect(notifLevel({ level: "low", tone: "error", title: "عاجل" })).toBe("low");
  });
  it("errors and words that ask for action are high — before any calm rule", () => {
    expect(notifLevel({ tone: "error", title: "اتحفظ" })).toBe("high");
    expect(notifLevel({ title: "طلب موافقة على خصم" })).toBe("high");
    expect(notifLevel({ title: "Refund needs approval" })).toBe("high");
    expect(notifLevel({ id: "approval:12", title: "x" })).toBe("high");
  });
  it("information-only news is low; the unknown stays normal", () => {
    expect(notifLevel({ title: "اتحفظ" })).toBe("low");
    expect(notifLevel({ title: "Saved" })).toBe("low");
    expect(notifLevel({ title: "ترابيزة ٤ جاهزة" })).toBe("normal");
    expect(notifLevel(null)).toBe("normal");
    expect(notifAlerts({ title: "Copied" })).toBe(false);
    expect(notifAlerts({ title: "طلب جديد" })).toBe(true);
  });
  it("durations: high stays longer, low is short", () => {
    expect(calmDuration("high", "error")).toBeGreaterThan(calmDuration("normal", "error"));
    expect(calmDuration("low")).toBeLessThan(calmDuration("normal"));
    expect(calmDuration("normal", "success")).toBe(3500);
  });
});

describe("mergeNotif", () => {
  const n = (over: Partial<DigestItem>): DigestItem => ({ id: Math.random(), at: 1000, ...over });
  it("same group inside the window merges into ONE item with a count and lines", () => {
    let list: DigestItem[] = [];
    list = mergeNotif(list, n({ id: 1, group: "ready", line: "ترابيزة ٤", who: "صابر", at: 0 })).list;
    const r = mergeNotif(list, n({ id: 2, group: "ready", line: "ترابيزة ٧", who: "ربيع", at: 5000 }));
    expect(r.kind).toBe("merged");
    expect(r.list).toHaveLength(1);
    expect(r.item.id).toBe(1);
    expect(r.item.count).toBe(2);
    expect(r.item.lines).toEqual(["ترابيزة ٤", "ترابيزة ٧"]);
    expect(r.item.whoList).toEqual(["صابر", "ربيع"]);
    expect(r.item.firstAt).toBe(0);
  });
  it("a double fire (same line within DUP_MS) folds without counting", () => {
    let list = mergeNotif([], n({ group: "g", line: "x", at: 0 })).list;
    const r = mergeNotif(list, n({ group: "g", line: "x", at: DUP_MS - 1 }));
    expect(r.kind).toBe("dup");
    expect(r.item.count).toBe(1);
    list = r.list;
    expect(list).toHaveLength(1);
  });
  it("outside the window or another group starts a new item", () => {
    const list = mergeNotif([], n({ group: "g", line: "a", at: 0 })).list;
    expect(mergeNotif(list, n({ group: "g", line: "b", at: DIGEST_WINDOW_MS + 1 })).kind).toBe("new");
    expect(mergeNotif(list, n({ group: "h", line: "b", at: 10 })).kind).toBe("new");
    expect(mergeNotif(list, n({ line: "b", at: 10 })).kind).toBe("new");
  });
  it("the merged item moves to the end (newest)", () => {
    let list = mergeNotif([], n({ id: "a", group: "g", line: "1", at: 0 })).list;
    list = mergeNotif(list, n({ id: "b", group: "other", line: "x", at: 10 })).list;
    list = mergeNotif(list, n({ id: "c", group: "g", line: "2", at: 20 })).list;
    expect(list.map((x) => x.id)).toEqual(["b", "a"]);
  });
  it("phrases: who and digest lines in Arabic and English", () => {
    expect(whoPhrase(["سارة"])).toBe("سارة");
    expect(whoPhrase(["سارة", "منى", "تامر", "هالة"])).toBe("سارة ومنى و٢ غيرهم");
    expect(whoPhrase([], "en")).toBe("the team");
    expect(digestLines({ lines: ["a", "b", "c", "d"], count: 6 }, 2, "en")).toEqual(["d", "c", "… and 4 more"]);
  });
});

import { describe, expect, it } from "vitest";
import { TOURS } from "./tour/content";
import { placeCard, resolveTarget, resumeStep, shouldAutoStart, stepsFor, toursFor, type DocLike, type ElLike, type RectLike, type Tour } from "./tour/model";
import { seenOnVisit, unseenFor, type WhatsNew } from "./tour/whatsNew";
import { connState, isAuthError } from "./connection";
import { cleanQuery } from "./lastPlace";

const rect = (top: number, left: number, w: number, h: number): RectLike => ({ top, left, width: w, height: h, bottom: top + h, right: left + w });
const el = (r: RectLike): ElLike => ({ getBoundingClientRect: () => r });
const doc = (map: Record<string, ElLike[]>): DocLike => ({
  querySelectorAll: (sel: string) => {
    if (sel === "!!bad") throw new Error("bad selector");
    return map[sel] ?? [];
  },
});

const tour: Tour = {
  id: "t",
  title: { ar: "t", en: "t" },
  roles: ["owner", "cashier"],
  steps: [
    { id: "a", title: { ar: "", en: "" }, body: { ar: "", en: "" }, target: "#a" },
    { id: "fin", title: { ar: "", en: "" }, body: { ar: "", en: "" }, path: "/finance" },
    { id: "own", title: { ar: "", en: "" }, body: { ar: "", en: "" }, roles: ["owner"] },
  ],
};

describe("tour targeting", () => {
  it("steps are scoped by role and by the screens in the person's menu", () => {
    expect(stepsFor(tour, { role: "owner", paths: ["/finance", "/summary"] }).map((s) => s.id)).toEqual(["a", "fin", "own"]);
    expect(stepsFor(tour, { role: "cashier", paths: ["/pos"] }).map((s) => s.id)).toEqual(["a"]);
    expect(stepsFor(tour, { role: "owner", paths: ["/finance/journal"] }).map((s) => s.id)).toContain("fin");
  });
  it("tours for a role that has no step left are dropped", () => {
    const only: Tour = { ...tour, steps: [tour.steps[1]] };
    expect(toursFor([only], { role: "cashier", paths: ["/pos"] })).toEqual([]);
    expect(toursFor([only], { role: "waiter", paths: ["/finance"] })).toEqual([]);
  });
  it("the first VISIBLE target wins; a hidden one falls back to mobileTarget, then null (centred card)", () => {
    const hidden = el(rect(0, 0, 0, 0));
    const off = el(rect(-200, 0, 50, 50));
    const shown = el(rect(100, 100, 50, 30));
    const step = { id: "x", title: { ar: "", en: "" }, body: { ar: "", en: "" }, target: "#side", mobileTarget: "#menu" };
    expect(resolveTarget(step, doc({ "#side": [hidden, shown] }), 1024, 768)).toBe(shown);
    expect(resolveTarget(step, doc({ "#side": [hidden, off], "#menu": [shown] }), 1024, 768)).toBe(shown);
    expect(resolveTarget(step, doc({}), 1024, 768)).toBeNull();
    expect(resolveTarget({ ...step, target: "!!bad" }, doc({ "#menu": [shown] }), 1024, 768)).toBe(shown);
  });
  it("the card goes below the target, else above, else a centred card", () => {
    expect(placeCard(rect(100, 100, 50, 30), { w: 300, h: 150 }, 1024, 768).side).toBe("bottom");
    expect(placeCard(rect(700, 100, 50, 30), { w: 300, h: 150 }, 1024, 768).side).toBe("top");
    const c = placeCard(null, { w: 300, h: 150 }, 1000, 800);
    expect(c).toEqual({ top: 325, left: 350, side: "center" });
    expect(placeCard(rect(100, 990, 20, 20), { w: 300, h: 150 }, 1024, 768).left).toBe(1024 - 300 - 12);
  });
  it("progress: done/skipped tours are not offered again; resume where you stopped", () => {
    expect(shouldAutoStart(tour, {}, "owner")).toBe(true);
    expect(shouldAutoStart(tour, { t: { status: "done", step: 2, at: 0 } }, "owner")).toBe(false);
    expect(shouldAutoStart(tour, { t: { status: "skipped", step: 0, at: 0 } }, "owner")).toBe(false);
    expect(shouldAutoStart(tour, {}, "waiter")).toBe(false);
    // QA SUF-05: a tour left half-way is not pushed again on the next sign-in
    expect(shouldAutoStart(tour, { t: { status: "in_progress", step: 1, at: 0 } }, "owner")).toBe(false);
    expect(resumeStep(tour, { t: { status: "in_progress", step: 9, at: 0 } }, 3)).toBe(2);
    expect(resumeStep(tour, { t: { status: "done", step: 2, at: 0 } }, 3)).toBe(0);
  });
  it("every shipped tour has a step for its roles and unique step ids", () => {
    for (const t of TOURS) {
      expect(t.steps.length).toBeGreaterThan(0);
      expect(new Set(t.steps.map((s) => s.id)).size).toBe(t.steps.length);
    }
  });
});

describe("what's new dots", () => {
  const list: WhatsNew[] = [
    { id: "n1", date: "2026-12-01", path: "/orders", title: { ar: "", en: "" } },
    { id: "n2", date: "2026-12-01", path: "/finance", title: { ar: "", en: "" }, roles: ["accountant"] },
    { id: "old", date: "2025-01-01", path: "/orders", title: { ar: "", en: "" } },
  ];
  const now = Date.parse("2026-12-09");
  it("a screen shows a dot for notes not seen, for the role, and not too old", () => {
    expect(unseenFor("/orders", new Set(), "owner", now, list).map((w) => w.id)).toEqual(["n1"]);
    expect(unseenFor("/finance", new Set(), "owner", now, list)).toEqual([]);
    expect(unseenFor("/finance", new Set(), "accountant", now, list).map((w) => w.id)).toEqual(["n2"]);
    expect(unseenFor("/orders", new Set(["n1"]), "owner", now, list)).toEqual([]);
  });
  it("opening the screen (or a page under it) marks its notes seen", () => {
    expect(seenOnVisit("/orders", new Set(), "owner", now, list)).toEqual(["n1"]);
    expect(seenOnVisit("/finance/journal", new Set(), "accountant", now, list)).toEqual(["n2"]);
    expect(seenOnVisit("/customers", new Set(), "owner", now, list)).toEqual([]);
  });
});

describe("session ended vs offline", () => {
  it("auth failures are a session problem, not a network one", () => {
    expect(isAuthError("JWT expired")).toBe(true);
    expect(isAuthError("401 Unauthorized")).toBe(true);
    expect(isAuthError("Failed to fetch")).toBe(false);
    expect(connState({ online: false, error: null, ended: false })).toBe("offline");
    expect(connState({ online: false, error: "JWT expired", ended: false })).toBe("session-ended");
    expect(connState({ online: true, error: null, ended: true })).toBe("session-ended");
    expect(connState({ online: true, error: "timeout", ended: false })).toBe("ok");
    expect(cleanQuery("")).toBe("");
  });
});

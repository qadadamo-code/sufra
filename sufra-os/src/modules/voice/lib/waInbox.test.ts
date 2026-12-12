import { describe, expect, it } from "vitest";
import type { Message } from "@/data/types";
import { DEFAULT_CONVERSATIONS } from "./settings";
import { addBusinessMinutes, autoTagsFor, boardSort, consentKeyword, fillReply, filterBoard, inHours, mergeTags, pickAssignee, slaState, visibleTo, type Conv } from "./waInbox";

const now = new Date(2026, 11, 12, 20, 0, 0);
const ago = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
const conv = (id: string, p: Partial<Conv> = {}): Conv => ({ id, restaurantId: "r", createdAt: ago(100), updatedAt: ago(1), phone: "+20100" + id, name: id, customerId: null, status: "open", assignedTo: null, unread: 1, lastMessageAt: ago(1), lastInboundAt: ago(1), lastPreview: "", lastAutoReplyAt: null, tags: [], ...p });
const msg = (cid: string, dir: "in" | "out", minsAgo: number, sentBy: string | null = dir === "out" ? "s1" : null, body = "x"): Message =>
  ({ id: `${cid}-${dir}-${minsAgo}`, restaurantId: "r", createdAt: ago(minsAgo), updatedAt: ago(minsAgo), conversationId: cid, direction: dir, channel: "whatsapp", kind: "text", template: null, lang: "ar", category: null, body, params: {}, media: null, status: "received", providerId: null, error: null, sentBy, sendAt: null, sentAt: null, deliveredAt: null, readAt: null, orderId: null, dedupeKey: null, costMicros: 0 });
const sla = { ...DEFAULT_CONVERSATIONS.sla, businessHoursOnly: false };

describe("SLA timers", () => {
  it("ok → warn → breach, and met after a human reply", () => {
    expect(slaState(conv("a"), [msg("a", "in", 1)], now, sla).state).toBe("ok");
    expect(slaState(conv("a"), [msg("a", "in", 4.5)], now, sla).state).toBe("warn");
    const b = slaState(conv("a"), [msg("a", "in", 9)], now, sla);
    expect(b.state).toBe("breach");
    expect(b.leftSec).toBe(-240);
    expect(slaState(conv("a"), [msg("a", "in", 9), msg("a", "out", 8)], now, sla).state).toBe("met");
    // an automated reply does not stop the clock
    expect(slaState(conv("a"), [msg("a", "in", 9), msg("a", "out", 8, null)], now, sla).state).toBe("breach");
    expect(slaState(conv("a", { status: "closed" }), [msg("a", "in", 9)], now, sla).state).toBe("none");
  });
  it("business hours (crossing midnight) pause the clock", () => {
    const hours = { from: "10:00", to: "02:00" };
    expect(inHours(new Date(2026, 0, 1, 1, 0), hours)).toBe(true);
    expect(inHours(new Date(2026, 0, 1, 5, 0), hours)).toBe(false);
    const due = addBusinessMinutes(new Date(2026, 0, 1, 1, 58), 5, hours);
    expect(due.getHours()).toBe(10);
    expect(due.getMinutes()).toBe(3);
  });
});

describe("routing, tags, filters", () => {
  const agents = [
    { id: "s1", name: "A", onShift: true, branchId: "b1" },
    { id: "s2", name: "B", onShift: true, branchId: null },
    { id: "s3", name: "C", onShift: false, branchId: null },
  ];
  it("least busy, round robin, branch and cap", () => {
    const open = [conv("x", { assignedTo: "s1" }), conv("y", { assignedTo: "s1" })];
    expect(pickAssignee(conv("n"), agents, open, "least_busy", 12)).toBe("s2");
    expect(pickAssignee(conv("n"), agents, [], "round_robin", 12, "s1")).toBe("s2");
    expect(pickAssignee(conv("n"), agents, [], "round_robin", 12, "s2")).toBe("s1");
    expect(pickAssignee(conv("n", { branchId: "b9" }), agents, [], "least_busy", 12)).toBe("s2");
    expect(pickAssignee(conv("n"), agents, open, "least_busy", 2)).toBe("s2");
    expect(pickAssignee(conv("n"), agents, [], "manual", 12)).toBeNull();
  });
  it("auto tags and merging", () => {
    expect(autoTagsFor("عايز اطلب كشري توصيل")).toEqual(expect.arrayContaining(["order"]));
    expect(autoTagsFor("الأكل وصل بارد ومتأخر")).toContain("complaint");
    expect(autoTagsFor("I want to book a table for 4")).toContain("booking");
    expect(mergeTags(["VIP", "order"], ["order", "price"])).toEqual(["vip", "order", "price"]);
  });
  it("opt-in / opt-out keywords", () => {
    const k = DEFAULT_CONVERSATIONS.optOutKeywords;
    expect(consentKeyword("STOP", k)).toBe("opt_out");
    expect(consentKeyword("إلغاء", k)).toBe("opt_out");
    expect(consentKeyword("اشترك", k)).toBe("opt_in");
    expect(consentKeyword("عايز الغي الطلب بتاعي لو سمحت", k)).toBeNull();
  });
  it("branch visibility, filters and board order", () => {
    expect(visibleTo(conv("a", { branchId: "b2" }), "cashier", "b1")).toBe(false);
    expect(visibleTo(conv("a", { branchId: null }), "cashier", "b1")).toBe(true);
    expect(visibleTo(conv("a", { branchId: "b2" }), "manager", "b1")).toBe(true);
    const cs = [conv("a", { branchId: "b1", tags: ["order"] }), conv("b", { tags: ["complaint"], assignedTo: "s1" })];
    const s = () => ({ state: "ok" as const, dueAt: null, leftSec: 100 });
    expect(filterBoard(cs, { branchId: "central", tag: "all", assignee: "all", sla: "all", q: "" }, null, s).map((c) => c.id)).toEqual(["b"]);
    expect(filterBoard(cs, { branchId: "all", tag: "order", assignee: "all", sla: "all", q: "" }, null, s).map((c) => c.id)).toEqual(["a"]);
    expect(filterBoard(cs, { branchId: "all", tag: "all", assignee: "me", sla: "all", q: "" }, "s1", s).map((c) => c.id)).toEqual(["b"]);
    const sorted = [{ c: cs[0], s: { state: "ok" as const, dueAt: null, leftSec: 50 } }, { c: cs[1], s: { state: "breach" as const, dueAt: null, leftSec: -5 } }].sort(boardSort);
    expect(sorted[0].c.id).toBe("b");
    expect(fillReply("أهلًا {name} {x}", { name: "منى" })).toBe("أهلًا منى {x}");
  });
});

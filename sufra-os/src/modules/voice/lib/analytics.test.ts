import { describe, expect, it } from "vitest";
import type { Message } from "@/data/types";
import { byGroup, classifyQuestion, conversationSentiment, conversion, responseTimes, sentimentOf, since, toCsv, topQuestions, voiceSummary, volumeByHour } from "./analytics";
import type { Conv } from "./waInbox";

const t0 = new Date(2026, 11, 12, 20, 0, 0).getTime();
const at = (min: number) => new Date(t0 + min * 60_000).toISOString();
const msg = (cid: string, dir: "in" | "out", min: number, body = "x", sentBy: string | null = dir === "out" ? "s1" : null, orderId: string | null = null): Message =>
  ({ id: `${cid}${dir}${min}`, restaurantId: "r", createdAt: at(min), updatedAt: at(min), conversationId: cid, direction: dir, channel: "whatsapp", kind: "text", template: null, lang: "ar", category: null, body, params: {}, media: null, status: "received", providerId: null, error: null, sentBy, sendAt: null, sentAt: null, deliveredAt: null, readAt: null, orderId, dedupeKey: null, costMicros: 0 });
const conv = (id: string, p: Partial<Conv> = {}): Conv => ({ id, restaurantId: "r", createdAt: at(0), updatedAt: at(0), phone: "+20", name: id, customerId: null, status: "open", assignedTo: null, unread: 0, lastMessageAt: null, lastInboundAt: null, lastPreview: "", lastAutoReplyAt: null, tags: [], ...p });

describe("sentiment", () => {
  it("Arabic dialects, English, emojis and negation", () => {
    expect(sentimentOf("الأكل تحفة تسلم ايديكم 😍")).toBe("positive");
    expect(sentimentOf("الأكل وصل بارد ووحش جدا!!")).toBe("negative");
    expect(sentimentOf("مش حلو خالص")).toBe("negative");
    expect(sentimentOf("the food was amazing, thanks")).toBe("positive");
    expect(sentimentOf("عايز ٢ كشري")).toBe("neutral");
    expect(conversationSentiment(["وحش", "طيب", "شكرا جدا تسلموا"])).toBe("positive");
    expect(conversationSentiment([])).toBe("neutral");
  });
});

describe("questions", () => {
  it("classifies the common customer questions", () => {
    expect(classifyQuestion("الكشري بكام؟")).toBe("price");
    expect(classifyQuestion("انتو مفتوحين لحد امتى")).toBe("hours");
    expect(classifyQuestion("فين الطلب بقالي ساعة")).toBe("delivery_time");
    expect(classifyQuestion("عندكم عروض النهارده؟")).toBe("offers");
    expect(classifyQuestion("ازيك")).toBe("other");
    const top = topQuestions([msg("a", "in", 0, "بكام الكشري"), msg("b", "in", 0, "سعر الفتة كام"), msg("c", "in", 0, "فين العنوان")], 2);
    expect(top[0]).toMatchObject({ kind: "price", count: 2 });
  });
});

describe("response times and conversion", () => {
  const ms = [msg("a", "in", 0), msg("a", "out", 2), msg("a", "in", 10), msg("a", "out", 11), msg("b", "in", 0), msg("b", "out", 1, "auto", null), msg("b", "out", 20)];
  it("first response skips automation; averages every reply", () => {
    const r = responseTimes(ms, 300);
    expect(r.first.sort((x, y) => x - y)).toEqual([120, 1200]);
    expect(r.medianFirst).toBe(660);
    expect(r.withinTarget).toBe(0.5);
    expect(r.avgReply).toBe((120 + 60 + 1200) / 3);
    expect(responseTimes(ms, 300, false).first.sort((x, y) => x - y)).toEqual([60, 120]);
  });
  it("conversion by linked order, by customer within the window, never double counted", () => {
    const convs = [conv("a", { customerId: "c1" }), conv("b", { customerId: "c2" }), conv("c")];
    const msgs = [msg("a", "in", 0), msg("b", "in", 0), msg("c", "in", 0, "x", null, "o9")];
    const orders = [
      { id: "o1", customerId: "c1", openedAt: at(30), externalRef: null, status: "closed" as const },
      { id: "o2", customerId: "c2", openedAt: at(60 * 30), externalRef: null, status: "closed" as const },
      { id: "o9", customerId: null, openedAt: at(5), externalRef: null, status: "closed" as const },
    ];
    const r = conversion(convs, msgs, orders, 24, (id) => (id === "o1" ? 200 : 100));
    expect(r.convertedIds.sort()).toEqual(["a", "c"]);
    expect(r.rate).toBeCloseTo(2 / 3);
    expect(r.revenue).toBe(300);
  });
  it("breakdowns, voice summary, csv, periods", () => {
    expect(volumeByHour([msg("a", "in", 0)])[20]).toBe(1);
    const g = byGroup([conv("a", { branchId: "b1" }), conv("b")], [msg("a", "in", 0, "وحش"), msg("a", "out", 1)], (c) => c.branchId ?? "central", 300);
    expect(g.find((x) => x.key === "b1")).toMatchObject({ conversations: 1, medianFirst: 60, negative: 1 });
    const v = voiceSummary([{ id: "v", restaurantId: "r", createdAt: "", updatedAt: "", branchId: null, surface: "guest", mode: "push_to_talk", turns: 4, intents: { add_item: 2 }, ordersPlaced: 1, durationSec: 120, transcript: null, audioStored: false }]);
    expect(v).toMatchObject({ sessions: 1, turns: 4, orders: 1, minutes: 2, audioStored: 0 });
    expect(toCsv(["a", "b"], [["x,y", 1]])).toBe('﻿a,b\n"x,y",1');
    const n = new Date(2026, 11, 12, 15);
    expect(new Date(since("7d", n)).getDate()).toBe(6);
  });
});

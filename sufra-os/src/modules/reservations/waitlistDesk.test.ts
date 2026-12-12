import { describe, expect, it } from "vitest";
import type { Reservation } from "@/data/types";
import { deskStats, notifyLinks, queueRows, readyText, sortOnline, type OnlineWaitEntry } from "./waitlistDesk";

const NOW = Date.parse("2026-12-12T19:00:00Z");
const ago = (m: number) => new Date(NOW - m * 60000).toISOString();
const res = (x: Partial<Reservation>): Reservation =>
  ({ id: x.id ?? "r", restaurantId: "rid", createdAt: ago(0), updatedAt: ago(0), branchId: "b", customerId: null, name: "Ali", phone: "01012345678", party: 2, startsAt: ago(0), durationMin: 90, tableIds: [], status: "waiting", note: "", tags: [], source: "walk_in", quotedWaitMin: 20, arrivedAt: ago(0), seatedAt: null, ...x }) as Reservation;

describe("queueRows", () => {
  it("orders by arrival, flags over-quote and runs the hold timer after notifying", () => {
    const rows = queueRows(
      [res({ id: "b", arrivedAt: ago(10) }), res({ id: "a", arrivedAt: ago(25), notifiedAt: ago(12) }), res({ id: "c", status: "seated", arrivedAt: ago(40) })],
      NOW,
      10,
    );
    expect(rows.map((r) => r.r.id)).toEqual(["a", "b"]);
    expect(rows[0]).toMatchObject({ position: 1, waitedMin: 25, over: true, notifiedMin: 12, holdLeftMin: -2, canNoShow: true });
    expect(rows[1]).toMatchObject({ position: 2, waitedMin: 10, over: false, notifiedMin: null, holdLeftMin: null, canNoShow: false });
  });
});

describe("online list", () => {
  const e = (x: Partial<OnlineWaitEntry>): OnlineWaitEntry => ({ id: "x", wantedDate: "2026-12-13", wantedTime: null, party: 2, name: "M", phone: "01012345678", note: "", status: "waiting", notifiedAt: null, createdAt: "2026-12-10T10:00:00Z", ...x });
  it("expires past days and puts waiting first", () => {
    const out = sortOnline([e({ id: "booked", status: "booked" }), e({ id: "old", wantedDate: "2026-12-01" }), e({ id: "late", wantedTime: "21:00" }), e({ id: "early", wantedTime: "19:00" })], "2026-12-12");
    expect(out.map((x) => x.id)).toEqual(["early", "late", "booked", "old"]);
    expect(out[3].status).toBe("expired");
  });
});

describe("deskStats", () => {
  it("averages real waits, on-time share and online conversion", () => {
    const today = [
      res({ id: "1", status: "seated", arrivedAt: ago(60), seatedAt: ago(40), quotedWaitMin: 20 }), // 20′ vs 20 → on time
      res({ id: "2", status: "seated", arrivedAt: ago(60), seatedAt: ago(20), quotedWaitMin: 15 }), // 40′ vs 15 → late
      res({ id: "3", status: "no_show", arrivedAt: ago(30) }),
      res({ id: "4", status: "waiting", arrivedAt: ago(5) }),
      res({ id: "5", status: "confirmed", source: "online", quotedWaitMin: null }), // a normal booking: not counted
    ];
    const online: OnlineWaitEntry[] = [
      { id: "o1", wantedDate: "2026-12-12", wantedTime: null, party: 2, name: "A", phone: "", note: "", status: "booked", notifiedAt: null, createdAt: "" },
      { id: "o2", wantedDate: "2026-12-12", wantedTime: null, party: 2, name: "B", phone: "", note: "", status: "expired", notifiedAt: null, createdAt: "" },
      { id: "o3", wantedDate: "2026-12-13", wantedTime: null, party: 2, name: "C", phone: "", note: "", status: "waiting", notifiedAt: null, createdAt: "" },
    ];
    expect(deskStats(today, online)).toEqual({ waitingNow: 1, seated: 2, left: 1, avgWaitMin: 30, avgQuotedMin: 18, onTimePct: 50, onlineWaiting: 1, onlineBooked: 1, conversionPct: 50 });
  });
});

describe("notify links", () => {
  it("builds WhatsApp + SMS for Egyptian mobiles and nothing for junk", () => {
    const t = readyText({ name: "Ali", place: "Sufra", holdMin: 10, lang: "en" });
    expect(t).toContain("10 minutes");
    const l = notifyLinks("010 1234 5678", t);
    expect(l.whatsapp).toMatch(/^https:\/\/wa\.me\/201012345678\?text=/);
    expect(l.sms).toMatch(/^sms:\+201012345678\?body=/);
    expect(notifyLinks("abc", t)).toEqual({ whatsapp: null, sms: null });
  });
});

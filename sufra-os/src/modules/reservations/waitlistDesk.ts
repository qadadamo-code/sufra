/**
 * Waitlist desk (pure): the walk-in queue with quoted wait + hold timer after the "your table is ready" message,
 * the online "notify me" list (booking_waitlist, 0125_guest_experience.sql) and the numbers for the analytics strip.
 * UI: ./WaitlistDesk.tsx (/reservations/desk).
 */
import type { Reservation } from "@/data/types";
import { waNumber } from "./bookingExtras";

export interface QueueRow {
  r: Reservation;
  position: number;
  waitedMin: number;
  quotedMin: number;
  over: boolean;
  /** minutes since "table ready" was sent (null = not yet) */
  notifiedMin: number | null;
  /** minutes left of the hold after notifying (null = not notified) */
  holdLeftMin: number | null;
  /** staff may mark no-show once the hold ran out */
  canNoShow: boolean;
}

const mins = (from: string | null | undefined, now: number) => (from ? Math.max(0, Math.floor((now - Date.parse(from)) / 60000)) : null);

export function queueRows(waiting: Reservation[], now: number, holdMin: number): QueueRow[] {
  return [...waiting]
    .filter((r) => r.status === "waiting")
    .sort((a, b) => Date.parse(a.arrivedAt ?? a.createdAt) - Date.parse(b.arrivedAt ?? b.createdAt))
    .map((r, i) => {
      const waitedMin = mins(r.arrivedAt ?? r.createdAt, now) ?? 0;
      const quotedMin = r.quotedWaitMin ?? 30;
      const notifiedMin = mins(r.notifiedAt, now);
      const holdLeftMin = notifiedMin === null ? null : holdMin - notifiedMin;
      return { r, position: i + 1, waitedMin, quotedMin, over: quotedMin > 0 && waitedMin > quotedMin, notifiedMin, holdLeftMin, canNoShow: holdLeftMin !== null && holdLeftMin <= 0 };
    });
}

export type OnlineWaitStatus = "waiting" | "notified" | "booked" | "expired" | "cancelled";
export interface OnlineWaitEntry {
  id: string;
  wantedDate: string;
  wantedTime: string | null;
  party: number;
  name: string;
  phone: string;
  note: string;
  status: OnlineWaitStatus;
  notifiedAt: string | null;
  createdAt: string;
}

/** waiting first, then by wanted day / time / sign-up order; entries for days that passed count as expired */
export function sortOnline(list: OnlineWaitEntry[], today: string): OnlineWaitEntry[] {
  const rank: Record<OnlineWaitStatus, number> = { waiting: 0, notified: 1, booked: 2, expired: 3, cancelled: 4 };
  return list
    .map((e) => (e.wantedDate < today && (e.status === "waiting" || e.status === "notified") ? { ...e, status: "expired" as const } : e))
    .sort((a, b) => rank[a.status] - rank[b.status] || a.wantedDate.localeCompare(b.wantedDate) || (a.wantedTime ?? "").localeCompare(b.wantedTime ?? "") || a.createdAt.localeCompare(b.createdAt));
}

export interface DeskStats {
  waitingNow: number;
  seated: number;
  left: number;
  avgWaitMin: number | null;
  avgQuotedMin: number | null;
  /** seated within quote + 5 min */
  onTimePct: number | null;
  onlineWaiting: number;
  onlineBooked: number;
  /** online entries that became bookings, of those that are closed */
  conversionPct: number | null;
}

/** today's waitlist numbers: walk-ins (rows that had a quoted wait) + the online list */
export function deskStats(today: Reservation[], online: OnlineWaitEntry[]): DeskStats {
  const fromQueue = today.filter((r) => r.quotedWaitMin !== null && r.quotedWaitMin !== undefined && (r.source === "walk_in" || r.status === "waiting"));
  const seated = fromQueue.filter((r) => r.seatedAt && r.arrivedAt);
  const waits = seated.map((r) => Math.max(0, (Date.parse(r.seatedAt!) - Date.parse(r.arrivedAt!)) / 60000));
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
  const onTime = seated.filter((r, i) => waits[i] <= (r.quotedWaitMin ?? 0) + 5).length;
  const closed = online.filter((e) => e.status === "booked" || e.status === "expired" || e.status === "cancelled");
  const booked = online.filter((e) => e.status === "booked").length;
  return {
    waitingNow: fromQueue.filter((r) => r.status === "waiting").length,
    seated: seated.length,
    left: fromQueue.filter((r) => r.status === "no_show" || r.status === "cancelled").length,
    avgWaitMin: avg(waits),
    avgQuotedMin: avg(seated.map((r) => r.quotedWaitMin ?? 0)),
    onTimePct: seated.length ? Math.round((onTime / seated.length) * 100) : null,
    onlineWaiting: online.filter((e) => e.status === "waiting" || e.status === "notified").length,
    onlineBooked: booked,
    conversionPct: closed.length ? Math.round((booked / closed.length) * 100) : null,
  };
}

export function readyText(x: { name: string; place: string; holdMin: number; lang: "ar" | "en" }): string {
  return x.lang === "ar"
    ? `أهلاً ${x.name} 👋 ترابيزتك في ${x.place} جاهزة! تعالى في خلال ${x.holdMin} دقايق وإحنا مستنيينك.`
    : `Hi ${x.name} 👋 your table at ${x.place} is ready! Please come within ${x.holdMin} minutes — we're holding it for you.`;
}

export function slotFreeText(x: { name: string; place: string; date: string; time: string | null; lang: "ar" | "en" }): string {
  const when = `${x.date}${x.time ? ` ${x.time.slice(0, 5)}` : ""}`;
  return x.lang === "ar"
    ? `أهلاً ${x.name} 👋 فضيت ترابيزة في ${x.place} يوم ${when}. تحب نحجزهالك؟ رد علينا هنا.`
    : `Hi ${x.name} 👋 a table opened up at ${x.place} on ${when}. Shall we book it for you? Just reply here.`;
}

/** wa.me and sms: links (the guest's own apps send them — no API key) */
export function notifyLinks(phone: string, text: string): { whatsapp: string | null; sms: string | null } {
  const n = waNumber(phone);
  return {
    whatsapp: n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null,
    sms: n ? `sms:+${n}?body=${encodeURIComponent(text)}` : null,
  };
}

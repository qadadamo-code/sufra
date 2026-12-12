/**
 * Unified WhatsApp inbox logic (spec 4.1–4.7, 4.12): SLA timers, routing to staff, auto tags, branch scoping,
 * opt-in/opt-out keywords. Pure; the board (../ui/WaBoard.tsx) renders it.
 */
import { norm } from "@/lib/arabic";
import type { Conversation, Message } from "@/data/types";
import type { ConversationSettings, RoutingMode } from "@/data/voiceTypes";

/** Conversation with the optional columns added in 0112 */
export type Conv = Conversation & { branchId?: string | null; priority?: "normal" | "high" | null; firstResponseAt?: string | null; resolvedAt?: string | null; sentiment?: "positive" | "neutral" | "negative" | null };

export type SlaState = "ok" | "warn" | "breach" | "met" | "none";
export interface Sla {
  state: SlaState;
  /** when the first answer is due (ISO) */
  dueAt: string | null;
  /** seconds left (negative = overdue) */
  leftSec: number | null;
}

const hm = (s: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Is `d` inside business hours (window may cross midnight)? */
export function inHours(d: Date, hours: { from: string; to: string }): boolean {
  const a = hm(hours.from);
  const b = hm(hours.to);
  if (a === null || b === null || a === b) return true;
  const m = d.getHours() * 60 + d.getMinutes();
  return a < b ? m >= a && m < b : m >= a || m < b;
}

/** Add business minutes to a start time (walks minute by minute outside hours, capped to 7 days). */
export function addBusinessMinutes(start: Date, minutes: number, hours: { from: string; to: string } | null): Date {
  if (!hours) return new Date(start.getTime() + minutes * 60_000);
  const d = new Date(start);
  let left = minutes;
  let guard = 7 * 24 * 60;
  while (left > 0 && guard-- > 0) {
    if (inHours(d, hours)) left--;
    d.setTime(d.getTime() + 60_000);
  }
  return d;
}

/**
 * SLA for the first response: the clock starts at the oldest customer message that has no answer after it.
 * `met` when the latest inbound already got a reply; `none` for closed or never-written-to conversations.
 */
export function slaState(c: Conv, messages: Message[], now: Date, cfg: ConversationSettings["sla"]): Sla {
  if (c.status === "closed") return { state: "none", dueAt: null, leftSec: null };
  const mine = messages.filter((m) => m.conversationId === c.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  let waitingSince: string | null = null;
  for (const m of mine) {
    if (m.direction === "in") waitingSince ??= m.createdAt;
    else if (m.sentBy) waitingSince = null; // a human answer stops the clock (automation does not)
  }
  if (!waitingSince) return { state: mine.some((m) => m.direction === "in") ? "met" : "none", dueAt: null, leftSec: null };
  const due = addBusinessMinutes(new Date(waitingSince), cfg.firstResponseMin, cfg.businessHoursOnly ? cfg.hours : null);
  const leftSec = Math.round((due.getTime() - now.getTime()) / 1000);
  const total = Math.max(1, (due.getTime() - Date.parse(waitingSince)) / 1000);
  const usedPct = ((total - leftSec) / total) * 100;
  return { state: leftSec < 0 ? "breach" : usedPct >= cfg.warnPct ? "warn" : "ok", dueAt: due.toISOString(), leftSec };
}

export const fmtLeft = (sec: number | null, lang: "ar" | "en") => {
  if (sec === null) return "";
  const a = Math.abs(sec);
  const v = a >= 3600 ? `${Math.floor(a / 3600)}${lang === "ar" ? "س" : "h"} ${Math.floor((a % 3600) / 60)}${lang === "ar" ? "د" : "m"}` : a >= 60 ? `${Math.floor(a / 60)}${lang === "ar" ? "د" : "m"}` : `${a}${lang === "ar" ? "ث" : "s"}`;
  return sec < 0 ? (lang === "ar" ? `متأخر ${v}` : `${v} late`) : v;
};

export interface Agent {
  id: string;
  name: string;
  onShift: boolean;
  branchId: string | null;
}

/**
 * Who gets a new conversation. least_busy: fewest open; round_robin: next after the last assigned; manual: nobody.
 * Only on-shift agents of the conversation's branch (central conversations: any branch), below the per-agent cap.
 */
export function pickAssignee(conv: Conv, agents: Agent[], open: Conv[], mode: RoutingMode, maxOpen: number, lastAssigned: string | null = null): string | null {
  if (mode === "manual") return null;
  const load = new Map<string, number>();
  for (const c of open) if (c.status === "open" && c.assignedTo) load.set(c.assignedTo, (load.get(c.assignedTo) ?? 0) + 1);
  const pool = agents.filter((a) => a.onShift && (!conv.branchId || !a.branchId || a.branchId === conv.branchId) && (load.get(a.id) ?? 0) < maxOpen).sort((a, b) => a.id.localeCompare(b.id));
  if (!pool.length) return null;
  if (mode === "least_busy") return [...pool].sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0) || a.id.localeCompare(b.id))[0].id;
  const i = lastAssigned ? pool.findIndex((a) => a.id === lastAssigned) : -1;
  return pool[(i + 1) % pool.length].id;
}

const TAG_RULES: [string, string[]][] = [
  ["order", ["اطلب", "طلب", "عايز", "عاوز", "هات", "اوردر", "order", "deliver", "توصيل", "دليفري", "ابعتلي"]],
  ["booking", ["احجز", "حجز", "ترابيزه", "طاوله", "book", "reserve", "reservation", "table for"]],
  ["complaint", ["شكوى", "شكوي", "وحش", "بارد", "متأخر", "اتاخر", "اتأخر", "زعلان", "سيء", "مقرف", "ناقص", "غلط", "complaint", "cold", "late", "bad", "wrong", "missing", "refund"]],
  ["delivery", ["الطيار", "المندوب", "فين الاوردر", "فين الطلب", "وصل", "driver", "where is my", "tracking"]],
  ["price", ["بكام", "سعر", "كام", "price", "how much", "الاسعار"]],
  ["menu", ["منيو", "المنيو", "menu", "عندكم ايه", "اصناف"]],
  ["hours", ["مفتوحين", "بتفتحوا", "بتقفلوا", "مواعيد", "open", "close", "hours"]],
  ["location", ["عنوان", "فين المطعم", "لوكيشن", "location", "address", "where are you"]],
  ["supplier", ["مورد", "فاتوره توريد", "توريد", "supplier", "invoice", "delivery note", "اذن"]],
  ["payment", ["فيزا", "كاش", "انستاباي", "فودافون كاش", "دفع", "pay", "card", "instapay"]],
];

/** Tags a message suggests (spec 4.3). */
export function autoTagsFor(text: string): string[] {
  const t = ` ${norm(text)} `;
  return TAG_RULES.filter(([, ws]) => ws.some((w) => t.includes(` ${norm(w)}`) || (norm(w).length >= 5 && t.includes(norm(w))))).map(([tag]) => tag);
}

export const TAG_LABEL: Record<string, { ar: string; en: string; tone: "primary" | "ok" | "warn" | "danger" | "info" | "neutral" }> = {
  order: { ar: "طلب", en: "Order", tone: "primary" },
  booking: { ar: "حجز", en: "Booking", tone: "info" },
  complaint: { ar: "شكوى", en: "Complaint", tone: "danger" },
  delivery: { ar: "توصيل", en: "Delivery", tone: "warn" },
  price: { ar: "سعر", en: "Price", tone: "neutral" },
  menu: { ar: "منيو", en: "Menu", tone: "neutral" },
  hours: { ar: "مواعيد", en: "Hours", tone: "neutral" },
  location: { ar: "عنوان", en: "Location", tone: "neutral" },
  supplier: { ar: "مورّد", en: "Supplier", tone: "info" },
  payment: { ar: "دفع", en: "Payment", tone: "neutral" },
  vip: { ar: "VIP", en: "VIP", tone: "ok" },
};

/** merge tags (dedupe, cap 8, slug) */
export const mergeTags = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b].map((x) => x.trim().toLowerCase()).filter(Boolean))].slice(0, 8);

/** STOP / START keywords (spec 4.12) */
export function consentKeyword(text: string, optOut: readonly string[]): "opt_out" | "opt_in" | null {
  const t = norm(text);
  if (!t || t.split(" ").length > 3) return null;
  if (optOut.some((w) => t === norm(w))) return "opt_out";
  if (["start", "subscribe", "اشترك", "اشتراك", "رجعني", "unstop"].some((w) => t === norm(w))) return "opt_in";
  return null;
}

export interface BoardFilter {
  branchId: string | "all" | "central";
  tag: string | "all";
  assignee: string | "all" | "unassigned" | "me";
  sla: SlaState | "all";
  q: string;
}

/** Which conversations a role sees: owner/admin/manager all; others their branch + central (spec 4.1). */
export function visibleTo(c: Conv, role: string | null, myBranch: string | null): boolean {
  if (role === "owner" || role === "admin" || role === "manager" || role === "platform_admin") return true;
  return !c.branchId || !myBranch || c.branchId === myBranch;
}

export function filterBoard(convs: Conv[], f: BoardFilter, me: string | null, sla: (c: Conv) => Sla): Conv[] {
  const q = norm(f.q);
  return convs.filter((c) => {
    if (f.branchId === "central" ? !!c.branchId : f.branchId !== "all" && c.branchId !== f.branchId) return false;
    if (f.tag !== "all" && !c.tags.includes(f.tag)) return false;
    if (f.assignee === "unassigned" ? !!c.assignedTo : f.assignee === "me" ? c.assignedTo !== me : f.assignee !== "all" && c.assignedTo !== f.assignee) return false;
    if (f.sla !== "all" && sla(c).state !== f.sla) return false;
    if (q && !norm(`${c.name} ${c.phone} ${c.lastPreview}`).includes(q) && !c.phone.includes(f.q.replace(/\D/g, "") || "~")) return false;
    return true;
  });
}

/** board order: breach first, then warn (soonest due), then newest */
export function boardSort(a: { c: Conv; s: Sla }, b: { c: Conv; s: Sla }): number {
  const rank = (s: SlaState) => (s === "breach" ? 0 : s === "warn" ? 1 : s === "ok" ? 2 : 3);
  return rank(a.s.state) - rank(b.s.state) || (a.s.leftSec ?? 1e12) - (b.s.leftSec ?? 1e12) || (b.c.lastMessageAt ?? "").localeCompare(a.c.lastMessageAt ?? "");
}

/** Fill {name} {menu} {address} in a quick reply */
export const fillReply = (body: string, vars: Record<string, string>) => body.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

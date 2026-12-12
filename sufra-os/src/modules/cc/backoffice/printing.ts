/**
 * الطباعة — printer registry, routing (category / channel → station → printer) with failover, the print-queue monitor,
 * reprint with audit, receipt / kitchen / label templates rendered to fixed-width lines, Arabic shaping for printers
 * that have no Arabic engine, and the ETA QR on the receipt. The ESC/POS byte encoder stays in cc/print/encode.ts.
 */
import type { AuditEntry, Printer, PrintJob, PrintTemplate, RouteRule, SaleDoc, TemplateBlock } from "@/data/backOfficeTypes";

// ───────────────────────────── routing & failover ─────────────────────────────
export interface TicketLine { id: string; category: string; name: string; qty: number; price?: number; note?: string }

const specificity = (r: RouteRule) => (r.category ? 2 : 0) + (r.channel ? 1 : 0);

/** the rules that apply to a line, one per station (the most specific, then the highest priority) */
export function matchRules(line: Pick<TicketLine, "category">, channel: SaleDoc["channel"], branchId: string, rules: readonly RouteRule[]): RouteRule[] {
  const hits = rules.filter((r) => r.branchId === branchId && (!r.category || r.category === line.category) && (!r.channel || r.channel === channel));
  const best = new Map<string, RouteRule>();
  for (const r of hits) {
    const cur = best.get(r.station);
    if (!cur || specificity(r) > specificity(cur) || (specificity(r) === specificity(cur) && r.priority > cur.priority)) best.set(r.station, r);
  }
  return [...best.values()];
}

/** follow the failover chain to the first online printer; null when every printer of the chain is down */
export function withFailover(printerId: string, printers: readonly Printer[]): { printer: Printer | null; hops: string[] } {
  const hops: string[] = [];
  let p = printers.find((x) => x.id === printerId) ?? null;
  while (p && !p.online) {
    hops.push(p.id);
    const next = p.failoverId ? printers.find((x) => x.id === p!.failoverId) ?? null : null;
    if (!next || hops.includes(next.id)) return { printer: null, hops };
    p = next;
  }
  return { printer: p, hops };
}

export interface RoutedTicket { station: string; printerId: string | null; intendedPrinterId: string; rerouted: boolean; lines: TicketLine[] }

/** split an order into kitchen tickets, one per station, with failover applied; lines with no rule go to `fallbackStation` */
export function routeOrder(lines: readonly TicketLine[], channel: SaleDoc["channel"], branchId: string, rules: readonly RouteRule[], printers: readonly Printer[], fallbackPrinterId?: string): RoutedTicket[] {
  const out = new Map<string, RoutedTicket>();
  for (const l of lines) {
    let matched = matchRules(l, channel, branchId, rules);
    if (!matched.length && fallbackPrinterId) matched = [{ id: "fallback", branchId, station: "fallback", printerId: fallbackPrinterId, priority: 0 }];
    for (const r of matched) {
      const t = out.get(r.station) ?? (() => {
        const f = withFailover(r.printerId, printers);
        return { station: r.station, printerId: f.printer?.id ?? null, intendedPrinterId: r.printerId, rerouted: f.hops.length > 0 && !!f.printer, lines: [] as TicketLine[] };
      })();
      t.lines.push(l);
      out.set(r.station, t);
    }
  }
  return [...out.values()];
}

/** registry problems: failover loops, a printer failing over to another branch, routes to unknown printers */
export function registryIssues(printers: readonly Printer[], rules: readonly RouteRule[]): string[] {
  const issues: string[] = [];
  for (const p of printers) {
    if (p.failoverId === p.id) issues.push(`self-failover:${p.id}`);
    const f = printers.find((x) => x.id === p.failoverId);
    if (p.failoverId && !f) issues.push(`missing-failover:${p.id}`);
    if (f && f.branchId !== p.branchId) issues.push(`cross-branch-failover:${p.id}`);
    if (f && f.kind !== p.kind && !(p.kind === "kitchen" && f.kind === "receipt")) issues.push(`kind-failover:${p.id}`);
    // loop detection
    const seen = new Set<string>([p.id]);
    let q = f;
    while (q?.failoverId) {
      if (seen.has(q.failoverId)) { issues.push(`loop:${p.id}`); break; }
      seen.add(q.id);
      q = printers.find((x) => x.id === q!.failoverId);
    }
  }
  for (const r of rules) if (!printers.some((p) => p.id === r.printerId)) issues.push(`unknown-printer:${r.id}`);
  return [...new Set(issues)];
}

// ───────────────────────────── queue monitor ─────────────────────────────
/** back-off before retry: 5 s, 10 s, 20 s … capped at 5 minutes */
export const retryDelaySec = (attempts: number) => Math.min(300, 5 * 2 ** Math.max(0, attempts - 1));

export function queueHealth(jobs: readonly PrintJob[], now: string, o: { stuckSec: number; maxAttempts: number }) {
  const t = Date.parse(now);
  const age = (j: PrintJob) => (t - Date.parse(j.createdAt)) / 1000;
  const queued = jobs.filter((j) => j.state === "queued");
  const stuck = jobs.filter((j) => (j.state === "sending" || j.state === "queued") && age(j) > o.stuckSec);
  const failed = jobs.filter((j) => j.state === "failed");
  const retryNow = failed.filter((j) => j.attempts < o.maxAttempts && age(j) >= retryDelaySec(j.attempts));
  const deadLetter = failed.filter((j) => j.attempts >= o.maxAttempts);
  const byPrinter = new Map<string, number>();
  for (const j of [...queued, ...stuck]) byPrinter.set(j.printerId, (byPrinter.get(j.printerId) ?? 0) + 1);
  return { queued: queued.length, stuck, failed, retryNow, deadLetter, byPrinter: Object.fromEntries(byPrinter), healthy: stuck.length === 0 && deadLetter.length === 0 };
}

// ───────────────────────────── reprint ─────────────────────────────
export interface ReprintPolicy { roles: string[]; maxReprints: number; reasonRequired: boolean; watermark: string }
export const DEFAULT_REPRINT: ReprintPolicy = { roles: ["owner", "admin", "manager", "accountant"], maxReprints: 2, reasonRequired: true, watermark: "نسخة مكررة — COPY" };

export function reprint(job: PrintJob, x: { role: string; by: string; reason?: string; at: string; device?: string; allJobs: readonly PrintJob[] }, p: ReprintPolicy = DEFAULT_REPRINT): { job: PrintJob; audit: AuditEntry } | { error: "denied" | "reason" | "limit" | "not_printed" } {
  if (!p.roles.includes(x.role)) return { error: "denied" };
  if (p.reasonRequired && !x.reason?.trim()) return { error: "reason" };
  const original = job.reprintOf ?? job.id;
  if (x.allJobs.filter((j) => j.reprintOf === original).length >= p.maxReprints) return { error: "limit" };
  if (job.state !== "printed" && !job.reprintOf) return { error: "not_printed" };
  const nj: PrintJob = { id: `${original}-r${Date.parse(x.at)}`, printerId: job.printerId, kind: job.kind, ref: job.ref, createdAt: x.at, state: "queued", attempts: 0, reprintOf: original, reason: x.reason, by: x.by };
  return { job: nj, audit: { id: `audit-${nj.id}`, at: x.at, actor: x.by, role: x.role, action: "print.reprint", entity: "print_job", entityId: original, device: x.device, after: { reason: x.reason ?? "", printerId: job.printerId } } };
}

// ───────────────────────────── Arabic shaping ─────────────────────────────
// isolated, final, initial, medial (presentation forms B). Letters with 2 forms do not join the next letter.
const FORMS: Record<string, number[]> = {
  "ء": [0xfe80], "آ": [0xfe81, 0xfe82], "أ": [0xfe83, 0xfe84], "ؤ": [0xfe85, 0xfe86], "إ": [0xfe87, 0xfe88],
  "ئ": [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c], "ا": [0xfe8d, 0xfe8e], "ب": [0xfe8f, 0xfe90, 0xfe91, 0xfe92], "ة": [0xfe93, 0xfe94],
  "ت": [0xfe95, 0xfe96, 0xfe97, 0xfe98], "ث": [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c], "ج": [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0],
  "ح": [0xfea1, 0xfea2, 0xfea3, 0xfea4], "خ": [0xfea5, 0xfea6, 0xfea7, 0xfea8], "د": [0xfea9, 0xfeaa], "ذ": [0xfeab, 0xfeac],
  "ر": [0xfead, 0xfeae], "ز": [0xfeaf, 0xfeb0], "س": [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4], "ش": [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8],
  "ص": [0xfeb9, 0xfeba, 0xfebb, 0xfebc], "ض": [0xfebd, 0xfebe, 0xfebf, 0xfec0], "ط": [0xfec1, 0xfec2, 0xfec3, 0xfec4],
  "ظ": [0xfec5, 0xfec6, 0xfec7, 0xfec8], "ع": [0xfec9, 0xfeca, 0xfecb, 0xfecc], "غ": [0xfecd, 0xfece, 0xfecf, 0xfed0],
  "ف": [0xfed1, 0xfed2, 0xfed3, 0xfed4], "ق": [0xfed5, 0xfed6, 0xfed7, 0xfed8], "ك": [0xfed9, 0xfeda, 0xfedb, 0xfedc],
  "ل": [0xfedd, 0xfede, 0xfedf, 0xfee0], "م": [0xfee1, 0xfee2, 0xfee3, 0xfee4], "ن": [0xfee5, 0xfee6, 0xfee7, 0xfee8],
  "ه": [0xfee9, 0xfeea, 0xfeeb, 0xfeec], "و": [0xfeed, 0xfeee], "ى": [0xfeef, 0xfef0], "ي": [0xfef1, 0xfef2, 0xfef3, 0xfef4],
};
const LAM_ALEF: Record<string, [number, number]> = { "آ": [0xfef5, 0xfef6], "أ": [0xfef7, 0xfef8], "إ": [0xfef9, 0xfefa], "ا": [0xfefb, 0xfefc] };
const TATWEEL = "ـ";
const HARAKAT = /[ً-ٰٟ]/g;

const isArabic = (c: string | undefined) => !!c && (c in FORMS || c === TATWEEL);
const joinsNext = (c: string | undefined) => !!c && ((FORMS[c]?.length ?? 0) === 4 || c === TATWEEL);
const joinsPrev = (c: string | undefined) => !!c && c !== "ء" && isArabic(c);

/**
 * Contextual shaping into presentation forms (with the lam-alef ligature), for thermal printers whose firmware prints
 * isolated letters only. Diacritics are dropped (they print as boxes on most code pages).
 */
export function shapeArabic(input: string): string {
  const s = [...input.replace(HARAKAT, "")];
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!isArabic(c) || c === TATWEEL) { out += c; continue; }
    const prev = s[i - 1], next = s[i + 1];
    const jp = joinsNext(prev) && joinsPrev(c);
    if (c === "ل" && next && LAM_ALEF[next]) {
      out += String.fromCharCode(LAM_ALEF[next][jp ? 1 : 0]);
      i++;
      continue;
    }
    const jn = joinsNext(c) && joinsPrev(next);
    const f = FORMS[c];
    const idx = jp && jn ? 3 : jp ? 1 : jn ? 2 : 0;
    // two-form letters never join the next one, so idx stays 0/1 for them; hamza stays 0
    out += String.fromCharCode(f[idx]);
  }
  return out;
}

/**
 * Visual order for a printer without a bidi engine: the line is reversed, but runs of digits / Latin keep their own
 * left-to-right order ("كشري 2" prints as "2 يرشك" with 2 unchanged; "125.50" stays "125.50").
 */
export function visualOrder(line: string): string {
  const runs = line.match(/[A-Za-z0-9.,:%+\-/#@]+|[^A-Za-z0-9.,:%+\-/#@]+/g) ?? [];
  return runs.reverse().map((r) => (/^[A-Za-z0-9.,:%+\-/#@]+$/.test(r) ? r : [...r].reverse().join(""))).join("");
}

export const forPrinter = (text: string, p: Pick<Printer, "codepage">) => (p.codepage === "raster" ? text : visualOrder(shapeArabic(text)));

// ───────────────────────────── templates ─────────────────────────────
export const charsPerLine = (width: 58 | 80) => (width === 58 ? 32 : 48);

export type RenderedLine = { kind: "text"; text: string; bold?: boolean; size?: 1 | 2 } | { kind: "logo" } | { kind: "qr"; data: string } | { kind: "barcode"; data: string } | { kind: "cut" };

const pad = (s: string, w: number, align: "start" | "center" | "end") => {
  const t = [...s].length > w ? [...s].slice(0, w).join("") : s;
  const gap = w - [...t].length;
  if (align === "center") return " ".repeat(Math.floor(gap / 2)) + t + " ".repeat(Math.ceil(gap / 2));
  return align === "start" ? t + " ".repeat(gap) : " ".repeat(gap) + t;
};
/** two columns on one line: text at the start, amount at the end; a long name wraps onto the next lines */
export function columns(left: string, right: string, w: number): string[] {
  const room = w - [...right].length - 1;
  const chars = [...left];
  const first = chars.slice(0, room).join("");
  const rest: string[] = [];
  for (let i = room; i < chars.length; i += w) rest.push(chars.slice(i, i + w).join(""));
  return [pad(first, room, "start") + " " + right, ...rest];
}

export interface TemplateData {
  fields: Record<string, string>;
  items: { name: string; qty: number; amount?: string; note?: string }[];
  totals: { label: string; value: string; bold?: boolean }[];
  qr: Partial<Record<"eta" | "feedback" | "menu", string>>;
}

export function renderTemplate(t: PrintTemplate, d: TemplateData): RenderedLine[] {
  const w = charsPerLine(t.width);
  const out: RenderedLine[] = [];
  const push = (b: TemplateBlock) => {
    switch (b.t) {
      case "logo": out.push({ kind: "logo" }); break;
      case "line": out.push({ kind: "text", text: "-".repeat(w) }); break;
      case "text": out.push({ kind: "text", text: pad(b.text.replace(/\{(\w+)\}/g, (_, k) => d.fields[k] ?? ""), b.size === 2 ? Math.floor(w / 2) : w, b.align ?? "start"), bold: b.bold, size: b.size }); break;
      case "field": out.push(...columns(b.label, d.fields[b.field] ?? "", w).map((text) => ({ kind: "text" as const, text }))); break;
      case "items":
        for (const it of d.items) {
          out.push(...columns(`${it.qty}× ${it.name}`, it.amount ?? "", w).map((text) => ({ kind: "text" as const, text, bold: t.kind === "kitchen" })));
          if (it.note) out.push({ kind: "text", text: `  ↳ ${it.note}` });
        }
        break;
      case "totals": for (const x of d.totals) out.push(...columns(x.label, x.value, w).map((text) => ({ kind: "text" as const, text, bold: x.bold }))); break;
      case "qr": if (d.qr[b.field]) out.push({ kind: "qr", data: d.qr[b.field]! }); break;
      case "barcode": if (d.fields[b.field]) out.push({ kind: "barcode", data: d.fields[b.field] }); break;
      case "header":
        for (const [k, bold] of [["restaurant", true], ["branch", false], ["address", false], ["taxId", false]] as const) {
          const v = k === "taxId" && d.fields.taxId ? `رقم التسجيل الضريبي ${d.fields.taxId}` : d.fields[k];
          if (v) out.push({ kind: "text", text: pad(v, w, "center"), bold });
        }
        break;
      case "footer": for (const line of b.text.replace(/\{(\w+)\}/g, (_, k) => d.fields[k] ?? "").split("\n")) if (line.trim()) out.push({ kind: "text", text: pad(line.trim(), w, "center") }); break;
    }
  };
  t.blocks.forEach(push);
  out.push({ kind: "cut" });
  return out;
}

/** a template must carry what the law and the kitchen need */
export function templateIssues(t: PrintTemplate, o: { etaOn: boolean }): string[] {
  const has = (k: TemplateBlock["t"]) => t.blocks.some((b) => b.t === k);
  const issues: string[] = [];
  if (!has("items")) issues.push("no-items");
  if (t.kind === "receipt" && !has("totals")) issues.push("no-totals");
  if (t.kind === "receipt" && o.etaOn && !t.blocks.some((b) => b.t === "qr" && b.field === "eta")) issues.push("no-eta-qr");
  if (t.kind === "label" && !t.blocks.some((b) => b.t === "field" && /expir/.test(b.field))) issues.push("no-expiry");
  return issues;
}

/** the QR an Egyptian e-receipt carries (portal search link with the total and the issuer's RIN) */
export const etaReceiptQr = (x: { portal: string; uuid: string; issuedAt: string; total: string; rin: string }) => `${x.portal.replace(/\/$/, "")}/receipts/search/${x.uuid}/share/${x.issuedAt}#Total:${x.total},IssuerRIN:${x.rin}`;

/** طلبية المطبخ على الورق (Saqr 2026-11-25): what the kitchen printer prints, shaped by التشغيل > اعدادات التشغيل > شاشة المطبخ. */
import type { KitchenTicketDesign } from "@/data/types";
import { PAPER_MM } from "@/lib/receipt";

export interface KitchenTicketData {
  number: number | string;
  channel: string | null;
  table: string | null;
  /** رقم البيجر (الخدمة الذاتية) بيظهر مكان الترابيزة */
  pager?: string | null;
  customer: string | null;
  cashier: string | null;
  at: string;
  printer: string | null;
  note?: string | null;
  /** كود الطلب في تطبيق التوصيل */
  appCode?: string | null;
  lines: KitchenLine[];
  /** ورقة تنبيه (Saqr 2026-12-04): إلغاء صنف، إلغاء الطلب بالكامل، إضافة على طلب في المطبخ، تعديل صنف */
  alert?: KitchenAlert | null;
}
export interface KitchenLine { qty: number; name: string; modifiers: string[]; notes: string; toGo?: boolean }
export interface KitchenAlert {
  kind: "void" | "voidAll" | "add" | "edit";
  /** when the order first went to the kitchen */
  sentAt?: string | null;
  reason?: string | null;
  /** who approved the cancellation */
  approvedBy?: string | null;
  /** an edit: the lines taken off (the new ones are `lines`) */
  removed?: KitchenLine[];
}
const ALERT_BAND: Record<KitchenAlert["kind"], string> = { void: "✖ إلغاء ✖", voidAll: "✖ إلغاء الطلب بالكامل ✖", add: "+ إضافة +", edit: "✎ تعديل ✎" };
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });

export function KitchenTicketView({ data, design, paper }: { data: KitchenTicketData; design: KitchenTicketDesign; paper: "58" | "80" }) {
  const fs = design.fontSize;
  const { order, bottom } = ticketLayout(design);
  const value: Record<string, string | null> = {
    appCode: design.appCode !== false && data.appCode ? `كود الطلب: ${data.appCode}` : null,
    channel: design.channel && data.channel ? data.channel : null,
    table: design.table && (data.pager || data.table) ? (data.pager ? `بيجر ${data.pager}` : `ترابيزة ${data.table}`) : null,
    customer: design.customer && data.customer ? data.customer : null,
    cashier: design.cashier && data.cashier ? `الكاشير: ${data.cashier}` : null,
    time: design.time ? new Date(data.at).toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }) : null,
    printer: data.printer,
  };
  const row = (k: string) => (value[k] ? <div key={k} style={{ textAlign: "center", fontWeight: k === "time" || k === "printer" ? 400 : 700, fontSize: k === "printer" ? fs * 0.8 : k === "time" ? fs * 0.85 : fs }} dir={k === "time" ? "ltr" : undefined}>{value[k]}</div> : null);
  const top = order.filter((k) => !bottom.includes(k));
  const under = order.filter((k) => bottom.includes(k) && value[k]);
  return (
    <div dir="rtl" data-kitchen-ticket style={{ width: `${PAPER_MM[paper] - 6}mm`, padding: "3mm", paddingTop: `${3 + Math.max(0, Math.min(50, design.topMarginMm ?? 0))}mm`, background: "#fff", color: "#000", fontSize: fs, lineHeight: 1.35, fontFamily: "inherit" }}>
      {data.alert ? <div style={{ background: "#000", color: "#fff", textAlign: "center", fontWeight: 900, fontSize: fs * (data.alert.kind === "voidAll" ? 1.25 : 1.6), padding: "1.2mm 0", marginBottom: "1mm" }}>{ALERT_BAND[data.alert.kind]}</div> : design.header ? <div style={{ textAlign: "center", fontWeight: 800, fontSize: fs * 1.1 }}>{design.header}</div> : null}
      <div style={{ textAlign: "center", fontWeight: 900, fontSize: fs * 2.1, margin: "1mm 0" }} dir="ltr">#{data.number}</div>
      {top.map(row)}
      <div style={{ borderTop: "1.5px dashed #000", margin: "2mm 0" }} />
      {design.notes && data.note ? <div style={{ fontWeight: 800, border: "1.5px solid #000", padding: "1mm 2mm", marginBottom: "2mm" }}>{data.note}</div> : null}
      {data.alert?.kind === "voidAll" ? <div style={{ textAlign: "center", fontWeight: 900, fontSize: fs * 1.1, marginBottom: "1.5mm" }}>يُرجى إيقاف تحضير هذا الطلب</div> : null}
      {data.alert?.kind === "add" && data.alert.sentAt ? <div style={{ textAlign: "center", fontWeight: 800, marginBottom: "1.5mm" }}>إضافة على طلب أُرسل الساعة <span dir="ltr">{hhmm(data.alert.sentAt)}</span></div> : null}
      {data.alert?.kind === "edit" ? (
        <>
          <Label fs={fs}>المحذوف</Label>
          {(data.alert.removed ?? []).map((l, i) => <Line key={`r${i}`} l={l} fs={fs} design={design} struck />)}
          <Label fs={fs}>البديل</Label>
        </>
      ) : null}
      {data.lines.map((l, i) => <Line key={i} l={l} fs={fs} design={design} struck={data.alert?.kind === "void" || data.alert?.kind === "voidAll"} />)}
      {data.alert?.reason && (data.alert.kind === "void" || data.alert.kind === "voidAll") ? <div style={{ fontWeight: 800, border: "2px solid #000", padding: "1mm 2mm", margin: "2mm 0" }}>السبب: {data.alert.reason}</div> : null}
      <div style={{ borderTop: "1.5px dashed #000", marginTop: "2mm" }} />
      {data.alert?.approvedBy && (data.alert.kind === "void" || data.alert.kind === "voidAll") ? <div style={{ textAlign: "center", fontSize: fs * 0.85, marginTop: "1mm" }}>وافق على الإلغاء: {data.alert.approvedBy}</div> : null}
      {data.alert?.sentAt && data.alert.kind !== "add" ? <div style={{ textAlign: "center", fontSize: fs * 0.85 }}>أُرسل الطلب إلى المطبخ الساعة <span dir="ltr">{hhmm(data.alert.sentAt)}</span></div> : null}
      {under.length ? <div style={{ marginTop: "1.5mm" }}>{under.map(row)}</div> : null}
    </div>
  );
}

function Label({ fs, children }: { fs: number; children: React.ReactNode }) {
  return <div style={{ fontWeight: 900, fontSize: fs * 0.95, borderBottom: "1.5px solid #000", display: "inline-block", margin: "1mm 0" }}>{children}</div>;
}
function Line({ l, fs, design, struck }: { l: KitchenLine; fs: number; design: KitchenTicketDesign; struck?: boolean }) {
  return (
    <div style={{ marginBottom: "1.5mm" }}>
      <div style={{ display: "flex", gap: "2mm", fontWeight: 800, fontSize: fs * 1.15 }}>
        <span dir="ltr" style={{ minWidth: "8mm" }}>{l.qty}×</span>
        <span style={{ flex: 1, textDecoration: struck ? "line-through" : undefined }}>{l.name}{l.toGo ? " (T.W)" : ""}</span>
      </div>
      {design.notes && l.notes ? <div style={{ paddingInlineStart: "10mm", fontWeight: 700 }}>* {l.notes}</div> : null}
      {design.modifiers && l.modifiers.length ? <div style={{ paddingInlineStart: "10mm" }}>{l.modifiers.map((m, j) => <div key={j}>+ {m}</div>)}</div> : null}
    </div>
  );
}

/** the ticket's data rows in their default order (the design reorders them and moves some under the items) */
export const TICKET_KEYS: { key: string; label: string }[] = [
  { key: "appCode", label: "كود الطلب (تطبيق توصيل)" },
  { key: "channel", label: "قناة البيع" },
  { key: "table", label: "رقم الترابيزة" },
  { key: "customer", label: "اسم العميل" },
  { key: "cashier", label: "الموظف" },
  { key: "time", label: "الوقت" },
  { key: "printer", label: "اسم الطابعة" },
];
export function ticketLayout(d: Pick<KitchenTicketDesign, "layout">) {
  const saved = d.layout?.order ?? [];
  const order = [...saved.filter((k) => TICKET_KEYS.some((m) => m.key === k)), ...TICKET_KEYS.map((m) => m.key).filter((k) => !saved.includes(k))];
  return { order, bottom: d.layout?.bottom ?? [] };
}

export const SAMPLE_TICKET: KitchenTicketData = {
  number: 42,
  channel: "صالة",
  table: "5",
  customer: "أحمد",
  cashier: "كاشير 1",
  at: new Date().toISOString(),
  printer: "طابعة المطبخ",
  note: "الطلب مستعجل",
  appCode: "TLB-48213",
  lines: [
    { qty: 2, name: "كلاسيك بيف برجر", modifiers: ["دبل بيف", "جبنة شيدر"], notes: "استوا ميديم" },
    { qty: 1, name: "بطاطس", modifiers: [], notes: "", toGo: true },
  ],
};

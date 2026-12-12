/**
 * إذن تحويل مطبوع: a self-contained A4 page (RTL) for a transfer between branches — header, both branches, the lines
 * with requested / sent / received quantities and value, the approval chain with signature boxes, and the history.
 * `transferHtml` is pure (tested); `printTransfer` opens it in a new window and prints it.
 */
import type { TransferDoc, TransferStatus } from "@/data/branchTypes";
import type { Units } from "@/lib/money";
import { transferValue } from "./sourcing";

export interface PrintCtx {
  company: string;
  branchName: (id: string) => string;
  money: (u: Units) => string;
  /** approver roles in order, already labelled ("مدير الفرع" …) */
  approvers: string[];
  needsHq: boolean;
  statusLabel: (s: TransferStatus) => string;
  who: (memberId: string) => string;
  /** printed at (local text) */
  printedAt: string;
}

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const day = (iso: string) => iso.slice(0, 10);

export function transferHtml(doc: TransferDoc, c: PrintCtx): string {
  const rows = doc.lines
    .map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.name)}</td><td>${esc(l.unit)}</td><td class="n">${esc(l.qty)}</td><td class="n">${l.sentQty ?? ""}</td><td class="n">${l.receivedQty ?? ""}</td><td class="n">${esc(c.money(l.unitCost))}</td><td class="n">${esc(c.money(Math.round(l.qty * l.unitCost)))}</td></tr>`)
    .join("");
  const signers = [...c.approvers, ...(c.needsHq && !c.approvers.includes("الإدارة") ? ["الإدارة"] : []), "المسلِّم", "المستلِم"];
  const sign = signers.map((r) => `<div class="sig"><b>${esc(r)}</b><span>الاسم:</span><span>التوقيع:</span><span>التاريخ:</span></div>`).join("");
  const hist = doc.history.map((h) => `<li>${esc(day(h.at))} · ${esc(h.action === "edit" ? h.note || "تعديل" : c.statusLabel(h.action))}${h.by ? ` · ${esc(c.who(h.by))}` : ""}${h.note && h.action !== "edit" ? ` · ${esc(h.note)}` : ""}</li>`).join("");
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>إذن تحويل ${esc(doc.number)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: "Cairo", "Noto Naskh Arabic", Tahoma, sans-serif; color: #111; margin: 0; font-size: 12.5px; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 8px; margin-bottom: 10px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .meta { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px 18px; margin-bottom: 10px; }
  .meta div { border: 1px solid #bbb; border-radius: 6px; padding: 6px 8px; }
  .meta b { display: block; font-size: 11px; color: #555; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0; }
  th, td { border: 1px solid #999; padding: 5px 6px; text-align: start; }
  th { background: #eee; }
  .n { text-align: end; font-variant-numeric: tabular-nums; direction: ltr; unicode-bidi: plaintext; }
  tfoot td { font-weight: 700; }
  .sigs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 14px; }
  .sig { border: 1px solid #999; border-radius: 6px; padding: 8px; min-height: 92px; display: grid; gap: 6px; }
  ul { margin: 4px 0; padding-inline-start: 18px; color: #444; }
  footer { margin-top: 12px; font-size: 10.5px; color: #666; display: flex; justify-content: space-between; }
</style></head>
<body>
<header>
  <div><h1>إذن تحويل بين الفروع</h1><div>${esc(c.company)}</div></div>
  <div style="text-align:end"><div style="font-size:18px;font-weight:700" class="n">${esc(doc.number)}</div><div>${esc(c.statusLabel(doc.status))}</div></div>
</header>
<section class="meta">
  <div><b>من فرع</b>${esc(c.branchName(doc.fromBranchId))}</div>
  <div><b>إلى فرع</b>${esc(c.branchName(doc.toBranchId))}</div>
  <div><b>السبب</b>${esc(doc.reason || "—")}</div>
  <div><b>مطلوب قبل</b>${esc(doc.needBy || "—")}</div>
</section>
<table>
  <thead><tr><th>#</th><th>الصنف</th><th>الوحدة</th><th>المطلوب</th><th>المبعوت</th><th>المستلم</th><th>سعر الوحدة</th><th>القيمة</th></tr></thead>
  <tbody>${rows}</tbody>
  <tfoot><tr><td colspan="7">الإجمالي</td><td class="n">${esc(c.money(transferValue(doc.lines)))}</td></tr></tfoot>
</table>
<p><b>سلسلة الموافقة:</b> ${signers.slice(0, -2).map(esc).join(" ثم ") || "من غير موافقة"}</p>
<div class="sigs">${sign}</div>
${hist ? `<p style="margin-top:12px"><b>السجل</b></p><ul>${hist}</ul>` : ""}
<footer><span>اتطبع ${esc(c.printedAt)}</span><span>سُفرة</span></footer>
</body></html>`;
}

/** open the document in its own window and print it (returns false when the browser blocked the window) */
export function printTransfer(doc: TransferDoc, c: PrintCtx): boolean {
  const w = window.open("", "_blank", "width=900,height=1000");
  if (!w) return false;
  w.document.open();
  w.document.write(transferHtml(doc, c));
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
  return true;
}

/** الطلبات المغلقة: today's paid checks of the branch; tap one to see and print its receipt again. */
import { useState } from "react";
import { ReceiptText, Search } from "lucide-react";
import { useSession } from "@/auth/session";
import { useLive } from "@/data/hooks";
import type { Check, Payment } from "@/data/types";
import { listsOf } from "@/modules/cc/lib";
import { memberCan } from "@/modules/cc/perms";
import { formatMoney } from "@/lib/money";
import { workDayStart } from "@/lib/workDay";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { Dialog, EmptyState } from "@/ui";
import { METHOD_LABEL } from "@/lib/receipt/model";
import { useMethodOpts } from "./ClosedBillActions";
import { useChannelName } from "../channelName";

export function ClosedChecksDialog({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (c: Check) => void }) {
  const { L, lang } = useT();
  const { branchId, staff } = useSession();
  // الإجمالي بصلاحية مبيعات الوردية بس
  const showTotal = memberCan(staff, listsOf(useLive("mfgSettings").data[0] ?? null), "pos.shiftSales");
  // يوم الشغل: من آخر إقفال يوم
  const since = workDayStart();
  const checks = useLive("checks", { where: { status: "paid", ...(branchId ? { branchId } : {}) }, gte: { closedAt: since } }, { enabled: open }).data;
  const ids = checks.map((c) => c.id);
  const orders = useLive("orders", { where: { checkId: ids } }, { enabled: open && ids.length > 0 }).data;
  const pays = useLive("payments", { where: { checkId: ids } }, { enabled: open && ids.length > 0 }).data;
  const chName = useChannelName();
  const opts = useMethodOpts();
  // فلتر الفواتير المغلقة: رقم الفاتورة، نوع الطلب، طريقة الدفع
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [pay, setPay] = useState("");
  const payName = (p: Pick<Payment, "method" | "payMethodId">) =>
    opts.find((o) => o.payMethodId && o.payMethodId === p.payMethodId)?.label ?? opts.find((o) => o.method === p.method)?.label ?? METHOD_LABEL[p.method]?.[lang] ?? p.method;
  const info = new Map(checks.map((c) => {
    const o = orders.find((x) => x.checkId === c.id);
    const ps = pays.filter((p) => p.checkId === c.id && p.status === "captured");
    return [c.id, { o, type: chName(o) ?? "", pays: [...new Set(ps.map(payName))] }] as const;
  }));
  const types = [...new Set([...info.values()].map((x) => x.type).filter(Boolean))];
  const payNames = [...new Set([...info.values()].flatMap((x) => x.pays))];
  const n = q.trim().replace(/^#/, "");
  // بترتيب رقم الطلب، الأحدث فوق (Saqr 2026-12-12)
  const numOf = (c: (typeof checks)[number]) => Number(info.get(c.id)?.o?.number ?? -1);
  const all = [...checks].sort((a, b) => numOf(b) - numOf(a) || (b.closedAt ?? "").localeCompare(a.closedAt ?? ""));
  const rows = all.filter((c) => {
    const x = info.get(c.id)!;
    return (!n || String(x.o?.number ?? "").includes(n)) && (!type || x.type === type) && (!pay || x.pays.includes(pay));
  });
  const total = rows.reduce((a, c) => a + c.total, 0);
  const chip = (on: boolean) => cn("rounded-full border px-3 py-1 text-[13px] font-semibold", on ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface text-ink-2 hover:bg-surface-2");
  return (
    <Dialog open={open} onClose={onClose} size="lg" title={L("فواتير مغلقة النهارده", "Closed bills today")}>
      {all.length ? (
        <div className="mb-3 grid gap-2">
          <label className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2">
            <Search className="size-4 text-muted" />
            <input value={q} onChange={(e) => setQ(e.target.value)} inputMode="numeric" placeholder={L("رقم الفاتورة", "Bill number")} className="min-w-0 flex-1 bg-transparent text-[14px] outline-none" />
          </label>
          {types.length > 1 ? (
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={chip(!type)} onClick={() => setType("")}>{L("كل الأنواع", "All types")}</button>
              {types.map((t) => <button key={t} type="button" className={chip(type === t)} onClick={() => setType(type === t ? "" : t)}>{t}</button>)}
            </div>
          ) : null}
          {payNames.length > 1 ? (
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={chip(!pay)} onClick={() => setPay("")}>{L("كل طرق الدفع", "All methods")}</button>
              {payNames.map((t) => <button key={t} type="button" className={chip(pay === t)} onClick={() => setPay(pay === t ? "" : t)}>{t}</button>)}
            </div>
          ) : null}
          <p className="text-[12.5px] text-muted">{rows.length} {L("فاتورة", "bills")}{showTotal ? <> · <span className="num font-semibold text-ink">{formatMoney(total, { lang })}</span></> : null}</p>
        </div>
      ) : null}
      {rows.length ? (
        <div className="grid gap-2">
          {rows.map((c) => {
            const o = orders.find((x) => x.checkId === c.id);
            return (
              <button key={c.id} type="button" onClick={() => onPick(c)} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 text-start hover:bg-surface-2">
                <span className="num min-w-12 text-[15px] font-bold">#{o?.number ?? "—"}</span>
                <span className="min-w-0 flex-1 truncate text-[13.5px] text-muted">{chName(o) ?? ""}{info.get(c.id)?.pays.length ? ` · ${info.get(c.id)!.pays.join("، ")}` : ""}</span>
                <span className="num text-[13px] text-muted" dir="ltr">{c.closedAt ? new Date(c.closedAt).toLocaleTimeString(lang === "ar" ? "ar-EG" : "en-GB", { hour: "2-digit", minute: "2-digit" }) : ""}</span>
                <span className="num font-semibold">{formatMoney(c.total, { lang })}</span>
                <ReceiptText className="size-4 text-muted" />
              </button>
            );
          })}
        </div>
      ) : (
        <EmptyState icon={<ReceiptText />} title={all.length ? L("مفيش فواتير بالفلتر ده", "No bills match") : L("مفيش طلبات مغلقة النهارده", "Nothing closed today")} compact />
      )}
    </Dialog>
  );
}

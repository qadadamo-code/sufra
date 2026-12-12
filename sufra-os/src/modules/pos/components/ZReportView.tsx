/** X / Z report on thermal paper (same physical-unit approach as the receipt renderer). */
import type { ReactNode } from "react";
import type { Localized } from "@/data/types";
import { formatMoney, type Units } from "@/lib/money";
import { formatStamp, METHOD_LABEL } from "@/lib/receipt/model";

/** 09/12 8:51م (no year, 12-hour clock) */
const shortStamp = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso);
  const h = d.getHours();
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}${h < 12 ? "ص" : "م"}`;
};
/** 16 ساعة و4 دقايق */
const span = (a: string | null | undefined, b: string | null | undefined, lang: string) => {
  if (!a || !b) return "—";
  const m = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000));
  const h = Math.floor(m / 60), mm = m % 60;
  if (lang !== "ar") return `${h}h ${mm}m`;
  return [h ? `${h} ساعة` : "", mm || !h ? `${mm} دقيقة` : ""].filter(Boolean).join(" و");
};
import type { ZReportU } from "../sale";
import { isSafeReason } from "../safeMoves";

const CSS = `
.sfz{background:#fff;color:#000;font-family:"IBM Plex Sans Arabic",system-ui,sans-serif;font-size:10.5px;line-height:1.25;width:80mm;padding:1.5mm 1mm;box-sizing:border-box}
.sfz *{box-sizing:border-box}
.sfz .n{font-family:"Inter",ui-monospace,monospace;font-variant-numeric:tabular-nums;direction:ltr;unicode-bidi:isolate;white-space:nowrap}
.sfz h1{font-size:13px;margin:0;text-align:center}
.sfz h2{font-size:11px;margin:1.2mm 0 .3mm;border-bottom:1px solid #000;padding-bottom:.2mm}
.sfz .row{display:flex;align-items:baseline;gap:0}
.sfz .row>span:first-child{flex:0 0 auto;white-space:nowrap}
.sfz .ld{flex:1 1 auto;min-width:2mm;border-bottom:1px dotted #000;margin:0 .8mm;transform:translateY(-.7mm)}
.sfz .big{font-weight:700;font-size:11.5px}
.sfz .c{text-align:center}
.sfz .hr{border-top:1px dashed #000;margin:1mm 0}
`;

export function ZReportView({ z, kind, zNumber, restaurant, cashier, lang, categoryName, hideCash: hideProp, title, methodNames, children }: { z: ZReportU; kind: "X" | "Z"; zNumber: number | null; restaurant: Localized; cashier: string | null; lang: "ar" | "en"; categoryName: (id: string) => string; /** من غير صلاحية «رؤية المتوقع في الدرج» */ hideCash?: boolean; /** تقرير إقفال اليوم: its own heading, and the shifts / top items before the footer */ title?: string; /** كل طرق الدفع المفعّلة: اللي قيمتها 0 بتظهر 0 */ methodNames?: { name: string; cash: boolean }[]; children?: ReactNode }) {
  const L = (ar: string, en: string) => (lang === "ar" ? ar : en);
  const d = z.detail;
  // بعد العد وإقفال الوردية النتائج بتظهر في تقرير Z دايمًا؛ العد الأعمى بيخص وقت العد بس
  const hideCash = hideProp && !(kind === "Z" && z.cash.counted != null);
  const tenders = d
    ? [
        ...d.methods.filter((m) => !(hideCash && m.method === "cash")).map((m) => ({ label: m.label, v: (m.sales - m.refunds) as Units })),
        ...(methodNames ?? []).filter((n) => !(hideCash && n.cash) && !d.methods.some((m) => m.label === n.name)).map((n) => ({ label: n.name, v: 0 as Units })),
      ]
    : null;
  const M = (u: Units | null) => <span className="n">{u == null ? "—" : formatMoney(u, { lang, bare: true })}</span>;
  /** money row (Units) */
  const R = ({ l, v, big }: { l: string; v: Units | null; big?: boolean }) => (
    <div className={big ? "row big" : "row"}>
      <span>{l}</span>
      <span className="ld" />
      {M(v)}
    </div>
  );
  /** text / count row */
  const T = ({ l, v }: { l: string; v: string | number }) => (
    <div className="row">
      <span>{l}</span>
      <span className="ld" />
      <span className="n">{v}</span>
    </div>
  );
  return (
    <div className="sfz" dir={lang === "ar" ? "rtl" : "ltr"}>
      <style>{CSS}</style>
      <h1>{restaurant[lang]} · {title ? title : kind === "Z" ? L(`تقرير Z رقم ${zNumber ?? ""}`, `Z report #${zNumber ?? ""}`) : L("تقرير X", "X report")}</h1>
      <div className="hr" />
      {/* معلومات مجمّعة في سطور */}
      {z.device || cashier ? <T l={[z.device ? `${L("الجهاز", "Device")}: ${z.device}` : "", cashier ? `${L("الكاشير", "Cashier")}: ${cashier}` : ""].filter(Boolean).join(" · ")} v={title || z.firstNumber == null ? "" : `${L("فواتير", "Receipts")} ${z.firstNumber}→${z.lastNumber}`} /> : null}
      {/* وقت ومدة العهدة: short stamps on one line, then the duration */}
      <div className="row"><span>{L("من", "From")} <span className="n">{shortStamp(z.openedAt)}</span></span><span className="ld" /><span>{L("إلى", "To")} <span className="n">{shortStamp(z.closedAt)}</span></span></div>
      <T l={L("مدة العهدة", "Shift length")} v={span(z.openedAt, z.closedAt, lang)} />
      {d?.openByType.length ? (
        <>
          <h2>{L("الفواتير المفتوحة", "Open bills")}</h2>
          {d.openByType.map((g) => <R key={g.name} l={`${g.name} (${g.count})`} v={g.total} />)}
          {d.openByType.length > 1 ? <R l={L("الإجمالي", "Total")} v={d.openByType.reduce((a, g) => a + g.total, 0)} /> : null}
        </>
      ) : null}
      {z.carried?.count && !d?.openByType.length ? <T l={L(`فواتير مفتوحة اترحلت (${z.carried.count})`, `Open checks carried (${z.carried.count})`)} v={formatMoney(z.carried.total, { lang, bare: true })} /> : null}
      {z.missing?.length ? <T l={L("أرقام في وردية تانية", "Numbers in another shift")} v={z.missing.length > 6 ? `${z.missing.slice(0, 6).join("، ")}…` : z.missing.join("، ")} /> : null}
      <h2>{L(`المبيعات (${z.sales.count} فاتورة)`, `Sales (${z.sales.count})`)}</h2>
      <R l={L("صافي", "Net")} v={z.sales.net} />
      <R l={L("خصومات", "Discounts")} v={z.sales.discount} />
      <R l={L("خدمة", "Service")} v={z.sales.service} />
      <R l={L("ضريبة ق.م", "VAT")} v={z.sales.vat} />
      <R l={L("توصيل", "Delivery")} v={z.sales.delivery} />
      <R l={L("الإجمالي", "Total")} v={z.sales.total} big />
      <h2>{L(`المرتجعات (${z.returns.count})`, `Returns (${z.returns.count})`)}</h2>
      <R l={L("الإجمالي", "Total")} v={z.returns.total} />
      {d ? d.methods.filter((m) => m.refunds && !(hideCash && m.method === "cash")).map((m) => <R key={m.label} l={`  ${m.label}`} v={m.refunds} />) : null}
      <h2>{L("بطريقة الدفع (صافي)", "By tender (net)")}</h2>
      {tenders
        ? tenders.map((m) => <R key={m.label} l={m.label} v={m.v} />)
        : Object.entries(z.byMethod)
            .filter(([m]) => !(hideCash && m === "cash"))
            .map(([m, v]) => <R key={m} l={METHOD_LABEL[m as keyof typeof METHOD_LABEL]?.[lang] ?? m} v={v} />)}
      {d?.apps.length ? (
        <>
          <div className="row" style={{ fontWeight: 700, marginTop: "1mm" }}><span>{L("تطبيقات التوصيل", "Delivery apps")}</span><span /></div>
          {d.apps.map((a) => (
            <div key={a.name}>
              {/* سطر لكل طريقة دفع باسمها المدخل؛ older reports grouped by app: both parts */}
              {a.onAccount && a.cash ? (
                <>
                  <R l={`${a.name} ${L("على الحساب", "on account")}`} v={a.onAccount} />
                  {!hideCash ? <R l={`${a.name} ${L("كاش", "cash")}`} v={a.cash} /> : null}
                </>
              ) : a.cash ? (!hideCash ? <R l={a.name} v={a.cash} /> : null) : <R l={a.name} v={a.onAccount} />}
            </div>
          ))}
        </>
      ) : null}
      <R l={L("إكراميات", "Tips")} v={z.tips} />
      {d ? null : (
        <>
          <h2>{L("بالقسم (صافي)", "By station (net)")}</h2>
          {Object.entries(z.byCategory).map(([c, v]) => <R key={c} l={categoryName(c)} v={v} />)}
        </>
      )}
      {/* الصندوق: إيداع = كاش الفواتير بعد رسوم المناديب + الإيداع اليدوي، صرف = المرتجع الكاش + الصرف اليدوي */}
      <h2>{L("الصندوق", "Cash box")}</h2>
      {!hideCash ? <R l={L("رصيد أول الوردية", "Opening float")} v={z.cash.opening} /> : null}
      {!hideCash ? <R l={L("إجمالي إيداع", "Total in")} v={z.cash.sales - (z.driverFees ?? 0) + z.cash.moveIn} /> : <R l={L("إيداع يدوي", "Paid in")} v={z.cash.moveIn} />}
      {!hideCash ? <R l={L("إجمالي صرف", "Total out")} v={-(z.cash.refunds + z.cash.moveOut)} /> : <R l={L("صرف يدوي", "Paid out")} v={-z.cash.moveOut} />}
      {/* الترحيل للخزينة بالتفصيل تحت الصرف */}
      {(() => {
        const safe = ((z as { moves?: { kind: string; amount: Units; reason: string }[] }).moves ?? []).filter((m) => m.kind === "out" && isSafeReason(m.reason));
        if (!safe.length) return null;
        return (
          <>
            <R l={L("منها ترحيل للخزينة", "of which to the safe")} v={-safe.reduce((a, m) => a + m.amount, 0) as Units} />
            {safe.map((m, i) => <T key={i} l={`  ${m.reason.replace(/ · .*$/, "")}`} v={formatMoney(m.amount, { lang, bare: true })} />)}
          </>
        );
      })()}
      {d ? <R l={L("رسوم توصيل محصّلة", "Delivery fees collected")} v={d.deliveryCollected} /> : null}
      <R l={L("رسوم توصيل مصروفة (للمناديب)", "Delivery fees paid to drivers")} v={-(z.driverFees ?? 0) as Units} />
      <h2>{L("النتائج", "Results")}</h2>
      {!hideCash ? <R l={L("الكاش المتوقع", "Expected cash")} v={z.cash.expected} big /> : null}
      {z.cash.counted != null ? (
        <>
          <R l={L("رصيد الكاش الحالي (المعدود)", "Counted cash")} v={z.cash.counted} />
          {!hideCash ? <R l={(z.cash.difference ?? 0) >= 0 ? L("النتيجة: فائض", "Result: over") : L("النتيجة: عجز", "Result: short")} v={z.cash.difference} big /> : null}
        </>
      ) : null}
      <h2>{L("الضريبة", "Tax")}</h2>
      <R l={L("ضريبة ق.م مستحقة", "VAT due")} v={z.vatDue} big />
      <R l={L("فروق تقريب", "Rounding")} v={z.rounding} />
      {z.till?.cashRounding ? <R l={L("تقريب الكاش في الدرج", "Cash rounding in the drawer")} v={z.till.cashRounding} /> : null}
      {z.till && Object.keys(z.till.byCurrency).length ? (
        <>
          <h2>{L("العملات الأجنبية في الدرج", "Foreign currency in the drawer")}</h2>
          {Object.entries(z.till.byCurrency).map(([code, c]) => (
            <T key={code} l={`${code} · ${c.count}`} v={`${c.amount.toFixed(2)} ${code} = ${formatMoney(c.egp, { lang, bare: true })}`} />
          ))}
        </>
      ) : null}
      {children}
      {kind === "Z" && !title ? (
        <div style={{ marginTop: "6mm" }}>
          <div className="row"><span>{L("توقيع صاحب العهدة", "Shift holder signature")}{cashier ? `: ${cashier}` : ""}</span><span /></div>
          <div style={{ borderBottom: "1px solid #000", height: "10mm" }} />
        </div>
      ) : null}
      <div className="hr" />
      <div className="c" style={{ fontSize: 10 }}>
        Sufra OS · {formatStamp(new Date().toISOString())}
      </div>
    </div>
  );
}

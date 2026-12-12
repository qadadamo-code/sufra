/**
 * عدّ طرق الدفع في إقفال الوردية (Saqr 2026-12-12): الكاشير بيدخل إجمالي كل طريقة دفع غير الكاش (فودافون، انستاباي…)،
 * وعند الإقفال بيشوف بس صح ولا غلط جنب كل طريقة، من غير قيمة العجز. العجز على حساب الموظف والفائض على «فائض الورديات». Pure.
 */
import type { PaymentMethod, Receipt } from "@/data/types";
import type { Units } from "@/lib/money";

/** طرق ما بتتعدّش: الكاش (الدرج)، الآجل، كارت الهدية، الأونلاين */
const SKIP: PaymentMethod[] = ["cash", "employee", "customer", "gift_card", "online"];

export interface MethodExpect { key: string; label: string; method: PaymentMethod; payMethodId: string | null; expected: Units }
export interface MethodCount extends MethodExpect { counted: Units; difference: Units }

/** المتوقع لكل طريقة دفع في إيصالات الوردية (بيع − مرتجع)، من غير قنوات تطبيقات التوصيل */
export function methodExpects(receipts: Pick<Receipt, "kind" | "checkId" | "payments">[], isApp: (checkId: string) => boolean = () => false): MethodExpect[] {
  const out = new Map<string, MethodExpect>();
  for (const r of receipts) {
    if (isApp(r.checkId)) continue;
    const sign = r.kind === "SC" ? 1 : -1;
    for (const p of r.payments) {
      if (SKIP.includes(p.method) || !p.amount) continue;
      const key = p.payMethodId || p.method;
      const m = out.get(key) ?? { key, label: (p.label ?? "").trim() || p.method, method: p.method, payMethodId: p.payMethodId ?? null, expected: 0 as Units };
      m.expected = (m.expected + sign * Math.abs(p.amount)) as Units;
      out.set(key, m);
    }
  }
  return [...out.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** كل طرق الدفع المعرفة في الإعدادات بتظهر للعدّ حتى لو مفيش عليها فلوس، ومنها حسابات شركات التوصيل والتطبيقات (Saqr 2026-12-12 00:02) */
export function withDefined(list: MethodExpect[], defs: { id: string; name: string; method: PaymentMethod }[]): MethodExpect[] {
  const out = [...list];
  for (const d of defs) if (!SKIP.includes(d.method) && !out.some((m) => m.key === d.id)) out.push({ key: d.id, label: d.name, method: d.method, payMethodId: d.id, expected: 0 as Units });
  return out.map((m) => { const d = defs.find((x) => x.id === m.key); return d ? { ...m, label: d.name } : m; }).sort((a, b) => a.label.localeCompare(b.label));
}

export function methodCounts(expects: MethodExpect[], counted: Record<string, Units>): MethodCount[] {
  return expects.map((e) => { const c = (counted[e.key] ?? 0) as Units; return { ...e, counted: c, difference: (c - e.expected) as Units }; });
}

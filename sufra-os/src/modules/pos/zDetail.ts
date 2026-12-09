/**
 * تفاصيل تقرير Z (Saqr 2026-12-06): كل طريقة دفع بمبيعاتها ومرتجعها، تطبيقات التوصيل (على الحساب وكاش)،
 * رسوم التوصيل المحصّلة، والفواتير المفتوحة لكل نوع فاتورة.
 */
import type { Check, Order, Receipt } from "@/data/types";
import type { Units } from "@/lib/money";
import { METHOD_LABEL } from "@/lib/receipt/model";
import { channelFor } from "@/data/channels";

export interface ZDetail {
  /** طرق الدفع (من غير طلبات تطبيقات التوصيل): المبيعات والمرتجع لكل طريقة */
  methods: { label: string; method: string; sales: Units; refunds: Units }[];
  /** تطبيقات التوصيل لكل طريقة دفع (الاسم المدخل): صافي اللي على الحساب (التطبيق بيحصّل) واللي اتحصّل كاش */
  apps: { name: string; onAccount: Units; cash: Units }[];
  /** رسوم التوصيل اللي على الفواتير */
  deliveryCollected: Units;
  /** الفواتير المفتوحة وقت التقرير، لكل نوع فاتورة */
  openByType: { name: string; count: number; total: Units }[];
}

type Tender = Receipt["payments"][number];
const labelOf = (t: Tender) => t.label || METHOD_LABEL[t.method]?.ar || t.method;

export function zDetail(
  receipts: Pick<Receipt, "kind" | "checkId" | "payments" | "bill">[],
  orders: Pick<Order, "checkId" | "channelId" | "mode" | "source">[],
  channel: (o: Pick<Order, "channelId" | "mode" | "source">) => { name: string; app: boolean } | null,
  open: { check: Pick<Check, "total" | "paid">; order: Pick<Order, "channelId" | "mode" | "source"> | null }[] = [],
): ZDetail {
  const methods = new Map<string, { label: string; method: string; sales: number; refunds: number }>();
  const apps = new Map<string, { name: string; onAccount: number; cash: number }>();
  let deliveryCollected = 0;
  for (const r of receipts) {
    const sign = r.kind === "SC" ? 1 : -1;
    if (r.kind === "SC") deliveryCollected += r.bill.deliveryFee ?? 0;
    else deliveryCollected -= r.bill.deliveryFee ?? 0;
    const o = orders.find((x) => x.checkId === r.checkId);
    const ch = o ? channel(o) : null;
    for (const t of r.payments) {
      const amt = Math.abs(t.amount);
      if (!amt) continue;
      if (ch?.app) {
        // باسم طريقة الدفع المدخل (كاش طلبات، حساب طلبات…) (Saqr 2026-12-07)
        const name = labelOf(t);
        const a = apps.get(name) ?? { name, onAccount: 0, cash: 0 };
        if (t.method === "cash") a.cash += sign * amt;
        else a.onAccount += sign * amt;
        apps.set(name, a);
        continue;
      }
      const label = labelOf(t);
      const m = methods.get(label) ?? { label, method: t.method, sales: 0, refunds: 0 };
      if (sign > 0) m.sales += amt;
      else m.refunds += amt;
      methods.set(label, m);
    }
  }
  const byType = new Map<string, { name: string; count: number; total: number }>();
  for (const x of open) {
    const name = (x.order ? channel(x.order)?.name : null) || "—";
    const g = byType.get(name) ?? { name, count: 0, total: 0 };
    g.count++;
    g.total += Math.max(0, (x.check.total ?? 0) - (x.check.paid ?? 0));
    byType.set(name, g);
  }
  return {
    methods: [...methods.values()].map((m) => ({ ...m, sales: m.sales as Units, refunds: m.refunds as Units })),
    apps: [...apps.values()].map((a) => ({ ...a, onAccount: a.onAccount as Units, cash: a.cash as Units })),
    deliveryCollected: deliveryCollected as Units,
    openByType: [...byType.values()].map((g) => ({ ...g, total: g.total as Units })),
  };
}

/** the order's type name (أنواع الطلبات) and whether it is a delivery app */
export const zChannelOf = (settings: Parameters<typeof channelFor>[0]) => (o: Pick<Order, "channelId" | "mode" | "source">) => {
  const c = channelFor(settings, o);
  return c ? { name: c.name, app: c.kind === "aggregator" || o.source === "aggregator" } : null;
};

/**
 * اقتراحات الطلب — the smart layer for the branch: an auto reorder list from stock levels + the last week's use
 * (forecast to the next delivery), each line offered first as an internal transfer from another branch / the central
 * warehouse (when they hold more than their par), else the best market offer ranked for THIS branch; plus the market
 * price index per product with its 30-day trend.
 */
import { useMemo, useState } from "react";
import { ArrowLeftRight, Gauge, ShoppingCart, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, EmptyState, Input, useToast } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import { reorderList, packsFor, priceIndex } from "../lib/smart";
import { transferSuggestions, rankForBranch, type StockAt } from "../lib/branch";
import { searchMarket } from "../lib/search";
import { pref } from "../settings";
import { transferInternal } from "../ops";
import { CATEGORY, errText, useActor, useCart, useMarket, useMoney } from "../ui/shared";

export default function Smart() {
  const { L, loc } = useT();
  const m = useMarket();
  const money = useMoney();
  const db = useDb();
  const actor = useActor();
  const cart = useCart();
  const { toast } = useToast();
  const { branchId, can } = useSession();
  const items = useLive("stockItems").data;
  const levels = useLive("stockLevels").data;
  const locations = useLive("storageLocations").data;
  const since = useMemo(() => new Date(Date.now() - 7 * 86_400_000).toISOString(), []);
  const moves = useLive("stockMoves", { gte: { at: since } }).data;
  const orders = useLive("marketOrders").data;
  const [q, setQ] = useState("");
  const now = useMemo(() => new Date(), []);
  const usageDays = pref<number>(m.prefs, "catalog.reorderDays");

  const needs = useMemo(() => {
    const onHand = (id: string) => levels.filter((l) => l.itemId === id && l.branchId === branchId).reduce((a, l) => a + l.qty, 0);
    const used = (id: string) => -moves.filter((x) => x.itemId === id && x.branchId === branchId && x.qty < 0 && ["sale", "waste", "staff_meal", "production_out"].includes(x.kind)).reduce((a, x) => a + x.qty, 0);
    return reorderList(items, onHand, used, { branchId, usageDays: 7, leadDays: 1, coverDays: usageDays });
  }, [items, levels, moves, branchId, usageDays]);

  const stock: StockAt[] = useMemo(() => levels.map((l) => ({ branchId: l.branchId, locationId: l.locationId, itemId: l.itemId, qty: l.qty })), [levels]);
  const parOf = (b: string, itemId: string) => { const it = items.find((i) => i.id === itemId); return (it?.branchLevels?.[b] ?? it?.levels)?.par ?? 0; };
  const groups = useMemo(() => searchMarket(m.products, m.suppliers, { q: "" }, { point: m.point, area: m.area, now, rule: m.rule, lists: m.lists }), [m.products, m.suppliers, m.point, m.area, m.rule, m.lists, now]);
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const transferFirst = pref<boolean>(m.prefs, "branch.transferFirst");
  const index = useMemo(() => priceIndex(m.products, orders), [m.products, orders]);
  const myStore = m.rule?.receiveLocationId ?? locations.find((l) => l.branchId === branchId && l.active)?.id ?? "";

  const rows = needs.map((n) => {
    const transfers = transferFirst ? transferSuggestions({ itemId: n.itemId, qty: n.need, branchId: branchId ?? "" }, stock, m.rules, parOf) : [];
    const moved = transfers.reduce((a, t) => a + t.qty, 0);
    const g = byKey.get(n.key);
    const best = g?.best ?? null;
    const left = Math.max(0, n.need - moved);
    const packs = best && left > 0 ? packsFor(best.product, left) : 0;
    const ranked = g ? rankForBranch(m.suppliers, { point: m.point, area: m.area, rule: m.rule }, g.category, now, (sid) => g.offers.find((o) => o.supplier.id === sid)?.perKilo ?? null).filter((r) => g.offers.some((o) => o.supplier.id === r.supplier.id)) : [];
    return { n, transfers, best, packs, ranked };
  });
  const buyable = rows.filter((r) => r.best && r.packs > 0);

  return (
    <div className="grid gap-5">
      <Section icon={<Sparkles />} title={L("اقتراحات الطلب", "Suggested reorder")} subtitle={L(`من مستوى المخزون + استهلاك آخر 7 أيام، يغطي ${usageDays} يوم بعد التوصيل`, `From stock levels + the last 7 days' use, covering ${usageDays} days after delivery`)}
        action={buyable.length ? <Button size="sm" icon={<ShoppingCart />} onClick={() => { cart.addMany(buyable.map((r) => ({ productId: r.best!.product.id, packId: r.best!.packId, qty: r.packs }))); toast({ title: L(`اتضاف ${buyable.length} صنف للسلة`, `${buyable.length} lines added to the cart`), tone: "success" }); }}>{L("ضيف الكل للسلة", "Add all to cart")}</Button> : null}>
        {!rows.length ? <EmptyState icon={<Gauge />} title={L("المخزون كويس", "Stock is fine")} body={L("مفيش أصناف مرتبطة بالسوق تحت المستوى المطلوب.", "No market-linked items below their levels.")} compact /> : (
          <div className="grid gap-2">
            {rows.map(({ n, transfers, best, packs, ranked }) => (
              <Card key={n.itemId} className="grid gap-2 p-3 md:grid-cols-[1.2fr_1.4fr_auto] md:items-center">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-semibold">{n.name} <Badge size="sm" tone={n.reason === "out" ? "danger" : n.reason === "below_min" ? "warn" : "info"}>{n.reason === "out" ? L("خلص", "Out") : n.reason === "below_min" ? L("تحت الحد", "Below min") : L("توقع", "Forecast")}</Badge></p>
                  <p className="num text-[12.5px] text-muted">{L("موجود", "On hand")} {Math.round(n.onHand)} · {L("استهلاك/يوم", "use/day")} {n.dailyUse} · {L("محتاج", "need")} {n.need}</p>
                </div>
                <div className="grid gap-1 text-[12.5px]">
                  {transfers.map((t, i) => (
                    <p key={i} className="flex flex-wrap items-center gap-2"><ArrowLeftRight className="size-4 text-brass" />{L("تحويل داخلي", "Internal transfer")}: <b className="num">{t.qty}</b> {L("من", "from")} {loc(m.branchName(t.fromBranchId))}{t.central ? ` (${L("مركزي", "central")})` : ""} · <span className="num">{t.km}</span> {L("كم", "km")}
                      {can("inventory.manage") || can("purchasing.manage") ? <Button size="sm" variant="ghost" disabled={!myStore} onClick={async () => { try { await transferInternal(db, t, { branchId: branchId ?? "", locationId: myStore }, actor); toast({ title: L("اتحول", "Transferred"), tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("حوّل", "Transfer")}</Button> : null}
                    </p>
                  ))}
                  {best && packs ? <p>{L("أنسب مورد للفرع", "Best for this branch")}: <b>{loc((ranked[0]?.supplier ?? best.supplier).name)}</b> · {packs} × {loc(best.product.packs.find((p) => p.id === best.packId)!.label)} · <span className="num">{money(best.price * packs)}</span></p> : !transfers.length ? <p className="text-muted">{L("مش متاح في السوق لفرعك — اعمل طلب عروض أسعار", "Not offered to this branch — send an RFQ")}</p> : null}
                </div>
                {best && packs ? <Button size="sm" icon={<ShoppingCart />} onClick={() => cart.add(best.product.id, best.packId, packs)}>{L("للسلة", "To cart")}</Button> : <span />}
              </Card>
            ))}
          </div>
        )}
      </Section>

      <Section icon={<Gauge />} title={L("مؤشر أسعار السوق", "Market price index")} subtitle={L("الوسيط للكيلو/الوحدة بين كل الموردين، والتغير عن أسعار الشهر اللي فات", "Median per kg/unit across suppliers, and the change vs last month's prices")}>
        <Input wrapClassName="mb-3 max-w-sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("فلتر…", "Filter…")} aria-label={L("فلتر", "Filter")} />
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[520px] text-[13px]">
            <thead className="bg-surface-2 text-muted"><tr><th className="p-2 text-start">{L("المنتج", "Product")}</th><th className="p-2">{L("الوسيط", "Median")}</th><th className="p-2">{L("أقل – أعلى", "Low – high")}</th><th className="p-2">{L("عروض", "Offers")}</th><th className="p-2">{L("الاتجاه", "Trend")}</th></tr></thead>
            <tbody>
              {[...index.values()].map((r) => ({ r, g: byKey.get(r.key) ?? null, p: m.products.find((p) => p.key === r.key) })).filter(({ p }) => !q || (p && (p.name.ar.includes(q) || p.name.en.toLowerCase().includes(q.toLowerCase())))).sort((a, b) => (b.r.trendPct ?? 0) - (a.r.trendPct ?? 0)).slice(0, 80).map(({ r, p }) => (
                <tr key={r.key} className="border-t border-line">
                  <td className="p-2">{p ? loc(p.name) : r.key} <span className="text-muted">· {p ? loc(CATEGORY[p.category].label) : ""}</span></td>
                  <td className="num p-2 text-center font-semibold">{money(r.median, true)}</td>
                  <td className="num p-2 text-center">{money(r.low, true)} – {money(r.high, true)}</td>
                  <td className="num p-2 text-center">{r.offers}</td>
                  <td className="p-2 text-center">{r.trendPct == null ? "—" : <span className={`num inline-flex items-center gap-1 ${r.trendPct > 0 ? "text-danger" : "text-ok"}`}>{r.trendPct > 0 ? <TrendingUp className="size-4" /> : <TrendingDown className="size-4" />}{r.trendPct}%</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}

/**
 * تسوّق — Talabat-style catalogue for the branch: Arabic search with synonyms, category chips, filters, one card per
 * product with every supplier's offer, price-anomaly flags against the market index, the cart split per supplier and
 * checkout (window, payment with the credit check, delivery mode, standing order, approval above the spend limit).
 */
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, BadgeCheck, Clock, MapPin, Repeat, Search, ShoppingCart, Sparkles, Star, Store, Truck } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { MarketCategory, MarketOrder, PaymentTerms } from "@/data/marketTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, Dialog, EmptyState, Input, Segmented, Select, Switch, Textarea, useToast } from "@/ui";
import { cn } from "@/lib/cn";
import { searchMarket, type Offer, type ProductGroup } from "../lib/search";
import { splitCart, openCredit, creditCheck, PAYMENT_LABEL, type SupplierCart } from "../lib/cart";
import { packPrice, perKilo } from "../lib/pricing";
import { priceIndex, priceAnomaly, lastPaid } from "../lib/smart";
import { deliverySlots, cairoParts } from "../lib/eta";
import { pastBranchCutoff } from "../lib/branch";
import { pref } from "../settings";
import { approvalFor, placeOrders } from "../ops";
import { purchaseBudget } from "../lib/sourcing";
import { creditProblem } from "../lib/trust";
import { marketPartner } from "../hooks";
import { CATEGORIES, CATEGORY, CategoryIcon, Stepper, errText, useActor, useCart, useMarket, useMoney, type MarketData, TierBadge } from "../ui/shared";

type Sort = "best" | "price" | "eta" | "rating";

export default function Shop() {
  const { L, loc } = useT();
  const m = useMarket();
  const cart = useCart();
  const money = useMoney();
  const orders = useLive("marketOrders").data;
  const [q, setQ] = useState("");
  const [cats, setCats] = useState<MarketCategory[]>([]);
  const [today, setToday] = useState(false);
  const [certified, setCertified] = useState(false);
  const [minRating, setMinRating] = useState(0);
  const [sort, setSort] = useState<Sort>("best");
  const [open, setOpen] = useState<ProductGroup | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const now = useMemo(() => new Date(), []);
  const index = useMemo(() => priceIndex(m.products, orders), [m.products, orders]);
  const groups = useMemo(
    () => searchMarket(m.products, m.suppliers, { q, categories: cats, today, certified, minRating, sort }, { point: m.point, area: m.area, now, rule: m.rule, lists: m.lists }),
    [m.products, m.suppliers, m.point, m.area, m.rule, m.lists, q, cats, today, certified, minRating, sort, now],
  );
  const anomalyPct = pref<number>(m.prefs, "catalog.anomalyPct");
  const reachable = new Set(groups.flatMap((g) => g.offers.map((o) => o.supplier.id))).size;
  const late = pastBranchCutoff(m.rule, now);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="min-w-0" wrapClassName="min-w-[220px] flex-1" icon={<Search />} value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("دوّر: طماطم، فراخ، زيت، علب…", "Search: tomatoes, chicken, oil, boxes…")} aria-label={L("بحث في السوق", "Search the market")} />
        <Button variant="primary" icon={<ShoppingCart />} onClick={() => setCartOpen(true)}>
          {L("السلة", "Cart")} <span className="num">({cart.count})</span>
        </Button>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar" role="group" aria-label={L("الأقسام", "Categories")}>
        <Chip active={!cats.length} onClick={() => setCats([])}>{L("الكل", "All")}</Chip>
        {CATEGORIES.map((c) => (
          <Chip key={c} active={cats.includes(c)} onClick={() => setCats((x) => (x.includes(c) ? x.filter((y) => y !== c) : [...x, c]))}>
            <CategoryIcon c={c} className="size-4" /> {loc(CATEGORY[c].label)}
          </Chip>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
        <Segmented size="sm" label={L("الترتيب", "Sort")} value={sort} onChange={setSort} options={[
          { value: "best", label: L("الأنسب", "Best") }, { value: "price", label: L("الأرخص", "Cheapest") }, { value: "eta", label: L("الأسرع", "Fastest") }, { value: "rating", label: L("الأعلى تقييم", "Top rated") },
        ]} />
        <label className="inline-flex items-center gap-2"><input type="checkbox" checked={today} onChange={(e) => setToday(e.target.checked)} className="size-4 accent-[var(--color-primary)]" /> {L("بيوصل النهارده", "Delivers today")}</label>
        <label className="inline-flex items-center gap-2"><input type="checkbox" checked={certified} onChange={(e) => setCertified(e.target.checked)} className="size-4 accent-[var(--color-primary)]" /> {L("معتمد / شهادات", "Certified")}</label>
        <label className="inline-flex items-center gap-2">{L("تقييم من", "Rating from")}
          <select className="h-8 rounded-lg border border-line bg-surface px-2" value={minRating} onChange={(e) => setMinRating(Number(e.target.value))} aria-label={L("أقل تقييم", "Min rating")}>
            {[0, 3.5, 4, 4.5].map((r) => <option key={r} value={r}>{r ? `${r}★` : L("أي", "Any")}</option>)}
          </select>
        </label>
        <span className="ms-auto inline-flex items-center gap-1.5 text-muted"><MapPin className="size-4" />{m.areaName ? loc(m.areaName) : "—"} · {L(`${reachable} مورد بيوصلوا لك`, `${reachable} suppliers deliver here`)}</span>
      </div>

      {late ? <p className="flex items-center gap-2 rounded-xl bg-warn-soft px-3 py-2 text-[13px]"><Clock className="size-4" />{L(`عدّى ميعاد طلبات الفرع (${m.rule?.cutoff}) — الطلبات هتروح لأقرب يوم توصيل جاي.`, `Past the branch cut-off (${m.rule?.cutoff}) — orders go to the next delivery day.`)}</p> : null}

      {!groups.length ? (
        <Card><EmptyState icon={<Search />} title={L("مفيش نتايج", "No results")} body={L("جرّب كلمة تانية أو شيل الفلاتر. لو الصنف مش موجود اعمل طلب عروض أسعار.", "Try another word or clear filters. Not listed? Send an RFQ.")} /></Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {groups.map((g) => {
            const best = g.best;
            const a = priceAnomaly(g.key, best.perKilo, index, anomalyPct, lastPaid(orders, g.key));
            const inCart = cart.qtyOf(best.product.id, best.packId);
            const pack = best.product.packs.find((p) => p.id === best.packId)!;
            return (
              <Card key={g.key} className="flex flex-col gap-3 p-4">
                <div className="flex items-start gap-3">
                  <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-primary-soft text-primary-ink"><CategoryIcon c={g.category} className="size-6" /></span>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-[15px] font-bold">{loc(g.name)}</h3>
                    <p className="text-[12.5px] text-muted">{loc(CATEGORY[g.category].label)} · {L(`${g.offers.length} عرض`, `${g.offers.length} offers`)}</p>
                  </div>
                  {best.preferred ? <Badge tone="brass" size="sm" icon={<Star />}>{L("مفضّل", "Preferred")}</Badge> : null}
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="num text-[20px] font-extrabold">{money(best.price)}</span>
                  <span className="text-[12.5px] text-muted">/ {loc(pack.label)}</span>
                </div>
                <p className="text-[12.5px] text-muted">
                  {L("للكيلو/الوحدة:", "Per kg/unit:")} <span className="num">{money(g.low, true)}</span>{g.high > g.low ? <> – <span className="num">{money(g.high, true)}</span></> : null}
                </p>
                <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                  <Badge size="sm" icon={<Store />}>{loc(best.supplier.name)}</Badge>
                  <Badge size="sm" tone={best.today ? "ok" : "neutral"} icon={<Truck />}>{best.today ? L("النهارده", "Today") : best.etaHours != null ? L(`خلال ${Math.round(best.etaHours)} س`, `in ${Math.round(best.etaHours)} h`) : "—"}</Badge>
                  <Badge size="sm" icon={<Star />}>{best.rating.toFixed(1)}</Badge>
                  {a ? <Badge size="sm" tone={a.kind === "below_index" ? "info" : "warn"} icon={<AlertTriangle />}>{a.kind === "above_last_paid" ? L(`+${a.pct}% عن آخر شراء`, `+${a.pct}% vs last paid`) : a.kind === "above_index" ? L(`+${a.pct}% عن السوق`, `+${a.pct}% vs market`) : L(`${a.pct}% أرخص بشكل غريب`, `${a.pct}% unusually low`)}</Badge> : null}
                </div>
                <div className="mt-auto flex items-center gap-2">
                  {inCart ? <Stepper value={inCart} onChange={(n) => cart.set(best.product.id, best.packId, n)} label={L("الكمية", "Quantity")} /> : <Button size="sm" icon={<ShoppingCart />} onClick={() => cart.add(best.product.id, best.packId, best.product.minQty || 1)}>{L("أضف", "Add")}</Button>}
                  <Button size="sm" variant="ghost" onClick={() => setOpen(g)}>{L(`قارن ${g.offers.length}`, `Compare ${g.offers.length}`)}</Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <OffersDialog group={open} onClose={() => setOpen(null)} m={m} index={index} orders={orders} anomalyPct={anomalyPct} />
      <CartDialog open={cartOpen} onClose={() => setCartOpen(false)} m={m} orders={orders} />
      {cart.count && !cartOpen ? (
        <div className="fixed inset-x-4 bottom-20 z-30 md:hidden">
          <Button block size="lg" icon={<ShoppingCart />} onClick={() => setCartOpen(true)}>{L("السلة", "Cart")} · <span className="num">{cart.count}</span></Button>
        </div>
      ) : null}
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={cn("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold transition-colors", active ? "border-primary bg-primary text-primary-foreground" : "border-line bg-surface text-ink-2 hover:bg-surface-2")}>
      {children}
    </button>
  );
}

function OffersDialog({ group, onClose, m, index, orders, anomalyPct }: { group: ProductGroup | null; onClose: () => void; m: MarketData; index: ReturnType<typeof priceIndex>; orders: MarketOrder[]; anomalyPct: number }) {
  const { L, loc } = useT();
  const money = useMoney();
  const cart = useCart();
  const [packOf, setPackOf] = useState<Record<string, string>>({});
  const row = group ? index.get(group.key) : null;
  const paid = group ? lastPaid(orders, group.key) : null;
  return (
    <Dialog open={!!group} onClose={onClose} size="xl" title={group ? loc(group.name) : ""} description={row ? L(`مؤشر السوق: ${money(row.median, true)} للكيلو/الوحدة · ${row.offers} عرض${paid ? ` · آخر شراء ${money(paid, true)}` : ""}`, `Market index: ${money(row.median, true)} per kg/unit · ${row.offers} offers${paid ? ` · last paid ${money(paid, true)}` : ""}`) : undefined}>
      <div className="grid gap-2">
        {group?.offers.map((o: Offer) => {
          const packId = packOf[o.product.id] ?? o.packId;
          const pack = o.product.packs.find((p) => p.id === packId) ?? o.product.packs[0];
          const list = m.lists.find((l) => l.supplierId === o.supplier.id && l.active) ?? null;
          const price = packPrice(o.product, pack, o.product.minQty || 1, list, new Date().toISOString().slice(0, 10), o.supplier.zonePricing?.[m.area] ?? 0);
          const kilo = perKilo(price, pack.base);
          const a = priceAnomaly(o.product.key, kilo, index, anomalyPct, paid);
          const q = cart.qtyOf(o.product.id, pack.id);
          return (
            <div key={o.product.id} className="grid gap-2 rounded-2xl border border-line p-3 md:grid-cols-[1.4fr_1fr_auto] md:items-center">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-1.5 font-semibold">
                  {loc(o.supplier.name)} {o.supplier.status === "verified" ? <BadgeCheck className="size-4 text-ok" aria-label={L("موثّق", "Verified")} /> : null} <TierBadge supplierId={o.supplier.id} />
                  {o.preferred ? <Badge tone="brass" size="sm">{L("مفضّل للفرع", "Branch preferred")}</Badge> : null}
                  {list ? <Badge tone="ok" size="sm">{L("سعر تعاقد", "Contract price")}</Badge> : null}
                  {o.product.promo ? <Badge tone="danger" size="sm">{loc(o.product.promo.label)}</Badge> : null}
                </p>
                <p className="text-[12.5px] text-muted">
                  {[o.product.brand, o.product.grade, o.product.origin].filter(Boolean).join(" · ")} · <span className="num">{o.km}</span> {L("كم", "km")} · ★ {o.rating.toFixed(1)} · {o.today ? L("يوصل النهارده", "today") : o.etaHours != null ? L(`خلال ${Math.round(o.etaHours)} ساعة`, `in ${Math.round(o.etaHours)} h`) : "—"}
                </p>
                <p className="text-[12px] text-muted">{L("حد أدنى للطلب", "Min order")} {money(o.supplier.minOrder, true)} · {L("مخزون", "Stock")} <span className="num">{o.product.stock}</span></p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select className="h-9 rounded-xl border border-line bg-surface px-2 text-[13px]" value={pack.id} onChange={(e) => setPackOf((x) => ({ ...x, [o.product.id]: e.target.value }))} aria-label={L("العبوة", "Pack")}>
                  {o.product.packs.map((p) => <option key={p.id} value={p.id}>{loc(p.label)}</option>)}
                </select>
                <span className="num font-bold">{money(price)}</span>
                <span className="text-[12px] text-muted">({money(kilo, true)}/{o.product.baseUnit === "pc" ? L("1000 قطعة", "1000 pc") : L("كجم/لتر", "kg/L")})</span>
                {a ? <Badge size="sm" tone={a.kind === "below_index" ? "info" : "warn"} icon={<AlertTriangle />}>{a.kind === "below_index" ? L(`${a.pct}%`, `${a.pct}%`) : `+${a.pct}%`}</Badge> : null}
                {pack.tiers.length ? <span className="text-[12px] text-ok">{pack.tiers.map((t) => L(`من ${t.minQty}: ${money(t.price, true)}`, `${t.minQty}+: ${money(t.price, true)}`)).join(" · ")}</span> : null}
              </div>
              <div className="flex items-center gap-2 md:justify-end">
                {q ? <Stepper value={q} onChange={(n) => cart.set(o.product.id, pack.id, n)} label={L("الكمية", "Quantity")} /> : <Button size="sm" icon={<ShoppingCart />} onClick={() => cart.add(o.product.id, pack.id, o.product.minQty || 1)}>{L("أضف", "Add")}</Button>}
              </div>
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}

const PROBLEM = (p: string, L: (a: string, e: string) => string) =>
  p === "min_order" ? L("أقل من الحد الأدنى للطلب", "Below minimum order") : p === "min_lines" ? L("عدد الأصناف أقل من المطلوب", "Too few lines") : p.startsWith("min_qty") ? L("كمية أقل من الحد الأدنى لصنف", "A line is below its minimum quantity") : p.startsWith("stock") ? L("كمية أكبر من المخزون", "More than in stock") : p;

function CartDialog({ open, onClose, m, orders }: { open: boolean; onClose: () => void; m: MarketData; orders: MarketOrder[] }) {
  const { L, loc } = useT();
  const money = useMoney();
  const cart = useCart();
  const [checkout, setCheckout] = useState(false);
  const carts = useMemo(() => splitCart(cart.lines, m.products, m.suppliers, m.lists, new Date().toISOString().slice(0, 10), m.area), [cart.lines, m.products, m.suppliers, m.lists, m.area]);
  const total = carts.reduce((a, c) => a + c.totals.total, 0);
  const blocked = carts.some((c) => c.problems.some((p) => p === "min_order" || p === "min_lines"));
  return (
    <>
      <Dialog open={open && !checkout} onClose={onClose} variant="sheet-end" size="lg" title={L("السلة", "Cart")} description={L(`${carts.length} مورد · كل مورد طلب لوحده`, `${carts.length} suppliers · one order each`)}
        footer={carts.length ? (
          <div className="flex w-full items-center gap-3">
            <div className="text-[13px]"><p className="text-muted">{L("الإجمالي شامل الضريبة", "Total incl. VAT")}</p><p className="num text-[18px] font-extrabold">{money(total)}</p></div>
            <Button className="ms-auto" disabled={blocked} onClick={() => setCheckout(true)}>{L("كمّل الطلب", "Checkout")}</Button>
          </div>
        ) : undefined}>
        {!carts.length ? <EmptyState icon={<ShoppingCart />} title={L("السلة فاضية", "The cart is empty")} body={L("أضف أصناف من السوق أو من «اقتراحات الطلب».", "Add items from the market or from “Reorder”.")} compact /> : (
          <div className="grid gap-3">
            {carts.map((c) => (
              <Card key={c.supplier.id} className="grid gap-2 p-3">
                <div className="flex items-center gap-2">
                  <span className="size-3 rounded-full" style={{ background: c.supplier.color }} aria-hidden />
                  <p className="font-bold">{loc(c.supplier.name)}</p>
                  <span className="ms-auto num text-[13px] font-semibold">{money(c.totals.total)}</span>
                </div>
                {c.lines.map((l) => {
                  const pack = l.product.packs.find((p) => p.id === l.line.packId) ?? l.product.packs[0];
                  return (
                    <div key={`${l.product.id}:${pack.id}`} className="flex items-center gap-2 text-[13px]">
                      <div className="min-w-0 flex-1"><p className="truncate font-semibold">{loc(l.product.name)}</p><p className="text-muted">{loc(pack.label)} · <span className="num">{money(l.price)}</span></p></div>
                      <Stepper value={l.line.qty} onChange={(n) => cart.set(l.product.id, pack.id, n)} label={L("الكمية", "Quantity")} />
                    </div>
                  );
                })}
                {c.problems.length ? (
                  <p className="rounded-lg bg-warn-soft px-2 py-1.5 text-[12.5px]">
                    {[...new Set(c.problems.map((p) => PROBLEM(p, L)))].join(" · ")}
                    {c.shortBy ? <> — {L("ناقص", "short by")} <span className="num font-semibold">{money(c.shortBy, true)}</span></> : null}
                  </p>
                ) : null}
              </Card>
            ))}
            <Button variant="ghost" size="sm" onClick={() => cart.clear()}>{L("فضّي السلة", "Empty the cart")}</Button>
          </div>
        )}
      </Dialog>
      <CheckoutDialog open={open && checkout} onClose={() => setCheckout(false)} onDone={() => { setCheckout(false); onClose(); }} carts={carts} m={m} orders={orders} />
    </>
  );
}

function CheckoutDialog({ open, onClose, onDone, carts, m, orders }: { open: boolean; onClose: () => void; onDone: () => void; carts: SupplierCart[]; m: MarketData; orders: MarketOrder[] }) {
  const { L, loc } = useT();
  const money = useMoney();
  const db = useDb();
  const actor = useActor();
  const cart = useCart();
  const nav = useNavigate();
  const { toast } = useToast();
  const { can } = useSession();
  const stockItems = useLive("stockItems").data;
  const [kind, setKind] = useState<MarketOrder["window"]["kind"]>("tomorrow");
  const [payment, setPayment] = useState<PaymentTerms>(pref<string>(m.prefs, "fin.defaultPayment") as PaymentTerms);
  const [mode, setMode] = useState<MarketOrder["deliveryMode"]>("supplier");
  const [note, setNote] = useState("");
  const [standing, setStanding] = useState(false);
  const [busy, setBusy] = useState(false);
  const now = new Date();
  const total = carts.reduce((a, c) => a + c.totals.total, 0);
  // the window: the first slot of that kind that EVERY supplier can make (else each supplier's earliest)
  const slots = carts.map((c) => deliverySlots(c.supplier, m.point, now, 4));
  const pick = slots.map((xs) => xs.find((x) => x.kind === kind) ?? xs[0] ?? null);
  const chosen = pick.find(Boolean) ?? null;
  const credit = carts.map((c) => {
    const list = m.lists.find((l) => l.supplierId === c.supplier.id && l.active) ?? null;
    return creditCheck(c.supplier, list, openCredit(orders, c.supplier.id), c.totals.total);
  });
  // Partners & Trust: pay-later also stays within the restaurant's Partners credit limit
  const partnersCredit = pref<boolean>(m.settings?.values, "trust.partnersCredit") ? marketPartner().restaurantCredit(db.restaurantId) : null;
  const partnersCreditProblem = creditProblem(partnersCredit, total);
  const creditOk = credit.every((x) => x.ok) && !partnersCreditProblem;
  // approval chain and budget come from the Branches team; a cook (no purchasing permission) always goes for approval
  const forceApproval = !can("purchasing.manage") && pref<boolean>(m.prefs, "branch.approvalWithoutPerm", m.ctx.branchId);
  const approvals = carts.map((c) => approvalFor(m.ctx, c.totals.total, forceApproval)).filter(Boolean).length;
  const budget = pref<boolean>(m.prefs, "branch.useBudgets", m.ctx.branchId) ? purchaseBudget(m.sourcing, m.ctx.branchId, total) : null;
  const day = cairoParts(now);

  const submit = async () => {
    if (payment === "credit" && !creditOk) return toast({ title: L("الآجل مش متاح أو فوق الحد مع مورد", "Credit not offered or over the limit with a supplier"), tone: "error" });
    setBusy(true);
    try {
      const byKey = new Map(stockItems.filter((s) => s.marketKey).map((s) => [s.marketKey!, s.id]));
      const placed = await placeOrders(db, {
        carts, branch: m.ctx, forceApproval, window: { kind, from: chosen?.from ?? now.toISOString(), to: chosen?.to ?? now.toISOString() }, payment, deliveryMode: mode, note,
        standing: standing ? { days: [new Date(`${chosen?.day ?? day.day}T12:00:00Z`).getUTCDay()], slot: chosen?.label ?? "", active: true } : null,
        stockOf: (p) => byKey.get(p.key) ?? null,
      }, actor);
      cart.clear();
      toast({ title: L(`اتبعت ${placed.length} طلب شراء`, `${placed.length} purchase orders sent`), tone: "success" });
      onDone();
      nav("/market/orders");
    } catch (e) { toast({ title: errText(e), tone: "error" }); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} size="lg" title={L("تأكيد الطلب", "Checkout")} description={L(`${carts.length} أمر شراء · ${m.ctx.branchName}`, `${carts.length} purchase orders · ${m.ctx.branchName}`)}
      footer={<div className="flex w-full items-center gap-3"><span className="num text-[18px] font-extrabold">{money(total)}</span><Button className="ms-auto" loading={busy} onClick={submit}>{approvals ? L("ابعت للموافقة", "Send for approval") : L("ابعت الطلبات", "Place orders")}</Button></div>}>
      <div className="grid gap-4">
        <Segmented block label={L("ميعاد التوصيل", "Delivery window")} value={kind} onChange={setKind} options={[
          { value: "asap", label: L("أسرع وقت", "ASAP") }, { value: "today", label: L("النهارده", "Today") }, { value: "tomorrow", label: L("بكرة", "Tomorrow") }, { value: "scheduled", label: L("ميعاد لاحق", "Scheduled") },
        ]} />
        <div className="grid gap-1.5 text-[13px]">
          {carts.map((c, i) => (
            <p key={c.supplier.id} className="flex items-center gap-2"><Truck className="size-4 text-muted" />{loc(c.supplier.name)}: <span className="num font-semibold">{pick[i] ? `${pick[i]!.day} ${pick[i]!.label}` : L("مفيش ميعاد متاح", "no slot")}</span>{pick[i] && pick[i]!.kind !== kind ? <Badge size="sm" tone="warn">{L("أقرب ميعاد متاح", "earliest available")}</Badge> : null}</p>
          ))}
        </div>
        <Segmented block label={L("الدفع", "Payment")} value={payment} onChange={setPayment} options={(["cod", "credit", "online"] as PaymentTerms[]).map((p) => ({ value: p, label: L(PAYMENT_LABEL[p].ar, PAYMENT_LABEL[p].en) }))} />
        {payment === "credit" ? (
          <div className="grid gap-1 text-[12.5px]">
            {carts.map((c, i) => <p key={c.supplier.id} className={credit[i].ok ? "text-ok" : "text-danger"}>{loc(c.supplier.name)}: {c.supplier.credit.offered ? L(`متاح ${money(credit[i].available, true)} من ${money(credit[i].limit, true)} · ${c.supplier.credit.days} يوم`, `available ${money(credit[i].available, true)} of ${money(credit[i].limit, true)} · ${c.supplier.credit.days} days`) : L("مش بيبيع آجل", "no credit")}</p>)}
          </div>
        ) : null}
        {payment === "credit" && partnersCredit?.managed ? <p className={`rounded-xl px-3 py-2 text-[12.5px] ${partnersCreditProblem ? "bg-danger-soft" : "bg-surface-2"}`}>{L("حد الآجل المتاح من الشركاء: ", "Partners credit available: ")}<b className="num">{money(partnersCredit.available)}</b>{partnersCreditProblem ? ` — ${partnersCreditProblem}` : ""}</p> : partnersCreditProblem && payment === "credit" ? <p className="rounded-xl bg-danger-soft px-3 py-2 text-[12.5px]">{partnersCreditProblem}</p> : null}
        {payment === "online" ? <p className="rounded-xl bg-info-soft px-3 py-2 text-[12.5px]">{L("الفلوس بتتحجز عند سُفرة لحد ما تستلم (ضمان). الدفع الحقيقي محتاج إعداد من المالك: ", "Money is held by Sufra until you receive (escrow). Live payments need owner setup: ")}<code className="font-mono">PAYMOB_SECRET_KEY</code></p> : null}
        <Select label={L("التوصيل", "Delivery")} value={mode} onChange={(e) => setMode(e.target.value as MarketOrder["deliveryMode"])} options={[
          { value: "supplier", label: L("عربيات المورد", "Supplier's fleet") }, { value: "sufra", label: L("لوجستيات سُفرة", "Sufra logistics") }, { value: "pickup", label: L("هنستلم من المخزن", "We pick up") },
        ]} />
        <Textarea label={L("ملاحظة للمورد", "Note to supplier")} value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
        <Switch checked={standing} onChange={setStanding} label={<span className="inline-flex items-center gap-1.5"><Repeat className="size-4" />{L("كرر الطلب ده كل أسبوع", "Repeat this order weekly")}</span>} description={L("طلب ثابت: نفس السلة نفس اليوم", "Standing order: same cart, same day")} />
        {approvals ? <p className="flex items-center gap-2 rounded-xl bg-warn-soft px-3 py-2 text-[13px]"><Sparkles className="size-4" />{L(`${approvals} طلب محتاج موافقة حسب سلسلة موافقات الفرع — هيستنى قبل ما يوصل للمورد.`, `${approvals} orders need approval under the branch's approval chain — they wait before reaching the supplier.`)}</p> : null}
        {budget && budget.state !== "none" && budget.state !== "ok" ? <p className={cn("flex items-center gap-2 rounded-xl px-3 py-2 text-[13px]", budget.blocked ? "bg-danger-soft text-danger" : "bg-warn-soft")}><AlertTriangle className="size-4" />{budget.blocked ? L(`الطلب ده بيعدّي ميزانية الفرع الشهر ده (${Math.round(budget.usedBp / 100)}%) — مش هيتبعت.`, `This goes past the branch's budget this month (${Math.round(budget.usedBp / 100)}%) — it won't be placed.`) : L(`ميزانية الفرع الشهر ده هتوصل ${Math.round(budget.usedBp / 100)}%`, `The branch budget reaches ${Math.round(budget.usedBp / 100)}% this month`)}</p> : null}
      </div>
    </Dialog>
  );
}

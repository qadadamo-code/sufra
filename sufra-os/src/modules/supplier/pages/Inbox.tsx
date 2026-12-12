/**
 * صندوق طلبات الأسعار — the RFQs that match this supplier (categories × zone × visibility), and the bid composer: a price
 * per line in the restaurant's unit, partial quantities, brand / grade, the supplier's own minimums (lines / value), delivery
 * hours, validity; the smart win-probability against the market index; its rank in open auctions; counter-offers.
 */
import { useEffect, useMemo, useState } from "react";
import { FileQuestion, Gavel, Lock, MessageSquareReply, Send, Undo2 } from "lucide-react";
import { useLive, useRepo } from "@/data/hooks";
import type { BidLine, MarketBid, MarketRfq, MarketSupplier } from "@/data/marketTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, Dialog, EmptyState, Input, Segmented, useToast } from "@/ui";
import { MoneyInput } from "@/modules/marketing/ui";
import { linesFor, rankOf, rfqMatches, winProbability, bidValue } from "@/modules/market/lib/rfq";
import { priceIndex } from "@/modules/market/lib/smart";
import { roadKm } from "@/modules/market/lib/geo";
import { pref } from "@/modules/market/settings";
import { submitBid, withdrawBid, type SupplierActor } from "@/modules/market/ops";
import { dayStr, dt, errText, useMoney } from "@/modules/market/ui/shared";
import { supplierRpc } from "../session";

export default function Inbox({ supplier, actor }: { supplier: MarketSupplier; actor: SupplierActor }) {
  const { L, lang } = useT();
  const money = useMoney();
  const rfqs = useLive("marketRfqs", { orderBy: [{ field: "deadline", dir: "asc" }] }, { unscoped: true }).data;
  const mine = useLive("marketBids", { where: { supplierId: supplier.id } }, { unscoped: true }).data;
  const repo = useRepo();
  // cloud: other suppliers' bids are never readable (RLS) — counts and rank come from market_bid_rank();
  // local demo: computed here from the bids (counts and open-auction rank only, never prices)
  const rpc = supplierRpc(repo);
  const allBids = useLive("marketBids", undefined, { unscoped: true, enabled: !rpc }).data;
  const [remote, setRemote] = useState<Record<string, { rank?: number; bidders?: number }>>({});
  const [view, setView] = useState<"open" | "bid" | "done">("open");
  const [sel, setSel] = useState<MarketRfq | null>(null);
  const now = Date.now();
  const matching = rfqs.filter((r) => rfqMatches(r, supplier) || mine.some((b) => b.rfqId === r.id));
  const matchKey = matching.map((r) => `${r.id}:${r.round}`).join(",") + "|" + mine.map((b) => `${b.id}:${b.updatedAt}`).join(",");
  useEffect(() => {
    if (!rpc) return;
    let live = true;
    void Promise.all(matching.map((r) => Promise.resolve(rpc.rpc("market_bid_rank", { p_rfq: r.id })).then((x) => [r.id, (x.data ?? {}) as { rank?: number; bidders?: number }] as const)))
      .then((es) => { if (live) setRemote(Object.fromEntries(es)); })
      .catch(() => {});
    return () => { live = false; };
  }, [rpc, matchKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const statOf = (r: MarketRfq, b: MarketBid | null): { count: number; rank: { rank: number; of: number } | null } => {
    if (rpc) {
      const x = remote[r.id] ?? {};
      return { count: x.bidders ?? 0, rank: r.mode === "open" && b && x.rank ? { rank: x.rank, of: x.bidders ?? 0 } : null };
    }
    return {
      count: allBids.filter((x) => x.rfqId === r.id && x.status !== "withdrawn").length,
      rank: r.mode === "open" && b ? rankOf(supplier.id, allBids.filter((x) => x.rfqId === r.id && x.round === r.round), r) : null,
    };
  };
  const bidOf = (r: MarketRfq) => mine.filter((b) => b.rfqId === r.id).sort((a, b) => b.round - a.round)[0] ?? null;
  const rows = matching.filter((r) => {
    const b = bidOf(r);
    const live = r.status === "open" && Date.parse(r.deadline) > now;
    return view === "open" ? live && (!b || b.round < r.round) : view === "bid" ? live && !!b && b.round === r.round : !live;
  });
  return (
    <div className="grid gap-4">
      <Segmented label={L("عرض", "View")} value={view} onChange={setView} options={[{ value: "open", label: L("جديد", "New") }, { value: "bid", label: L("قدّمت عليه", "Bid sent") }, { value: "done", label: L("اتقفل", "Closed") }]} />
      {!rows.length ? <Card><EmptyState icon={<FileQuestion />} title={L("مفيش طلبات هنا", "Nothing here")} body={L("الطلبات بتظهر لو بتبيع القسم وبتوصل لمنطقة المطعم.", "RFQs appear when you sell the category and deliver to the restaurant.")} compact /></Card> : (
        <div className="grid gap-2">
          {rows.map((r) => {
            const b = bidOf(r);
            const mineLines = linesFor(r, supplier);
            const { count, rank } = statOf(r, b);
            return (
              <button key={r.id} type="button" onClick={() => setSel(r)} className="grid gap-1.5 rounded-2xl border border-line bg-surface p-4 text-start hover:bg-surface-2 md:grid-cols-[1fr_auto] md:items-center">
                <span className="grid gap-1">
                  <span className="flex flex-wrap items-center gap-2 font-bold">{r.restaurantName} · {r.title}{r.mode === "sealed" ? <Badge size="sm" icon={<Lock />}>{L("مظروف مغلق", "Sealed")}</Badge> : <Badge size="sm" tone="info">{L("مزاد مفتوح", "Open auction")}</Badge>}{b?.counter ? <Badge size="sm" tone="warn" icon={<MessageSquareReply />}>{L("عرض مضاد", "Counter-offer")}</Badge> : null}{b && b.status !== "submitted" ? <Badge size="sm" tone={b.status === "won" ? "ok" : b.status === "partial" ? "brass" : "neutral"}>{b.status}</Badge> : null}</span>
                  <span className="text-[12.5px] text-muted">{mineLines.length}/{r.lines.length} {L("صنف بتبيعه", "lines you sell")} · <span className="num">{roadKm(supplier.depot, r.point)}</span> {L("كم", "km")} · {L("مطلوب", "needed")} {dayStr(r.neededFrom, lang)} · {L("آخر ميعاد", "deadline")} {dt(r.deadline, lang)} · {count} {L("عرض", "bids")}{r.round > 1 ? ` · ${L("جولة", "round")} ${r.round}` : ""}</span>
                </span>
                <span className="flex items-center gap-2">{rank ? <Badge tone={rank.rank === 1 ? "ok" : "warn"}>{L(`ترتيبك ${rank.rank} من ${rank.of}`, `You're #${rank.rank} of ${rank.of}`)}</Badge> : null}{b ? <span className="num font-bold">{money(bidValue(b))}</span> : null}</span>
              </button>
            );
          })}
        </div>
      )}
      {sel ? <BidDialog rfq={sel} supplier={supplier} actor={actor} bid={bidOf(sel)} onClose={() => setSel(null)} /> : null}
    </div>
  );
}

function BidDialog({ rfq, supplier, actor, bid, onClose }: { rfq: MarketRfq; supplier: MarketSupplier; actor: SupplierActor; bid: MarketBid | null; onClose: () => void }) {
  const { L, lang } = useT();
  const money = useMoney();
  const repo = useRepo();
  const { toast } = useToast();
  const products = useLive("marketProducts", undefined, { unscoped: true }).data;
  const myBids = useLive("marketBids", { where: { supplierId: supplier.id } }, { unscoped: true }).data;
  const settings = useLive("marketSettings", undefined, { unscoped: true }).data[0] ?? null;
  const allowPartial = pref<boolean>(settings?.values, "bid.allowPartial");
  const mine = linesFor(rfq, supplier);
  const live = rfq.status === "open" && Date.parse(rfq.deadline) > Date.now();
  const [lines, setLines] = useState<BidLine[]>(() => rfq.lines.map((l) => {
    const prev = bid?.lines.find((x) => x.lineId === l.id);
    const p = products.find((x) => x.supplierId === supplier.id && x.key === l.key);
    return prev ?? { lineId: l.id, price: 0, qty: mine.includes(l) ? l.qty : 0, brand: p?.brand ?? "", grade: p?.grade ?? "", vatBp: p?.vatBp ?? 0 };
  }));
  const [minLines, setMinLines] = useState(bid?.minLines ?? supplier.minLines ?? 1);
  const [minValue, setMinValue] = useState(bid?.minValue ?? supplier.minOrder);
  const [hours, setHours] = useState(bid?.deliveryHours ?? 24);
  const [extras, setExtras] = useState(bid?.extras ?? "");
  const [valid, setValid] = useState(bid?.validUntil ?? new Date(Date.now() + pref<number>(supplier.prefs, "bid.validityHours") * 3_600_000).toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const index = useMemo(() => priceIndex(products), [products]);
  const set = (i: number, p: Partial<BidLine>) => setLines((xs) => xs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  // smart: chance to win from price vs the market index (per kilo where the line maps to a catalogue key), coverage, rating, history
  const prob = useMemo(() => {
    const priced = lines.filter((l) => l.price > 0 && l.qty > 0);
    const ratios = priced.map((l) => {
      const line = rfq.lines.find((x) => x.id === l.lineId)!;
      const row = line.key ? index.get(line.key) : null;
      const perKilo = /كيلو|kg/i.test(line.unit) ? l.price : null;
      return row && perKilo ? perKilo / row.median : 1;
    });
    const decided = myBids.filter((b) => b.status !== "submitted" && b.status !== "withdrawn");
    return winProbability({
      priceRatioToIndex: ratios.length ? ratios.reduce((a, c) => a + c, 0) / ratios.length : 1,
      coverage: rfq.lines.length ? priced.reduce((a, l) => a + Math.min(1, l.qty / (rfq.lines.find((x) => x.id === l.lineId)?.qty || 1)), 0) / rfq.lines.length : 0,
      rating: supplier.rating.avg || 4,
      pastWinRate: decided.length ? decided.filter((b) => b.status === "won" || b.status === "partial").length / decided.length : 0.3,
      bidders: 3,
    });
  }, [lines, rfq, index, myBids, supplier.rating.avg]);
  const total = lines.reduce((a, l) => a + Math.round(l.qty * l.price), 0);
  const submit = async () => {
    setBusy(true);
    try { await submitBid(repo, rfq, actor, { lines, minLines, minValue, deliveryHours: hours, extras, validUntil: valid }, { allowPartial: allowPartial && rfq.allowSplit }); toast({ title: L("اتبعت العرض", "Bid sent"), tone: "success" }); onClose(); }
    catch (e) { toast({ title: errText(e), tone: "error" }); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} size="xl" title={`${rfq.restaurantName} · ${rfq.title}`} description={`${L("آخر ميعاد", "Deadline")} ${dt(rfq.deadline, lang)} · ${L("مطلوب", "needed")} ${dayStr(rfq.neededFrom, lang)}${rfq.neededTo && rfq.neededTo !== rfq.neededFrom ? ` → ${dayStr(rfq.neededTo, lang)}` : ""}${rfq.qualityNotes ? ` · ${rfq.qualityNotes}` : ""}`}
      footer={live ? (
        <div className="flex w-full flex-wrap items-center gap-2">
          <span className="num font-extrabold">{money(total)}</span>
          {pref<boolean>(supplier.prefs, "sup.winProbability") ? <Badge tone={prob >= 0.5 ? "ok" : prob >= 0.3 ? "warn" : "danger"}>{L(`فرصة الفوز ~${Math.round(prob * 100)}%`, `Win chance ~${Math.round(prob * 100)}%`)}</Badge> : null}
          {bid && bid.status === "submitted" ? <Button variant="ghost" icon={<Undo2 />} onClick={async () => { try { await withdrawBid(repo, bid, actor); toast({ title: L("اتسحب", "Withdrawn"), tone: "success" }); onClose(); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("اسحب العرض", "Withdraw")}</Button> : null}
          <Button className="ms-auto" icon={<Send />} loading={busy} onClick={submit}>{bid && bid.round === rfq.round ? L("حدّث العرض", "Update bid") : L("ابعت العرض", "Send bid")}</Button>
        </div>
      ) : undefined}>
      <div className="grid gap-3">
        {bid?.counter ? <p className="flex items-start gap-2 rounded-xl bg-warn-soft p-3 text-[13px]"><Gavel className="mt-0.5 size-4" /><span><b>{L("عرض مضاد من المطعم", "Counter-offer from the restaurant")}</b>: {bid.counter.lines.map((c) => `${rfq.lines.find((l) => l.id === c.lineId)?.name}: ${money(c.price)}`).join(" · ")}{bid.counter.note ? ` — ${bid.counter.note}` : ""}<Button size="sm" variant="ghost" onClick={() => setLines((xs) => xs.map((x) => { const c = bid.counter!.lines.find((y) => y.lineId === x.lineId); return c ? { ...x, price: c.price } : x; }))}>{L("اقبل الأسعار دي", "Accept these prices")}</Button></span></p> : null}
        {!allowPartial || !rfq.allowSplit ? <p className="text-[12.5px] text-muted">{L("الطلب ده محتاج عرض كامل لكل الأصناف.", "This RFQ needs a full bid on every line.")}</p> : <p className="text-[12.5px] text-muted">{L("سعّر اللي عندك بس، ولو عندك جزء من الكمية اكتبه.", "Price only what you have; offer part of a quantity if needed.")}</p>}
        {rfq.lines.map((l, i) => (
          <div key={l.id} className={`grid gap-2 rounded-xl border p-2.5 md:grid-cols-[1.4fr_1fr_1fr_1fr_1fr] md:items-end ${mine.includes(l) ? "border-line" : "border-dashed border-line opacity-70"}`}>
            <div className="text-[13px]"><p className="font-semibold">{l.name}</p><p className="num text-muted">{l.qty} {l.unit}{l.notes ? ` · ${l.notes}` : ""}{l.targetPrice && pref<boolean>(supplier.prefs, "sup.winProbability") ? ` · ${L("مستهدف", "target")} ${money(l.targetPrice)}` : ""}</p></div>
            <MoneyInput label={L(`السعر/${l.unit}`, `Price/${l.unit}`)} value={lines[i].price} onChange={(u) => set(i, { price: u })} />
            <Input label={L("الكمية", "Qty")} inputMode="decimal" value={lines[i].qty || ""} onChange={(e) => set(i, { qty: Math.min(l.qty, Number(e.target.value) || 0) })} />
            <Input label={L("الماركة", "Brand")} value={lines[i].brand} onChange={(e) => set(i, { brand: e.target.value })} />
            <Input label={L("الفرز", "Grade")} value={lines[i].grade} onChange={(e) => set(i, { grade: e.target.value })} />
          </div>
        ))}
        <div className="grid gap-3 sm:grid-cols-4">
          <Input label={L("أقل عدد أصناف آخدها", "Min lines I take")} type="number" min={1} value={minLines} onChange={(e) => setMinLines(Math.max(1, Number(e.target.value) || 1))} />
          <MoneyInput label={L("أقل قيمة آخدها", "Min value I take")} value={minValue} onChange={setMinValue} />
          <Input label={L("أوصّل خلال (ساعة)", "Deliver within (h)")} type="number" value={hours} onChange={(e) => setHours(Number(e.target.value) || 0)} />
          <Input label={L("العرض ساري لحد", "Valid until")} type="date" value={valid} onChange={(e) => setValid(e.target.value)} />
        </div>
        <Input label={L("مميزات (توصيل مجاني، آجل…)", "Extras (free delivery, credit…)")} value={extras} onChange={(e) => setExtras(e.target.value)} />
      </div>
    </Dialog>
  );
}

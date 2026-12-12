/**
 * طلبات عروض الأسعار — compose an RFQ in any unit (one branch, or consolidated across branches delivered per branch or to
 * the central warehouse), watch bids arrive (sealed until the deadline), compare in a matrix ranked by price / speed /
 * quality / rating / weighted, auto-allocate honouring every supplier's minimums, award all to one, counter-offer, run
 * another round, and award → purchase orders.
 */
import { useMemo, useState } from "react";
import { Award, Clock, FileQuestion, Gavel, Lock, Plus, RefreshCw, Send, Sparkles, Trash2, Wand2, XCircle } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { MarketBid, MarketCategory, MarketOrder, MarketRfq, PaymentTerms, RfqLine, RfqVisibility } from "@/data/marketTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, Dialog, EmptyState, Input, Segmented, Select, Switch, Textarea, useToast } from "@/ui";
import { MoneyInput, NumberInput } from "@/modules/marketing/ui";
import { allToOne, allocationProblems, autoAllocate, counterSuggestion, deadlinePassed, rankBids, scoreBids, visibleBids, type Allocation, type RankMode } from "../lib/rfq";
import { PAYMENT_LABEL } from "../lib/cart";
import { centralBranchFor } from "../lib/sourcing";
import { pref } from "../settings";
import { awardRfq, cancelRfq, counterBid, createRfq, newRound, type RfqInput } from "../ops";
import { CATEGORIES, CATEGORY, dt, errText, useActor, useMarket, useMoney, type MarketData, TierBadge } from "../ui/shared";

const RFQ_STATUS: Record<MarketRfq["status"], { ar: string; en: string; tone: "info" | "warn" | "ok" | "neutral" }> = {
  open: { ar: "بيستقبل عروض", en: "Open", tone: "info" },
  closed: { ar: "اتقفل – للترسية", en: "Closed – to award", tone: "warn" },
  awarded: { ar: "اترسى", en: "Awarded", tone: "ok" },
  cancelled: { ar: "اتلغى", en: "Cancelled", tone: "neutral" },
};

export default function Rfqs() {
  const { L, lang } = useT();
  const m = useMarket();
  const { restaurant, can } = useSession();
  const rfqs = useLive("marketRfqs", { orderBy: [{ field: "createdAt", dir: "desc" }] }).data;
  const bids = useLive("marketBids", { where: { restaurantId: restaurant?.id ?? "-" } }, { unscoped: true }).data;
  const [compose, setCompose] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const now = new Date();
  const rfq = rfqs.find((r) => r.id === sel) ?? null;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[13px] text-muted">{L("اكتب اللي محتاجه بأي وحدة والموردين يبعتوا أسعارهم — لكل صنف أو جزء منه.", "List what you need in any unit and suppliers bid — per line or part of it.")}</p>
        {can("purchasing.manage") ? <Button className="ms-auto" icon={<Plus />} onClick={() => setCompose(true)}>{L("طلب عروض جديد", "New RFQ")}</Button> : null}
      </div>
      {!rfqs.length ? <Card><EmptyState icon={<FileQuestion />} title={L("مفيش طلبات عروض", "No RFQs yet")} body={L("ابعت قايمة احتياجاتك للموردين وخليهم يتنافسوا.", "Send your list and let suppliers compete.")} /></Card> : (
        <div className="grid gap-2 md:grid-cols-2">
          {rfqs.map((r) => {
            const v = visibleBids(r, bids, { side: "restaurant", restaurantId: r.restaurantId }, now);
            const st = r.status === "open" && deadlinePassed(r, now) ? RFQ_STATUS.closed : RFQ_STATUS[r.status];
            return (
              <button key={r.id} type="button" onClick={() => setSel(r.id)} className="grid gap-2 rounded-2xl border border-line bg-surface p-4 text-start hover:bg-surface-2">
                <span className="flex items-center gap-2"><span className="num font-mono text-[12.5px] text-muted">RFQ-{r.number}</span><Badge size="sm" tone={st.tone}>{L(st.ar, st.en)}</Badge>{r.mode === "sealed" ? <Badge size="sm" icon={<Lock />}>{L("مظروف مغلق", "Sealed")}</Badge> : null}{r.deliverTo.mode !== "branch" ? <Badge size="sm" tone="brass">{L("مجمّع للفروع", "Consolidated")}</Badge> : null}</span>
                <span className="font-bold">{r.title}</span>
                <span className="text-[12.5px] text-muted">{r.lines.length} {L("صنف", "lines")} · {L("آخر ميعاد", "deadline")} {dt(r.deadline, lang)} · {L(`${v.count} عرض`, `${v.count} bids`)}{r.round > 1 ? ` · ${L("جولة", "round")} ${r.round}` : ""}</span>
              </button>
            );
          })}
        </div>
      )}
      {compose ? <ComposeDialog m={m} onClose={() => setCompose(false)} onCreated={(id) => { setCompose(false); setSel(id); }} /> : null}
      {rfq ? <RfqDialog rfq={rfq} bids={bids.filter((b) => b.rfqId === rfq.id)} m={m} onClose={() => setSel(null)} /> : null}
    </div>
  );
}

type DraftLine = Omit<RfqLine, "id">;
const blank = (unit: string): DraftLine => ({ name: "", key: null, category: "produce", qty: 0, unit, notes: "", targetPrice: null });

function ComposeDialog({ m, onClose, onCreated }: { m: MarketData; onClose: () => void; onCreated: (id: string) => void }) {
  const { L, loc } = useT();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const units = pref<string>(m.prefs, "rfq.units").split(",").map((u) => u.trim()).filter(Boolean);
  const [title, setTitle] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([blank(units[0] ?? "كيلو")]);
  const [neededFrom, setFrom] = useState(new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
  const [neededTo, setTo] = useState(new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10));
  const [budget, setBudget] = useState(0);
  const [qualityNotes, setQuality] = useState("");
  const [visibility, setVisibility] = useState<RfqVisibility>(pref<string>(m.prefs, "rfq.defaultVisibility") as RfqVisibility);
  const [radiusKm, setRadius] = useState(pref<number>(m.prefs, "rfq.nearbyKm"));
  const [invited, setInvited] = useState<string[]>([]);
  const [mode, setMode] = useState<MarketRfq["mode"]>(pref<string>(m.prefs, "rfq.defaultMode") as MarketRfq["mode"]);
  const [hours, setHours] = useState(pref<number>(m.prefs, "rfq.defaultHours"));
  const [allowSplit, setSplit] = useState(pref<boolean>(m.prefs, "award.allowSplit"));
  const [consolidate, setConsolidate] = useState(false);
  const [deliverMode, setDeliverMode] = useState<"per_branch" | "central">("per_branch");
  const [perBranch, setPerBranch] = useState<Record<number, Record<string, number>>>({});
  const [busy, setBusy] = useState(false);
  const branchIds = m.branches.map((b) => b.id);
  // the nearest hub from the Branches team's source nodes (warehouse / central kitchen)
  const central = (pref<boolean>(m.prefs, "branch.nearestHub") ? centralBranchFor(m.sourcing, m.ctx.branchId) : null) ?? m.branches.find((b) => b.isCentral)?.id ?? null;
  const catalogue = useMemo(() => [...new Map(m.products.map((p) => [p.key, p])).values()], [m.products]);
  const setLine = (i: number, p: Partial<DraftLine>) => setLines((xs) => xs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const pickName = (i: number, name: string) => {
    const p = catalogue.find((x) => x.name.ar === name || x.name.en === name);
    setLine(i, p ? { name, key: p.key, category: p.category } : { name, key: null });
  };
  const submit = async () => {
    setBusy(true);
    try {
      const out = lines.map((l, i) => {
        if (!consolidate) return l;
        const pb = Object.fromEntries(Object.entries(perBranch[i] ?? {}).filter(([, q]) => q > 0));
        const qty = Object.values(pb).reduce((a, q) => a + q, 0);
        return { ...l, qty, perBranch: pb };
      });
      const v: RfqInput = {
        title, branch: m.ctx, deliverTo: consolidate ? { mode: deliverMode, branchIds, centralBranchId: central } : { mode: "branch", branchIds: [m.ctx.branchId], centralBranchId: null },
        lines: out, neededFrom, neededTo, budget: budget || null, qualityNotes, photos: [], visibility, radiusKm, invited, mode, deadline: new Date(Date.now() + hours * 3_600_000).toISOString(),
        weights: { price: pref<number>(m.prefs, "rank.wPrice"), speed: pref<number>(m.prefs, "rank.wSpeed"), quality: pref<number>(m.prefs, "rank.wQuality"), rating: pref<number>(m.prefs, "rank.wRating") }, allowSplit, area: m.area,
      };
      const r = await createRfq(db, v, actor);
      toast({ title: L("اتبعت للموردين", "Sent to suppliers"), tone: "success" });
      onCreated(r.id);
    } catch (e) { toast({ title: errText(e), tone: "error" }); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} size="xl" title={L("طلب عروض أسعار", "Request for quotation")} description={m.ctx.branchName} footer={<Button icon={<Send />} loading={busy} onClick={submit}>{L("ابعت للموردين", "Send to suppliers")}</Button>}>
      <div className="grid gap-4">
        <Input label={L("العنوان (اختياري)", "Title (optional)")} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={L("خضار الأسبوع", "Weekly produce")} />
        <datalist id="mk-catalogue">{catalogue.map((p) => <option key={p.key} value={loc(p.name)} />)}</datalist>
        <Switch checked={consolidate} onChange={setConsolidate} label={L("طلب مجمّع لكل الفروع (سعر جملة)", "Consolidate all branches (wholesale price)")} description={L("كل فرع كميته، والتوصيل لكل فرع أو للمخزن المركزي", "Each branch its quantity, delivered per branch or to the central warehouse")} />
        {consolidate ? <Segmented block label={L("التوصيل", "Delivery")} value={deliverMode} onChange={setDeliverMode} options={[{ value: "per_branch", label: L("لكل فرع", "To each branch") }, { value: "central", label: L("للمخزن المركزي", "To the central warehouse") }]} /> : null}
        <div className="grid gap-2">
          {lines.map((l, i) => (
            <div key={i} className="grid gap-2 rounded-xl border border-line p-2.5 md:grid-cols-[2fr_1fr_1fr_1fr_auto] md:items-end">
              <Input label={L("الصنف", "Item")} list="mk-catalogue" value={l.name} onChange={(e) => pickName(i, e.target.value)} />
              <Select label={L("القسم", "Category")} value={l.category} onChange={(e) => setLine(i, { category: e.target.value as MarketCategory })} options={CATEGORIES.map((c) => ({ value: c, label: loc(CATEGORY[c].label) }))} />
              {consolidate ? <p className="num self-center text-[13px]">{L("الإجمالي", "Total")}: {Object.values(perBranch[i] ?? {}).reduce((a, q) => a + q, 0)}</p> : <Input label={L("الكمية", "Qty")} inputMode="decimal" value={l.qty || ""} onChange={(e) => setLine(i, { qty: Number(e.target.value) || 0 })} />}
              <Select label={L("الوحدة", "Unit")} value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} options={units.map((u) => ({ value: u, label: u }))} />
              <Button variant="ghost" icon={<Trash2 />} aria-label={L("حذف", "Remove")} onClick={() => setLines((xs) => xs.filter((_, j) => j !== i))} disabled={lines.length === 1} />
              {consolidate ? (
                <div className="flex flex-wrap gap-2 md:col-span-5">
                  {m.branches.map((b) => <Input key={b.id} wrapClassName="w-36" label={loc(b.name)} inputMode="decimal" value={perBranch[i]?.[b.id] || ""} onChange={(e) => setPerBranch((x) => ({ ...x, [i]: { ...(x[i] ?? {}), [b.id]: Number(e.target.value) || 0 } }))} />)}
                </div>
              ) : null}
              <Input wrapClassName="md:col-span-3" label={L("مواصفات", "Spec")} value={l.notes} onChange={(e) => setLine(i, { notes: e.target.value })} placeholder={L("فرز أول، وزن 1.2 كجم…", "Grade A, 1.2 kg…")} />
              <MoneyInput className="md:col-span-2" label={L("سعر مستهدف للوحدة", "Target unit price")} value={l.targetPrice ?? 0} onChange={(u) => setLine(i, { targetPrice: u || null })} />
            </div>
          ))}
          <Button variant="outline" icon={<Plus />} onClick={() => setLines((xs) => [...xs, blank(units[0] ?? "كيلو")])}>{L("صنف كمان", "Add line")}</Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input type="date" label={L("مطلوب من", "Needed from")} value={neededFrom} onChange={(e) => setFrom(e.target.value)} />
          <Input type="date" label={L("لحد", "Needed by")} value={neededTo} onChange={(e) => setTo(e.target.value)} />
          <MoneyInput label={L("الميزانية (اختياري)", "Budget (optional)")} value={budget} onChange={setBudget} />
          <NumberInput label={L("العروض مفتوحة لمدة", "Bidding open for")} suffix={L("ساعة", "h")} value={hours} onChange={setHours} min={1} />
        </div>
        <Textarea label={L("ملاحظات الجودة", "Quality notes")} rows={2} value={qualityNotes} onChange={(e) => setQuality(e.target.value)} />
        <Segmented block label={L("مين يشوف الطلب", "Who sees it")} value={visibility} onChange={setVisibility} options={[
          { value: "nearby", label: L("القريبين", "Nearby") }, { value: "zone", label: L("بيوصلوا لمنطقتي", "My zone") }, { value: "all", label: L("الكل", "All") }, { value: "invited", label: L("بدعوة", "Invited") },
        ]} />
        {visibility === "nearby" ? <NumberInput label={L("نطاق", "Radius")} suffix={L("كم", "km")} value={radiusKm} onChange={setRadius} min={1} /> : null}
        {visibility === "invited" ? (
          <div className="flex flex-wrap gap-1.5">
            {m.suppliers.filter((s) => s.status === "verified").map((s) => (
              <button key={s.id} type="button" aria-pressed={invited.includes(s.id)} onClick={() => setInvited((x) => (x.includes(s.id) ? x.filter((y) => y !== s.id) : [...x, s.id]))} className={`h-8 rounded-full border px-3 text-[12.5px] ${invited.includes(s.id) ? "border-primary bg-primary text-primary-foreground" : "border-line"}`}>{loc(s.name)}</button>
            ))}
          </div>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Segmented block label={L("طريقة المنافسة", "Bidding")} value={mode} onChange={setMode} options={[{ value: "sealed", label: L("مظروف مغلق", "Sealed") }, { value: "open", label: L("مفتوح (ترتيب بس)", "Open (rank only)") }]} />
          <Switch checked={allowSplit} onChange={setSplit} label={L("اسمح بتقسيم الترسية على أكتر من مورد", "Allow split award")} />
        </div>
      </div>
    </Dialog>
  );
}

function RfqDialog({ rfq, bids, m, onClose }: { rfq: MarketRfq; bids: MarketBid[]; m: MarketData; onClose: () => void }) {
  const { L, lang, loc } = useT();
  const money = useMoney();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const { can } = useSession();
  const manage = can("purchasing.manage");
  const now = new Date();
  const v = visibleBids(rfq, bids, { side: "restaurant", restaurantId: rfq.restaurantId }, now);
  // the latest bid of each supplier
  const latest = [...new Map([...v.bids].sort((a, b) => a.round - b.round).map((b) => [b.supplierId, b])).values()];
  const [mode, setMode] = useState<RankMode>(pref<string>(m.prefs, "rank.mode") as RankMode);
  const scores = useMemo(() => scoreBids(rfq, latest, m.suppliers, rfq.weights, pref<number>(m.prefs, "rank.wCoverage"), pref<boolean>(m.settings?.values, "trust.tierInRanking") ? (id) => m.trustOf(id).tier : undefined), [rfq, latest, m]);
  const ranked = rankBids(scores, mode);
  const auto = useMemo(() => autoAllocate(rfq, latest, { objective: mode === "price" ? "price" : "weighted", scores, allowSplit: rfq.allowSplit, maxSuppliers: pref<number>(m.prefs, "award.maxSuppliers"), extraSupplierCostBp: pref<number>(m.prefs, "award.splitPenaltyPct") * 100, honourMinimums: pref<boolean>(m.prefs, "award.honourMinimums") }), [rfq, latest, scores, mode, m.prefs]);
  const [alloc, setAlloc] = useState<Allocation[] | null>(null);
  const cur = alloc ?? (rfq.award?.allocation as Allocation[] | undefined) ?? auto.allocation;
  const problems = allocationProblems(rfq, latest, cur);
  // notes / problems carry supplier ids ("<id>:min", "<id>: …") → supplier names
  const readable = (x: string) => {
    const [head, ...rest] = x.split(":");
    const sup = m.supplierOf(head.trim());
    if (!sup) return x;
    const tail = rest.join(":").trim();
    return `${loc(sup.name)} — ${tail === "min" ? L("برة الترسية: حده الأدنى مش متحقق", "left out: its minimums aren't met") : tail}`;
  };
  const cost = cur.reduce((a, x) => a + Math.round(x.qty * x.price), 0);
  const [award, setAward] = useState(false);
  const [counter, setCounter] = useState<MarketBid | null>(null);
  const [roundHours, setRoundHours] = useState(pref<number>(m.prefs, "award.rebidHours"));
  const minBids = pref<number>(m.prefs, "rfq.minBidsWarn");
  const closed = deadlinePassed(rfq, now);
  const toggle = (lineId: string, b: MarketBid) => {
    const l = b.lines.find((x) => x.lineId === lineId);
    const line = rfq.lines.find((x) => x.id === lineId)!;
    if (!l || !(l.price > 0)) return;
    const has = cur.some((a) => a.lineId === lineId && a.supplierId === b.supplierId);
    setAlloc(has ? cur.filter((a) => !(a.lineId === lineId && a.supplierId === b.supplierId)) : [...cur.filter((a) => a.lineId !== lineId), { lineId, supplierId: b.supplierId, qty: Math.min(l.qty, line.qty), price: l.price }]);
  };
  const st = rfq.status === "open" && closed ? RFQ_STATUS.closed : RFQ_STATUS[rfq.status];
  return (
    <Dialog open onClose={onClose} size="xl" title={<span className="inline-flex flex-wrap items-center gap-2">RFQ-{rfq.number} · {rfq.title}<Badge size="sm" tone={st.tone}>{L(st.ar, st.en)}</Badge></span>} description={`${L("آخر ميعاد", "Deadline")} ${dt(rfq.deadline, lang)} · ${L("جولة", "Round")} ${rfq.round} · ${rfq.lines.length} ${L("صنف", "lines")}`}>
      <div className="grid gap-4">
        {v.sealed ? (
          <Card className="flex items-center gap-3 p-4"><Lock className="size-5 text-muted" /><p className="text-[13px]">{L(`وصل ${v.count} عرض — الأسعار مقفولة لحد الميعاد عشان المنافسة تبقى عادلة.`, `${v.count} bids in — prices stay sealed until the deadline.`)}</p></Card>
        ) : !latest.length ? <EmptyState icon={<Clock />} title={L("لسه مفيش عروض", "No bids yet")} compact /> : (
          <>
            {latest.length < minBids ? <p className="rounded-xl bg-warn-soft px-3 py-2 text-[13px]">{L(`عدد العروض (${latest.length}) أقل من ${minBids} — فكّر تعمل جولة جديدة أو تدعو موردين.`, `Only ${latest.length} bids (< ${minBids}) — consider a new round or inviting suppliers.`)}</p> : null}
            <div className="flex flex-wrap items-center gap-2">
              <Segmented size="sm" label={L("رتّب حسب", "Rank by")} value={mode} onChange={(x) => { setMode(x); setAlloc(null); }} options={[
                { value: "price", label: L("الأرخص", "Cheapest") }, { value: "speed", label: L("الأسرع", "Fastest") }, { value: "quality", label: L("الجودة", "Quality") }, { value: "rating", label: L("التقييم", "Rating") }, { value: "best", label: L("الأفضل إجمالاً", "Weighted") },
              ]} />
              {manage && rfq.status !== "awarded" ? <Button size="sm" variant="secondary" icon={<Wand2 />} onClick={() => setAlloc(auto.allocation)}>{L("وزّع تلقائي", "Auto-allocate")}</Button> : null}
            </div>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full min-w-[640px] text-[12.5px]">
                <thead className="bg-surface-2"><tr>
                  <th className="p-2 text-start">{L("الصنف", "Line")}</th>
                  {ranked.map((s, i) => (
                    <th key={s.bid.id} className="p-2 text-center align-top">
                      <span className="block font-bold">{i === 0 ? "🥇 " : ""}{s.supplier ? loc(s.supplier.name) : "—"} <TierBadge supplierId={s.bid.supplierId} /></span>
                      <span className="block font-normal text-muted">{Math.round(s.overall * 100)} · {s.bid.deliveryHours}{L("س", "h")} · ★{s.supplier?.rating.avg.toFixed(1)}</span>
                      <span className="block font-normal text-muted">{L("حد أدنى", "min")} {s.bid.minLines} / {money(s.bid.minValue, true)}</span>
                      {manage && rfq.status !== "awarded" ? <span className="mt-1 flex justify-center gap-1"><Button size="sm" variant="ghost" onClick={() => setAlloc(allToOne(rfq, s.bid))}>{L("كله له", "All to one")}</Button><Button size="sm" variant="ghost" onClick={() => setCounter(s.bid)}>{L("عرض مضاد", "Counter")}</Button></span> : null}
                    </th>
                  ))}
                </tr></thead>
                <tbody>
                  {rfq.lines.map((line) => {
                    const prices = ranked.map((s) => s.bid.lines.find((x) => x.lineId === line.id && x.price > 0)?.price ?? Infinity);
                    const best = Math.min(...prices);
                    return (
                      <tr key={line.id} className="border-t border-line">
                        <td className="p-2"><b>{line.name}</b> <span className="num text-muted">{line.qty} {line.unit}</span>{line.perBranch ? <span className="block text-[11px] text-muted">{Object.entries(line.perBranch).map(([b, q]) => `${loc(m.branchName(b))}: ${q}`).join(" · ")}</span> : null}</td>
                        {ranked.map((s, i) => {
                          const bl = s.bid.lines.find((x) => x.lineId === line.id && x.price > 0);
                          const on = cur.some((a) => a.lineId === line.id && a.supplierId === s.bid.supplierId);
                          return (
                            <td key={s.bid.id} className="p-1 text-center">
                              {bl ? (
                                <button type="button" disabled={!manage || rfq.status === "awarded"} onClick={() => toggle(line.id, s.bid)} aria-pressed={on} className={`w-full rounded-lg px-1.5 py-1 ${on ? "bg-primary text-primary-foreground" : prices[i] === best ? "bg-ok-soft" : "hover:bg-surface-2"}`}>
                                  <span className="num block font-bold">{money(bl.price)}</span>
                                  <span className="block text-[11px] opacity-80">{bl.qty < line.qty ? L(`جزئي ${bl.qty}`, `part ${bl.qty}`) : L("كامل", "full")}{bl.grade ? ` · ${bl.grade}` : ""}</span>
                                </button>
                              ) : <span className="text-faint">—</span>}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <Sparkles className="size-4 text-brass" />
              <span>{L("الترسية الحالية", "Current allocation")}: <b className="num">{money(cost)}</b> · {new Set(cur.map((a) => a.supplierId)).size} {L("مورد", "suppliers")}</span>
              {auto.uncovered.length ? <Badge tone="warn" size="sm">{L(`${auto.uncovered.length} صنف من غير عرض كافي`, `${auto.uncovered.length} lines under-covered`)}</Badge> : null}
              {auto.notes.map((n) => <Badge key={n} size="sm">{readable(n)}</Badge>)}
              {problems.map((p) => <Badge key={p} tone="danger" size="sm">{readable(p)}</Badge>)}
            </div>
          </>
        )}
        {manage && rfq.status !== "awarded" && rfq.status !== "cancelled" ? (
          <div className="flex flex-wrap items-end gap-2">
            {!v.sealed && cur.length ? <Button icon={<Award />} disabled={!!problems.length && !pref<boolean>(m.prefs, "award.reasonIfNotCheapest")} onClick={() => setAward(true)}>{L("رسّي واعمل أوامر شراء", "Award → purchase orders")}</Button> : null}
            <NumberInput className="w-36" label={L("جولة جديدة لمدة", "New round for")} suffix={L("س", "h")} value={roundHours} onChange={setRoundHours} min={1} />
            <Button variant="secondary" icon={<RefreshCw />} onClick={async () => { try { await newRound(db, rfq, new Date(Date.now() + roundHours * 3_600_000).toISOString(), actor); toast({ title: L("اتفتحت جولة جديدة", "New round opened"), tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("جولة جديدة", "New round")}</Button>
            <Button variant="danger-soft" icon={<XCircle />} onClick={async () => { try { await cancelRfq(db, rfq, actor); toast({ title: L("اتلغى", "Cancelled"), tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("إلغاء الطلب", "Cancel RFQ")}</Button>
          </div>
        ) : null}
        {rfq.award ? <p className="text-[13px] text-ok"><Gavel className="me-1 inline size-4" />{L(`اترسى ${dt(rfq.award.at, lang)} — ${rfq.award.orderIds.length} أمر شراء`, `Awarded ${dt(rfq.award.at, lang)} — ${rfq.award.orderIds.length} purchase orders`)}</p> : null}
      </div>
      {award ? <AwardDialog rfq={rfq} bids={latest} alloc={cur} force={!!problems.length} m={m} onClose={() => setAward(false)} onDone={onClose} /> : null}
      {counter ? <CounterDialog bid={counter} bids={latest} rfq={rfq} m={m} onClose={() => setCounter(null)} /> : null}
    </Dialog>
  );
}

function AwardDialog({ rfq, bids, alloc, force, m, onClose, onDone }: { rfq: MarketRfq; bids: MarketBid[]; alloc: Allocation[]; force: boolean; m: MarketData; onClose: () => void; onDone: () => void }) {
  const { L } = useT();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const [payment, setPayment] = useState<PaymentTerms>(pref<string>(m.prefs, "fin.defaultPayment") as PaymentTerms);
  const [deliveryMode, setDM] = useState<MarketOrder["deliveryMode"]>("supplier");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const from = new Date(`${rfq.neededFrom.slice(0, 10)}T07:00:00Z`).toISOString(), to = new Date(`${rfq.neededTo.slice(0, 10)}T15:00:00Z`).toISOString();
      const orders = await awardRfq(db, rfq, bids, alloc, {
        suppliers: m.suppliers, branchNames: Object.fromEntries(m.branches.map((b) => [b.id, b.name.ar])), branchPoints: Object.fromEntries(m.rules.map((r) => [r.branchId, r.point])),
        payment, deliveryMode, window: { kind: "scheduled", from, to }, force,
      }, actor);
      toast({ title: L(`اترسى — ${orders.length} أمر شراء`, `Awarded — ${orders.length} purchase orders`), tone: "success" });
      onDone();
    } catch (e) { toast({ title: errText(e), tone: "error" }); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} size="sm" title={L("الترسية", "Award")} footer={<Button loading={busy} onClick={submit}>{L("أكّد الترسية", "Confirm award")}</Button>}>
      <div className="grid gap-3">
        {force ? <p className="rounded-xl bg-warn-soft p-2 text-[13px]">{L("فيه مورد أقل من الحد الأدنى بتاعه — هيتبعتله وممكن يرفض.", "A supplier's minimum is not met — it may decline.")}</p> : null}
        <Segmented block label={L("الدفع", "Payment")} value={payment} onChange={setPayment} options={(["cod", "credit", "online"] as PaymentTerms[]).map((p) => ({ value: p, label: L(PAYMENT_LABEL[p].ar, PAYMENT_LABEL[p].en) }))} />
        <Select label={L("التوصيل", "Delivery")} value={deliveryMode} onChange={(e) => setDM(e.target.value as MarketOrder["deliveryMode"])} options={[{ value: "supplier", label: L("عربيات المورد", "Supplier's fleet") }, { value: "sufra", label: L("لوجستيات سُفرة", "Sufra logistics") }, { value: "pickup", label: L("استلام من المخزن", "Pickup") }]} />
      </div>
    </Dialog>
  );
}

function CounterDialog({ bid, bids, rfq, m, onClose }: { bid: MarketBid; bids: MarketBid[]; rfq: MarketRfq; m: MarketData; onClose: () => void }) {
  const { L, loc } = useT();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const pct = pref<number>(m.prefs, "award.counterHintPct");
  const [prices, setPrices] = useState<Record<string, number>>(() => Object.fromEntries(bid.lines.filter((l) => l.price > 0).map((l) => [l.lineId, counterSuggestion(l.lineId, bid, bids, pct)])));
  const [note, setNote] = useState("");
  const s = m.supplierOf(bid.supplierId);
  return (
    <Dialog open onClose={onClose} size="md" title={L("عرض مضاد", "Counter-offer")} description={s ? loc(s.name) : ""} footer={<Button onClick={async () => { try { await counterBid(db, bid, Object.entries(prices).map(([lineId, price]) => ({ lineId, price })), note, actor); toast({ title: L("اتبعت للمورد", "Sent"), tone: "success" }); onClose(); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("ابعت", "Send")}</Button>}>
      <div className="grid gap-2">
        {bid.lines.filter((l) => l.price > 0).map((l) => {
          const line = rfq.lines.find((x) => x.id === l.lineId);
          return <MoneyInput key={l.lineId} label={`${line?.name ?? l.lineId} (${L("عرضه", "bid")} ${(l.price / 100_000).toFixed(2)})`} value={prices[l.lineId] ?? 0} onChange={(u) => setPrices((x) => ({ ...x, [l.lineId]: u }))} />;
        })}
        <Textarea label={L("رسالة", "Message")} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={L("لو نزلت للسعر ده الترسية ليك", "Match this and it's yours")} />
      </div>
    </Dialog>
  );
}

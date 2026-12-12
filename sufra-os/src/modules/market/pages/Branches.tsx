/**
 * الفروع والتوريد — the owner's multi-branch sourcing: each branch's purchasing rules (allowed / preferred suppliers per
 * category, cut-off, spend limit and approval chain, receiving store, transfer radius, central warehouse, monthly
 * budget), this month's market spend per branch against its budget, and the consolidated need of all branches turned
 * into one wholesale RFQ delivered per branch or to the central warehouse.
 */
import { useMemo, useState } from "react";
import { Building2, Layers, MapPin, Save, Send } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { BranchPurchaseRule, MarketCategory } from "@/data/marketTypes";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, Dialog, EmptyState, Input, Select, useToast } from "@/ui";
import { MoneyInput, NumberInput, Section } from "@/modules/marketing/ui";
import { AREAS } from "../lib/geo";
import { consolidate, kmBetween } from "../lib/branch";
import { reorderList } from "../lib/smart";
import { pref } from "../settings";
import { createRfq, saveBranchRule } from "../ops";
import { CATEGORIES, CATEGORY, errText, useActor, useMarket, useMoney } from "../ui/shared";

export default function Branches() {
  const { L, loc } = useT();
  const m = useMarket();
  const money = useMoney();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const { can } = useSession();
  const orders = useLive("marketOrders").data;
  const items = useLive("stockItems").data;
  const levels = useLive("stockLevels").data;
  const [edit, setEdit] = useState<string | null>(null);
  const month = new Date().toISOString().slice(0, 7);
  const spend = (b: string) => orders.filter((o) => o.branchId === b && o.createdAt.startsWith(month) && !["cancelled", "rejected"].includes(o.status)).reduce((a, o) => a + o.totals.total, 0);

  // every branch's reorder need, summed by product key (the consolidated wholesale list)
  const consolidated = useMemo(() => consolidate(m.branches.map((b) => ({
    branchId: b.id,
    lines: reorderList(items, (id) => levels.filter((l) => l.itemId === id && l.branchId === b.id).reduce((a, l) => a + l.qty, 0), () => 0, { branchId: b.id, coverDays: 2 })
      .map((n) => { const p = m.products.find((x) => x.key === n.key); const kg = p?.baseUnit !== "pc"; return { name: n.name, key: n.key, category: (p?.category ?? "dry") as MarketCategory, qty: kg ? Math.ceil(n.need / 1000) : n.need, unit: kg ? (p?.baseUnit === "ml" ? "لتر" : "كيلو") : "قطعة", notes: "", targetPrice: null }; }),
  })), (i) => `l${i + 1}`), [m.branches, m.products, items, levels]);

  const sendConsolidated = async (mode: "per_branch" | "central") => {
    try {
      const central = m.rules.find((r) => r.centralBranchId)?.centralBranchId ?? m.branches.find((b) => b.isCentral)?.id ?? null;
      await createRfq(db, {
        title: L("طلب مجمّع للفروع", "Consolidated branches order"), branch: m.ctx, deliverTo: { mode, branchIds: m.branches.map((b) => b.id), centralBranchId: central },
        lines: consolidated.map(({ id: _id, ...l }) => l), neededFrom: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), neededTo: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
        budget: null, qualityNotes: "", photos: [], visibility: "zone", radiusKm: pref<number>(m.prefs, "rfq.nearbyKm"), invited: [], mode: "sealed",
        deadline: new Date(Date.now() + pref<number>(m.prefs, "rfq.defaultHours") * 3_600_000).toISOString(), weights: { price: pref<number>(m.prefs, "rank.wPrice"), speed: pref<number>(m.prefs, "rank.wSpeed"), quality: pref<number>(m.prefs, "rank.wQuality"), rating: pref<number>(m.prefs, "rank.wRating") }, allowSplit: true, area: m.area,
      }, actor);
      toast({ title: L("اتبعت طلب العروض المجمّع", "Consolidated RFQ sent"), tone: "success" });
    } catch (e) { toast({ title: errText(e), tone: "error" }); }
  };

  return (
    <div className="grid gap-5">
      <Section icon={<Building2 />} title={L("قواعد الشراء لكل فرع", "Purchasing rules per branch")} subtitle={L("مين يورّد لكل فرع، حد الصرف، الموافقات، والمخزن اللي بيستلم", "Who supplies each branch, spend limits, approvals and the receiving store")}>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {m.branches.map((b) => {
            const r = m.rules.find((x) => x.branchId === b.id) ?? null;
            const s = spend(b.id);
            const over = !!r?.monthlyBudget && s > r.monthlyBudget;
            return (
              <Card key={b.id} className="grid gap-2 p-4">
                <p className="flex items-center gap-2 font-bold">{loc(b.name)} {b.isCentral || m.rules.some((x) => x.centralBranchId === b.id) ? <Badge size="sm" tone="brass">{L("مركزي", "Central")}</Badge> : null}</p>
                {r ? (
                  <div className="grid gap-1 text-[12.5px] text-muted">
                    <p className="flex items-center gap-1"><MapPin className="size-3.5" />{loc(AREAS.find((a) => a.id === r.area)?.name ?? { ar: r.area, en: r.area })}{m.rule && m.rule.branchId !== b.id ? ` · ${kmBetween(m.rule.point, r.point)} ${L("كم من فرعك", "km away")}` : ""}</p>
                    <p>{L("آخر ميعاد طلب", "Cut-off")} <span className="num">{r.cutoff || "—"}</span> · {L("حد الصرف", "Spend limit")} {r.spendLimit ? money(r.spendLimit, true) : L("مفتوح", "none")}</p>
                    <p>{L("الموافقات", "Approvals")}: {r.approvalChain.map((c) => `${c.role} > ${money(c.above, true)}`).join(" ← ") || "—"}</p>
                    <p>{L("موردين مفضلين", "Preferred")}: {Object.entries(r.preferred).map(([c, ids]) => `${loc(CATEGORY[c as MarketCategory].label)}: ${(ids ?? []).map((id) => loc(m.supplierOf(id)?.name ?? { ar: "?", en: "?" })).join("، ")}`).join(" · ") || "—"}</p>
                  </div>
                ) : <p className="text-[12.5px] text-warn">{L("مفيش قواعد — حدد مكان الفرع عشان السوق يعرف مين بيوصل له.", "No rules — set the branch location so the market knows who delivers.")}</p>}
                <div className="grid gap-1">
                  <p className="flex justify-between text-[12.5px]"><span>{L("مشتريات الشهر", "This month")}</span><span className={`num font-semibold ${over ? "text-danger" : ""}`}>{money(s, true)}{r?.monthlyBudget ? ` / ${money(r.monthlyBudget, true)}` : ""}</span></p>
                  {r?.monthlyBudget ? <span className="h-1.5 overflow-hidden rounded-full bg-line"><span className={`block h-full ${over ? "bg-danger" : "bg-primary"}`} style={{ width: `${Math.min(100, (s / r.monthlyBudget) * 100)}%` }} /></span> : null}
                </div>
                {can("purchasing.manage") ? <Button size="sm" variant="secondary" onClick={() => setEdit(b.id)}>{L("عدّل القواعد", "Edit rules")}</Button> : null}
              </Card>
            );
          })}
        </div>
      </Section>

      <Section icon={<Layers />} title={L("احتياج كل الفروع مجمّع", "All branches' need, consolidated")} subtitle={L("نفس الصنف من كل الفروع في سطر واحد — سعر جملة، والتوصيل لكل فرع أو للمركزي", "The same item from every branch in one line — wholesale price, delivered per branch or to central")}
        action={consolidated.length && can("purchasing.manage") ? <span className="flex flex-wrap gap-2"><Button size="sm" icon={<Send />} onClick={() => sendConsolidated("per_branch")}>{L("طلب عروض — توصيل لكل فرع", "RFQ — per branch")}</Button><Button size="sm" variant="secondary" onClick={() => sendConsolidated("central")}>{L("للمخزن المركزي", "To central")}</Button></span> : null}>
        {!consolidated.length ? <EmptyState icon={<Layers />} title={L("مفيش احتياج دلوقتي", "Nothing needed now")} compact /> : (
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[520px] text-[13px]">
              <thead className="bg-surface-2 text-muted"><tr><th className="p-2 text-start">{L("الصنف", "Item")}</th>{m.branches.map((b) => <th key={b.id} className="p-2">{loc(b.name)}</th>)}<th className="p-2">{L("الإجمالي", "Total")}</th></tr></thead>
              <tbody>{consolidated.map((l) => <tr key={l.id} className="border-t border-line"><td className="p-2">{l.name} <span className="text-muted">({l.unit})</span></td>{m.branches.map((b) => <td key={b.id} className="num p-2 text-center">{l.perBranch?.[b.id] ?? "—"}</td>)}<td className="num p-2 text-center font-bold">{l.qty}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </Section>
      {edit ? <RuleDialog branchId={edit} rule={m.rules.find((r) => r.branchId === edit) ?? null} onClose={() => setEdit(null)} /> : null}
    </div>
  );
}

function RuleDialog({ branchId, rule, onClose }: { branchId: string; rule: BranchPurchaseRule | null; onClose: () => void }) {
  const { L, loc } = useT();
  const m = useMarket();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const locations = useLive("storageLocations").data.filter((l) => l.branchId === branchId && l.active);
  const area0 = AREAS.find((a) => a.id === rule?.area) ?? AREAS[0];
  const [v, setV] = useState<Omit<BranchPurchaseRule, "id" | "restaurantId" | "createdAt" | "updatedAt">>(() => rule ? { branchId, point: rule.point, area: rule.area, allowed: rule.allowed, preferred: rule.preferred, cutoff: rule.cutoff, spendLimit: rule.spendLimit, receiveLocationId: rule.receiveLocationId, transferRadiusKm: rule.transferRadiusKm, centralBranchId: rule.centralBranchId, monthlyBudget: rule.monthlyBudget, approvalChain: rule.approvalChain } : {
    branchId, point: area0.point, area: area0.id, allowed: {}, preferred: {}, cutoff: pref<string>(m.prefs, "branch.cutoff"), spendLimit: pref<number>(m.prefs, "branch.spendLimit") * 100_000, receiveLocationId: locations[0]?.id ?? null, transferRadiusKm: pref<number>(m.prefs, "branch.transferRadiusKm"), centralBranchId: null, monthlyBudget: 0, approvalChain: [],
  });
  const [cat, setCat] = useState<MarketCategory>("produce");
  const sup = m.suppliers.filter((s) => s.status === "verified" && s.categories.includes(cat));
  const toggle = (field: "allowed" | "preferred", id: string) => setV((x) => { const cur = x[field][cat] ?? []; return { ...x, [field]: { ...x[field], [cat]: cur.includes(id) ? cur.filter((y) => y !== id) : [...cur, id] } }; });
  const chain = v.approvalChain.map((c) => `${c.role}:${c.above / 100_000}`).join(",");
  return (
    <Dialog open onClose={onClose} size="lg" title={L("قواعد شراء الفرع", "Branch purchasing rules")} description={loc(m.branchName(branchId))} footer={<Button icon={<Save />} onClick={async () => { try { await saveBranchRule(db, rule, v, actor); toast({ title: L("اتحفظ", "Saved"), tone: "success" }); onClose(); } catch (e) { toast({ title: errText(e), tone: "error" }); } }}>{L("حفظ", "Save")}</Button>}>
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label={L("منطقة الفرع", "Branch area")} value={v.area} onChange={(e) => { const a = AREAS.find((x) => x.id === e.target.value)!; setV((x) => ({ ...x, area: a.id, point: rule?.area === a.id ? rule.point : a.point })); }} options={AREAS.map((a) => ({ value: a.id, label: loc(a.name) }))} />
          <Select label={L("المخزن اللي بيستلم", "Receiving store")} value={v.receiveLocationId ?? ""} onChange={(e) => setV((x) => ({ ...x, receiveLocationId: e.target.value || null }))} options={[{ value: "", label: "—" }, ...locations.map((l) => ({ value: l.id, label: loc(l.name) }))]} />
          <Input type="time" label={L("آخر ميعاد للطلب", "Order cut-off")} value={v.cutoff} onChange={(e) => setV((x) => ({ ...x, cutoff: e.target.value }))} />
          <MoneyInput label={L("حد الصرف من غير موافقة", "Spend limit without approval")} value={v.spendLimit} onChange={(u) => setV((x) => ({ ...x, spendLimit: u }))} />
          <Input label={L("سلسلة الموافقات (دور:مبلغ)", "Approval chain (role:amount)")} defaultValue={chain} onBlur={(e) => setV((x) => ({ ...x, approvalChain: e.target.value.split(",").map((s) => s.trim()).filter(Boolean).map((s) => { const [role, a] = s.split(":"); return { role: role.trim(), above: Math.round((Number(a) || 0) * 100_000) }; }) }))} placeholder="manager:15000,owner:50000" />
          <MoneyInput label={L("ميزانية شهرية", "Monthly budget")} value={v.monthlyBudget} onChange={(u) => setV((x) => ({ ...x, monthlyBudget: u }))} />
          <NumberInput label={L("دوّر على فائض في فروع لحد", "Look for surplus within")} suffix={L("كم", "km")} value={v.transferRadiusKm} onChange={(n) => setV((x) => ({ ...x, transferRadiusKm: n }))} />
          <Select label={L("المخزن المركزي", "Central warehouse")} value={v.centralBranchId ?? ""} onChange={(e) => setV((x) => ({ ...x, centralBranchId: e.target.value || null }))} options={[{ value: "", label: "—" }, ...m.branches.filter((b) => b.id !== branchId).map((b) => ({ value: b.id, label: loc(b.name) }))]} />
        </div>
        <div className="grid gap-2 rounded-xl border border-line p-3">
          <Select label={L("موردين لكل قسم", "Suppliers per category")} value={cat} onChange={(e) => setCat(e.target.value as MarketCategory)} options={CATEGORIES.map((c) => ({ value: c, label: loc(CATEGORY[c].label) }))} />
          <p className="text-[12px] text-muted">{L("مسموح: لو فاضي كل الموردين الموثقين مسموحين. مفضّل: بيظهر الأول.", "Allowed: empty = every verified supplier. Preferred: ranked first.")}</p>
          {sup.map((s) => (
            <div key={s.id} className="flex items-center gap-3 text-[13px]">
              <span className="min-w-0 flex-1 truncate">{loc(s.name)}</span>
              <label className="inline-flex items-center gap-1"><input type="checkbox" checked={(v.allowed[cat] ?? []).includes(s.id)} onChange={() => toggle("allowed", s.id)} />{L("مسموح", "Allowed")}</label>
              <label className="inline-flex items-center gap-1"><input type="checkbox" checked={(v.preferred[cat] ?? []).includes(s.id)} onChange={() => toggle("preferred", s.id)} />{L("مفضّل", "Preferred")}</label>
            </div>
          ))}
        </div>
      </div>
    </Dialog>
  );
}

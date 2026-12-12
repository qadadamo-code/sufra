/** 2. قواعد وشروط الفروع: one layered rule book (company → brand → branch) with HQ locks, and where branches differ. */
import { useMemo, useState } from "react";
import { Lock, LockOpen, RotateCcw, Scale } from "lucide-react";
import { Badge, Button, Input, Segmented, Select, Switch, Table, useToast } from "@/ui";
import type { ResolvedRule, RuleKey, RuleLayer, RuleScope, RuleValue } from "@/data/branchTypes";
import { formatMoney, major, UNITS_PER_MAJOR } from "@/lib/money";
import { useArea } from "../useAccess";
import { Panel } from "./bits";
import { putDoc } from "./docs";
import { RULES, RULE_GROUPS, canOverride, diffRules, resolveRules, setOverride, type RuleDef } from "./rules";
import { useBranches, pct } from "./useBranches";

const SOURCE: Record<ResolvedRule["source"], string> = { default: "افتراضي", org: "الشركة", brand: "البراند", branch: "الفرع" };

export default function RulesTab() {
  const { state, outlets, loc, db, perm, orgId, today, profileOf, lang } = useBranches();
  const area = useArea();
  const { toast } = useToast();
  const [scope, setScope] = useState<RuleScope>("branch");
  const [brandId, setBrandId] = useState(state.brands[0]?.data.id ?? "");
  const [branchId, setBranchId] = useState(outlets[0]?.id ?? "");
  const [view, setView] = useState<"edit" | "compare">("edit");
  const scopeId = scope === "org" ? orgId : scope === "brand" ? brandId : branchId;
  const ownBrand = scope === "branch" ? (profileOf(branchId)?.data.brandId ?? null) : scope === "brand" ? brandId : null;
  const layerRow = state.layers.find((l) => l.data.scope === scope && l.data.scopeId === scopeId && !l.data.effectiveFrom) ?? null;
  const layer: RuleLayer = layerRow?.data ?? { scope, scopeId, values: {}, locked: [], effectiveFrom: null, note: "" };
  const allLayers = state.layers.map((l) => l.data);
  // what applies at this level, and what the levels above decided (for locks)
  const resolved = useMemo(() => resolveRules(allLayers, { orgId, brandId: ownBrand, branchId: scope === "branch" ? branchId : "__none__" }, today), [allLayers, orgId, ownBrand, branchId, scope, today]);
  const above = useMemo(() => resolveRules(allLayers.filter((l) => !(l.scope === scope && l.scopeId === scopeId)), { orgId, brandId: ownBrand, branchId: scope === "branch" ? branchId : "__none__" }, today), [allLayers, scope, scopeId, orgId, ownBrand, branchId, today]);
  const s = state.settings.rules;
  const mayEdit = area.edit && perm("branches.rules") && (scope === "branch" ? s.allowBranchOverrides : perm("branches.lock"));
  const mayLock = perm("branches.lock") && scope !== "branch";
  const future = s.effectiveDating ? state.layers.filter((l) => l.data.effectiveFrom && l.data.effectiveFrom > today) : [];

  const save = async (next: RuleLayer, what: string) => {
    await putDoc(db, { kind: "rules", code: `rules:${next.scope}:${next.scopeId}:now`, name: next.note || next.scope, branchId: next.scope === "branch" ? next.scopeId : null, data: next }, layerRow?.id, what);
    toast({ title: s.overrideNeedsApproval && scope === "branch" ? "اتحفظت، ومستنية موافقة الإدارة" : "اتحفظت القاعدة", tone: "success" });
  };
  const setValue = async (key: RuleKey, v: RuleValue | undefined) => {
    if (key === "price.adjustBp" && scope !== "org" && typeof v === "number" && Math.abs(v) > s.priceAdjustMaxBp) return toast({ title: `أقصى تعديل أسعار للفرع ${pct(s.priceAdjustMaxBp)}`, tone: "warn" });
    const r = setOverride(layer, key, v, above);
    if (!r.ok) return toast({ title: loc(r.reason), tone: "warn" });
    await save(r.layer, v === undefined ? "branches.rules.clear" : "branches.rules.set");
  };
  const toggleLock = async (key: RuleKey) => {
    const locked = layer.locked.includes(key) ? layer.locked.filter((k) => k !== key) : [...layer.locked, key];
    const values = layer.values[key] === undefined ? { ...layer.values, [key]: resolved.get(key)!.value } : layer.values;
    await save({ ...layer, locked, values }, layer.locked.includes(key) ? "branches.rules.unlock" : "branches.rules.lock");
  };

  const compareRows = useMemo(() => {
    const res = outlets.map((b) => ({ branchId: b.id, rules: resolveRules(allLayers, { orgId, brandId: profileOf(b.id)?.data.brandId ?? null, branchId: b.id }, today) }));
    return { res, diff: diffRules(res) };
  }, [outlets, allLayers, orgId, profileOf, today]);
  const ignored = compareRows.res.flatMap((r) => [...r.rules.values()].filter((x) => x.ignoredOverride).map((x) => ({ branchId: r.branchId, key: x.key })));
  const show = (key: RuleKey, v: RuleValue) => fmt(RULE_BY(key), v, lang);

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="العرض" value={view} onChange={setView} options={[{ value: "edit", label: "القواعد" }, { value: "compare", label: "مقارنة الفروع" }]} />
        {view === "edit" ? (
          <>
            <Segmented label="المستوى" value={scope} onChange={setScope} options={[{ value: "org", label: "الشركة" }, { value: "brand", label: "البراند", disabled: !state.brands.length || !state.settings.org.multiBrand }, { value: "branch", label: "الفرع" }]} />
            {scope === "brand" ? <Select size="sm" aria-label="البراند" value={brandId} onChange={(e) => setBrandId(e.target.value)} options={state.brands.map((b) => ({ value: b.data.id, label: loc(b.data.name) }))} /> : null}
            {scope === "branch" ? <Select size="sm" aria-label="الفرع" value={branchId} onChange={(e) => setBranchId(e.target.value)} options={outlets.map((b) => ({ value: b.id, label: loc(b.name) }))} /> : null}
          </>
        ) : null}
      </div>
      {view === "edit" ? (
        <>
          {scope === "branch" && !s.allowBranchOverrides ? <p className="rounded-xl bg-warn-soft p-3 text-[13px]">الإدارة قافلة تعديل القواعد من الفروع (الإعدادات ← القواعد).</p> : null}
          {RULE_GROUPS.map((g) => (
            <Panel key={g.id} title={loc(g.label)}>
              <ul className="grid gap-3">
                {RULES.filter((r) => r.group === g.id).map((def) => {
                  const r = resolved.get(def.key)!;
                  const own = layer.values[def.key] !== undefined;
                  const lockedAbove = !canOverride(above, def.key, scope);
                  if (lockedAbove && scope === "branch" && !s.showLockedToBranch) return null;
                  return (
                    <li key={def.key} className="grid gap-2 rounded-xl border border-line p-3 md:grid-cols-[1fr_16rem_auto] md:items-center">
                      <div className="min-w-0">
                        <p className="font-semibold">{loc(def.label)}</p>
                        <p className="text-[12px] text-muted">
                          {loc(def.help) ? `${loc(def.help)} · ` : ""}
                          من: {SOURCE[r.source]}
                          {r.locked ? ` · مقفولة من ${SOURCE[r.lockedBy ?? "org"]}` : ""}
                        </p>
                      </div>
                      <RuleInput def={def} value={r.value} disabled={!mayEdit || lockedAbove} onChange={(v) => setValue(def.key, v)} />
                      <div className="flex items-center gap-1">
                        {lockedAbove ? <Badge tone="warn" size="sm" icon={<Lock />}>مقفولة</Badge> : null}
                        {own && mayEdit && !lockedAbove ? <Button size="sm" variant="ghost" aria-label="رجّع للمستوى اللي فوق" icon={<RotateCcw />} onClick={() => setValue(def.key, undefined)} /> : null}
                        {mayLock ? <Button size="sm" variant={layer.locked.includes(def.key) ? "soft" : "ghost"} aria-label={layer.locked.includes(def.key) ? "فك القفل" : "اقفل للفروع"} icon={layer.locked.includes(def.key) ? <Lock /> : <LockOpen />} onClick={() => toggleLock(def.key)} /> : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          ))}
          {future.length ? (
            <Panel title="قواعد هتبدأ بعدين" subtitle="بتشتغل لوحدها من اليوم المكتوب">
              <ul className="grid gap-1 text-[13px]">{future.map((f) => <li key={f.id}>{f.data.effectiveFrom}: {SOURCE[f.data.scope]} · {Object.keys(f.data.values).length} قاعدة {f.data.note ? `(${f.data.note})` : ""}</li>)}</ul>
            </Panel>
          ) : null}
        </>
      ) : (
        <>
          {ignored.length ? (
            <Panel title="تعديلات اتجاهلت" subtitle="فرع حاول يغيّر قاعدة مقفولة: القيمة المقفولة هي اللي شغالة" icon={<Lock />}>
              <ul className="grid gap-1 text-[13px]">{ignored.map((x) => <li key={`${x.branchId}${x.key}`}>{loc(outlets.find((b) => b.id === x.branchId)!.name)}: {loc(RULE_BY(x.key).label)}</li>)}</ul>
            </Panel>
          ) : null}
          <Panel title="مقارنة القواعد بين الفروع" subtitle="القواعد اللي فيها اختلاف بس" icon={<Scale />}>
            <Table
              rows={compareRows.diff.filter((d) => d.differs)}
              rowKey={(r) => r.key}
              empty="كل الفروع شغالة بنفس القواعد"
              columns={[
                { key: "rule", header: "القاعدة", cell: (r) => loc(RULE_BY(r.key).label) },
                ...outlets.map((b) => ({ key: b.id, header: loc(b.name), cell: (r: { key: RuleKey; values: Record<string, RuleValue> }) => <span className="num">{show(r.key, r.values[b.id])}</span> })),
              ]}
            />
          </Panel>
        </>
      )}
    </div>
  );
}

const RULE_BY = (k: RuleKey) => RULES.find((r) => r.key === k)!;
const TIP_MODE: Record<string, string> = { pooled: "صندوق مشترك", individual: "لكل ويتر", house: "للمحل" };

function fmt(def: RuleDef, v: RuleValue, lang: "ar" | "en"): string {
  if (def.type === "bp") return pct(v as number);
  if (def.type === "money") return formatMoney(v as number, { lang, whole: true });
  if (def.type === "bool") return v ? "أيوه" : "لأ";
  if (def.type === "list") return (v as string[]).join("، ") || "—";
  if (def.type === "enum") return TIP_MODE[v as string] ?? String(v);
  if (def.type === "km") return `${v} كم`;
  if (def.type === "minutes") return `${v} دقيقة`;
  return String(v);
}

function RuleInput({ def, value, disabled, onChange }: { def: RuleDef; value: RuleValue; disabled: boolean; onChange: (v: RuleValue) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (def.type === "bool") return <Switch label={value ? "أيوه" : "لأ"} checked={!!value} disabled={disabled} onChange={onChange} />;
  if (def.type === "enum") return <Select aria-label={def.label.ar} value={String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value)} options={(def.options ?? []).map((o) => ({ value: o, label: TIP_MODE[o] ?? o }))} />;
  const shown = def.type === "list" ? (value as string[]).join("، ") : def.type === "bp" ? String((value as number) / 100) : def.type === "money" ? String((value as number) / UNITS_PER_MAJOR) : String(value);
  const commit = () => {
    if (draft === null) return;
    const t = draft.trim();
    setDraft(null);
    if (def.type === "list") return onChange(t.split(/[,،]/).map((x) => x.trim()).filter(Boolean));
    const n = Number(t || 0);
    onChange(def.type === "bp" ? Math.round(n * 100) : def.type === "money" ? major(n) : n);
  };
  return (
    <Input
      aria-label={def.label.ar}
      className={def.type === "list" ? "" : "num"}
      inputMode={def.type === "list" ? undefined : "decimal"}
      disabled={disabled}
      value={draft ?? shown}
      end={def.type === "bp" ? <span className="px-2 text-muted">%</span> : def.type === "money" ? <span className="px-2 text-muted">ج</span> : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}

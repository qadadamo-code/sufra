/** معادلات التكلفة: theoretical cost per dish (yield + sub-recipes), food cost %, the suggested price, drift and what-if. */
import { useMemo, useState } from "react";
import { Calculator, ChefHat, FlaskConical, TrendingUp } from "lucide-react";
import { Badge, Input, Segmented } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import { ExportButton } from "../../ui";
import { useBo } from "../live";
import { indexItems, indexRecipes, rollUp, suggestPrice } from "../recipes";
import { Grid, Money, pctTxt, Table } from "../ui";

export default function RecipesTab() {
  const { d } = useBo();
  const { items: ITEMS, recipes: RECIPES } = d.set;
  const [target, setTarget] = useState(() => d.S<number>("rcp.targetFoodCostPct"));
  const [charm, setCharm] = useState<"none" | "9" | "5">(() => d.S<"none" | "9" | "5">("rcp.charmEnding"));
  const [pickItem, setWhatItem] = useState<string | null>(null);
  const whatItem = pickItem ?? ITEMS[0]?.id ?? "";
  const [whatPct, setWhatPct] = useState(10);
  const rows = useMemo(() => d.dishes.map((x) => ({ ...x, s: suggestPrice(x.cost, { targetPct: target, vatRate: d.S<number>("fin.vatRate") / 100, pricesIncludeVat: true, stepPt: d.S<number>("rcp.priceStep"), charm }) })), [d, target, charm]);
  const items = useMemo(() => indexItems(ITEMS), [ITEMS]);
  const what = useMemo(() => {
    const it = items.get(whatItem);
    return it ? rollUp(whatItem, it.lastCost * (1 + whatPct / 100), items, indexRecipes(RECIPES)) : [];
  }, [items, whatItem, whatPct, RECIPES]);
  const name = (id: string) => RECIPES.find((r) => r.id === id)?.name.ar ?? id;

  return (
    <div className="grid gap-5">
      <Section icon={<ChefHat />} title="تكلفة الطبق والسعر المقترح" subtitle="تكلفة نظرية من الوصفة: الكمية ÷ نسبة الصافي × آخر سعر، والوصفات الفرعية بتتحسب بالجرام"
        action={<div className="flex flex-wrap items-end gap-2">
          <Input label="النسبة المستهدفة %" inputMode="numeric" value={String(target)} onChange={(e) => setTarget(Math.min(60, Math.max(10, Number(e.target.value) || 30)))} wrapClassName="w-32" />
          <Segmented size="sm" label="نهاية السعر" value={charm} onChange={setCharm} options={[{ value: "none", label: "تقريب 5 ج" }, { value: "9", label: "…9" }, { value: "5", label: "…5" }]} />
          <ExportButton size="sm" file="تكلفة-الأطباق" head={["الطبق", "التكلفة", "تيك أواي", "السعر", "نسبة التكلفة", "المقترح"]} rows={() => rows.map((r) => [r.recipe.name.ar, r.cost / 100, r.takeaway / 100, r.price / 100, Number(r.fc.toFixed(1)), r.s.rounded / 100])} />
        </div>}>
        <Table rows={rows} rowKey={(r) => r.recipe.id} cols={[
          { key: "n", head: "الطبق", cell: (r) => r.recipe.name.ar },
          { key: "c", head: "التكلفة", num: true, cell: (r) => <Money pt={r.cost} /> },
          { key: "t", head: "تيك أواي (بالعلبة)", num: true, cell: (r) => <Money pt={r.takeaway} /> },
          { key: "p", head: "السعر الحالي", num: true, cell: (r) => <Money pt={r.price} /> },
          { key: "f", head: "نسبة التكلفة", num: true, cell: (r) => <Badge size="sm" tone={r.fc > target + 3 ? "danger" : r.fc > target ? "warn" : "ok"}>{pctTxt(r.fc)}</Badge> },
          { key: "s", head: "المقترح", num: true, cell: (r) => <span className="flex items-center justify-end gap-1.5"><Money pt={r.s.rounded} className="font-bold" /><span className="text-[11.5px] text-muted">{pctTxt(r.s.achievedPct)}</span></span> },
        ]} />
      </Section>

      <Grid>
        <Section icon={<TrendingUp />} title="انحراف تكلفة الأطباق" subtitle={`مقارنة بتكلفة الشهر اللي فات — تنبيه فوق ${d.S<number>("rcp.driftAlertPct")}%`}>
          <Table rows={d.drift} rowKey={(r) => r.recipeId} empty="مفيش طبق زادت تكلفته" cols={[
            { key: "n", head: "الطبق", cell: (r) => name(r.recipeId) },
            { key: "b", head: "قبل", num: true, cell: (r) => <Money pt={r.before} /> },
            { key: "a", head: "دلوقتي", num: true, cell: (r) => <Money pt={r.after} /> },
            { key: "d", head: "الزيادة", num: true, cell: (r) => <Badge size="sm" tone="warn">+{r.deltaPct.toFixed(1)}%</Badge> },
            { key: "f", head: "نسبة التكلفة", num: true, cell: (r) => `${pctTxt(r.fcBefore)} → ${pctTxt(r.fcAfter)}` },
          ]} />
        </Section>
        <Section icon={<FlaskConical />} title="ماذا لو زاد سعر خامة؟" subtitle="الأثر على كل الأطباق اللي بتستخدمها، حتى من خلال الوصفات الفرعية"
          action={<div className="flex items-end gap-2">
            <select aria-label="الخامة" className="h-9 rounded-xl border border-line bg-surface px-2 text-[13px]" value={whatItem} onChange={(e) => setWhatItem(e.target.value)}>
              {ITEMS.map((i) => <option key={i.id} value={i.id}>{i.name.ar}</option>)}
            </select>
            <Input label="%" inputMode="numeric" value={String(whatPct)} onChange={(e) => setWhatPct(Number(e.target.value) || 0)} wrapClassName="w-20" />
          </div>}>
          <Table rows={what} rowKey={(r) => r.recipeId} empty="الخامة دي مش في أي طبق" cols={[
            { key: "n", head: "الطبق", cell: (r) => name(r.recipeId) },
            { key: "b", head: "قبل", num: true, cell: (r) => <Money pt={r.before} /> },
            { key: "a", head: "بعد", num: true, cell: (r) => <Money pt={r.after} /> },
            { key: "d", head: "الفرق", num: true, cell: (r) => <Money pt={r.delta} sign /> },
          ]} />
        </Section>
      </Grid>
      <p className="flex items-center gap-2 text-[12.5px] text-muted"><Calculator className="size-4" /> المعادلات بس — شاشات التصنيع مش جزء من سُفرة. الوصفات نفسها بتتعدل من شاشة الوصفات والتكلفة.</p>
    </div>
  );
}

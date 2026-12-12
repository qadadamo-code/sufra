/**
 * شجرة الحسابات حسب نوع المطعم: the back-office template (cc/backoffice/chart.ts, EGYPT_RESTAURANT_COA) is the base
 * for every restaurant; a template only ADDS accounts under its existing headers. Added accounts are saved as
 * back-office documents of kind "account" through the back-office's own saveDoc, so the chart screens, posting
 * and validation all see them. Nothing of the base chart is changed or removed.
 */
import type { Db } from "@/data/hooks";
import type { BoAccount } from "@/data/backOfficeTypes";
import type { RestaurantProfile } from "@/data/posMenuTypes";
import { EGYPT_RESTAURANT_COA, validateChart } from "@/modules/cc/backoffice/chart";
import { saveDoc } from "@/modules/cc/backoffice/ops";

const acc = (code: string, ar: string, en: string, cls: BoAccount["cls"], parent: string, extra: Partial<BoAccount> = {}): BoAccount => ({ code, name: { ar, en }, cls, parent, postable: true, ...extra });

/** the accounts a template adds on top of the base chart (plus the foreign-currency cash account when the till takes other currencies) */
export function chartExtrasFor(template: RestaurantProfile["chartTemplate"], o: { multiCurrency?: boolean } = {}): BoAccount[] {
  if (template === "none") return [];
  const out: BoAccount[] = [];
  if (template === "eg-cafe")
    out.push(
      acc("1143", "مخزون البن والشاي والمشروبات الساخنة", "Coffee & tea inventory", "asset", "11", { cf: "operating" }),
      acc("4105", "مبيعات المخبوزات والحلويات", "Bakery & dessert sales", "revenue", "4", { group: "sales" }),
      acc("5104", "تكلفة البن والمشروبات الساخنة", "Coffee & tea cost", "expense", "5", { group: "beverage_cost" }),
    );
  if (o.multiCurrency) out.push(acc("1105", "نقدية بالعملات الأجنبية", "Foreign-currency cash", "asset", "11", { cf: "cash" }));
  return out;
}

/** the full chart the template gives, and its problems (validateChart from the back-office) */
export function chartFor(template: RestaurantProfile["chartTemplate"], o: { multiCurrency?: boolean } = {}) {
  const chart = template === "none" ? [] : [...EGYPT_RESTAURANT_COA, ...chartExtrasFor(template, o)];
  return { chart, problems: validateChart(chart) };
}

/** saves the template's extra accounts the restaurant does not have yet; returns the codes added */
export async function applyChartTemplate(db: Db, template: RestaurantProfile["chartTemplate"], o: { multiCurrency?: boolean } = {}): Promise<string[]> {
  const extras = chartExtrasFor(template, o);
  if (!extras.length) return [];
  const { problems } = chartFor(template, o);
  if (problems.length) throw new Error(`chart_invalid:${problems.join(",")}`);
  const boDocs = await db.list("boDocs", { where: { kind: "account" } });
  const have = new Set([...EGYPT_RESTAURANT_COA.map((a) => a.code), ...boDocs.map((d) => d.code)]);
  const added: string[] = [];
  for (const a of extras) {
    if (have.has(a.code)) continue;
    await saveDoc(db, { boDocs }, "account", a.code, a, { action: "chart.template_account", auditData: { template } });
    added.push(a.code);
  }
  return added;
}

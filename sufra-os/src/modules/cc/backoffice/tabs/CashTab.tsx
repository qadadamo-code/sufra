/** الصندوق والنقدية: the blind count by denominations, over/short per cashier, drawers, safe, deposits and petty cash. */
import { useMemo, useState } from "react";
import { Banknote, Calculator, Landmark, PiggyBank, UserRound, Vault } from "lucide-react";
import { Badge, Button, EmptyState, Input, useToast } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import type { DenomCount, Denomination } from "@/data/backOfficeTypes";
import { ExportButton } from "../../ui";
import { blindView, breakdown, closeCount, countTotal, DENOM_LABEL, DENOMINATIONS, dropDue, xz } from "../cash";
import { useBo } from "../live";
import { submitCount } from "../ops";
import { Grid, Kv, Money, Table } from "../ui";

export default function CashTab() {
  const { d, rows, db } = useBo();
  const { toast } = useToast();
  const { drawers: DRAWERS, cashierNames: CASHIER_NAMES, deposits: DEPOSITS, petty: PETTY } = d.set;
  // the open drawer being counted (the one counted on this screen stays shown until «جديد»)
  const [doneId, setDoneId] = useState<string | null>(null);
  const open = DRAWERS.find((s) => s.id === doneId) ?? DRAWERS.find((s) => s.state === "open" || s.state === "counting") ?? null;
  const [count, setCount] = useState<DenomCount>({});
  const [saving, setSaving] = useState(false);
  const [recounted, setRecounted] = useState(false);
  const submitted = !!open && !!doneId && open.id === doneId;
  const tol = { tolerance: d.S<number>("cash.tolerance"), recountAbove: d.S<number>("cash.recountAbove"), recounted };
  const view = open ? blindView({ ...open, counted: submitted ? count : undefined }, d.S<boolean>("cash.blindCount")) : null;
  const result = open && submitted ? closeCount({ ...open, counted: count }, tol) : null;
  const float = breakdown(d.S<number>("cash.floatAmount"));
  const recent = useMemo(() => [...DRAWERS].filter((s) => s.counted).sort((a, b) => b.openedAt.localeCompare(a.openedAt)).slice(0, 12), [DRAWERS]);
  const submit = async () => {
    const row = open && rows.boDrawerSessions.find((r) => r.id === open.id);
    if (!row) return;
    setSaving(true);
    try {
      const r = await submitCount(db, row, rows.boCashMoves.filter((m) => m.sessionId === row.id), count);
      setDoneId(row.id);
      toast({ tone: r.diff === 0 ? "success" : "info", title: "اتسجل العدّ في سجل المراجعة" });
    } catch (e) {
      toast({ tone: "error", title: (e as Error).message === "already_counted" ? "الدرج ده اتعد قبل كده" : (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-5">
      <Grid>
        {!open || !view ? <Section icon={<Calculator />} title="جرد الدرج الأعمى"><EmptyState compact icon={<Calculator />} title="مفيش درج مفتوح" body="الأدراج بتتفتح من نقطة البيع مع بداية الوردية" /></Section> : <>
        <Section icon={<Calculator />} title="جرد الدرج الأعمى" subtitle={`${CASHIER_NAMES[open.cashierId] ?? open.cashierId} — ${open.deviceId}. الكاشير يعد الفئات من غير ما يشوف المتوقع.`}>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {DENOMINATIONS.map((den) => (
              <Input key={den} inputMode="numeric" label={`${DENOM_LABEL[den]} ج`} value={String(count[den] ?? "")} disabled={submitted && !result?.needsRecount}
                onChange={(e) => setCount((c) => ({ ...c, [den as Denomination]: Math.max(0, Number(e.target.value.replace(/\D/g, "")) || 0) }))} />
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <span className="text-[14px]">العدّ: <Money pt={countTotal(count)} className="font-bold" /></span>
            <span className="text-[14px] text-muted">المتوقع: {view.expected === null ? "مخفي لحد ما تسلّم العدّ" : <Money pt={view.expected} />}</span>
            <span className="flex-1" />
            {!submitted && <Button size="sm" loading={saving} onClick={submit} disabled={!countTotal(count)}>سلّم العدّ</Button>}
            {result?.needsRecount && <Button size="sm" variant="secondary" onClick={() => setRecounted(true)}>أعدت العد — اعتمد</Button>}
            {submitted && <Button size="sm" variant="ghost" onClick={() => { setDoneId(null); setRecounted(false); setCount({}); }}>جديد</Button>}
          </div>
          {result && (
            <div className="mt-3 rounded-2xl border border-line p-3">
              <Kv k="المتوقع" v={<Money pt={result.expected} />} />
              <Kv k="الفرق" v={<Money pt={result.diff} sign />} tone={result.diff < 0 ? "danger" : "ok"} />
              <div className="flex flex-wrap gap-2 pt-1">
                <Badge tone={result.verdict === "balanced" ? "ok" : result.verdict === "short" ? "danger" : "warn"}>{{ balanced: "مضبوط", over: "زيادة", short: "عجز" }[result.verdict]}</Badge>
                <Badge tone={result.withinTolerance ? "ok" : "warn"}>{result.withinTolerance ? "في حدود السماحية" : "خارج السماحية"}</Badge>
                {result.needsRecount && <Badge tone="danger">لازم يتعد تاني</Badge>}
              </div>
            </div>
          )}
        </Section>
        <Section icon={<Banknote />} title="حركة الدرج المفتوح (X)">
          {Object.entries(xz(open)).map(([k, v]) => (
            <Kv key={k} k={{ float: "العهدة الافتتاحية", sales: "مبيعات نقدية", refunds: "مرتجعات", drops: "ترحيل للخزينة", payIns: "إيداعات", payOuts: "مصروفات", tipOuts: "إكراميات", expected: "المتوقع", counted: "المعدود" }[k]} v={v === null ? "—" : <Money pt={v as number} />} />
          ))}
          <Kv k="ترحيل مستحق للخزينة" v={<Money pt={dropDue(open, { dropAbove: d.S<number>("cash.dropAbove"), keep: d.S<number>("cash.dropKeep") })} />} />
          <p className="mt-2 text-[12.5px] text-muted">العهدة الافتتاحية المقترحة {(d.S<number>("cash.floatAmount") / 100).toLocaleString("en-US")} ج: {Object.entries(float.count).map(([den, n]) => `${n}×${DENOM_LABEL[Number(den) as Denomination]}`).join(" + ")}</p>
        </Section>
        </>}
      </Grid>

      <Section icon={<UserRound />} title="العجز والزيادة لكل كاشير" subtitle="آخر 10 أيام — مرتبين من الأسوأ"
        action={<ExportButton size="sm" file="عجز-وزيادة-الكاشير" head={["الكاشير", "ورديات", "صافي الفرق", "ورديات عجز", "ورديات زيادة", "أسوأ عجز", "إلغاءات"]} rows={() => d.cashiers.map((c) => [CASHIER_NAMES[c.cashierId] ?? c.cashierId, c.sessions, c.totalDiff / 100, c.shortSessions, c.overSessions, c.worstShort / 100, c.voids])} />}>
        <Table rows={d.cashiers} rowKey={(c) => c.cashierId} cols={[
          { key: "n", head: "الكاشير", cell: (c) => CASHIER_NAMES[c.cashierId] ?? c.cashierId },
          { key: "s", head: "ورديات", num: true, cell: (c) => c.sessions },
          { key: "t", head: "صافي الفرق", num: true, cell: (c) => <Money pt={c.totalDiff} sign /> },
          { key: "sh", head: "عجز / زيادة", num: true, cell: (c) => `${c.shortSessions} / ${c.overSessions}` },
          { key: "w", head: "أسوأ عجز", num: true, cell: (c) => <Money pt={c.worstShort} /> },
          { key: "v", head: "إلغاءات", num: true, cell: (c) => <Badge tone={c.voids > 8 ? "danger" : "neutral"} size="sm">{c.voids}</Badge> },
        ]} />
      </Section>

      <Section title="آخر الأدراج المقفولة">
        <Table rows={recent} rowKey={(s) => s.id} cols={[
          { key: "d", head: "اليوم", cell: (s) => <span className="num">{s.openedAt.slice(0, 10)}</span> },
          { key: "c", head: "الكاشير", cell: (s) => CASHIER_NAMES[s.cashierId] ?? s.cashierId },
          { key: "dev", head: "الجهاز", cell: (s) => <span className="text-muted">{s.deviceId}</span> },
          { key: "e", head: "المتوقع", num: true, cell: (s) => <Money pt={xz(s).expected} /> },
          { key: "n", head: "المعدود", num: true, cell: (s) => <Money pt={xz(s).counted ?? 0} /> },
          { key: "f", head: "الفرق", num: true, cell: (s) => <Money pt={(xz(s).counted ?? 0) - xz(s).expected} sign /> },
        ]} />
      </Section>

      <Grid cols={3}>
        <Section icon={<Vault />} title="الخزينة">
          <Kv k="رصيد الخزينة" v={<Money pt={d.safe} />} />
          <Kv k="حد الخزينة" v={<Money pt={d.S<number>("cash.safeLimit")} />} />
          <p className="text-[12.5px] text-muted">أي حركة فوق {(d.S<number>("cash.witnessAbove") / 100).toLocaleString("en-US")} ج محتاجة شاهد تاني غير اللي بيحرك الفلوس.</p>
        </Section>
        <Section icon={<Landmark />} title="الإيداعات البنكية">
          {DEPOSITS.map((x) => (
            <Kv key={x.id} k={<span><span className="num">{x.slip}</span> <span className="text-muted">{x.preparedAt.slice(0, 10)}</span></span>} v={<span className="flex items-center gap-2"><Money pt={x.amount} /><Badge size="sm" tone={x.state === "banked" ? "ok" : d.lateDeposits.some((l) => l.id === x.id) ? "danger" : "warn"}>{{ prepared: "جاهز", in_transit: "في الطريق", banked: "اتودع", mismatch: "مختلف" }[x.state]}</Badge></span>} />
          ))}
        </Section>
        <Section icon={<PiggyBank />} title="صندوق النثرية">
          <Kv k="السقف" v={<Money pt={PETTY.limit} />} />
          <Kv k="المصروف" v={<Money pt={d.petty.spent} />} />
          <Kv k="بدون فاتورة" v={<Money pt={d.petty.unsupported} />} tone={d.petty.unsupported ? "danger" : undefined} />
          <Kv k="الفرق عن المتوقع" v={<Money pt={d.petty.diff} />} />
          <Kv k="مبلغ التعويض" v={<Money pt={d.petty.replenish} />} />
        </Section>
      </Grid>
    </div>
  );
}

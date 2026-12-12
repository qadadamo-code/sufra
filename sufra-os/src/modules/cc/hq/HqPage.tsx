/** برج المراقبة: every branch live on one screen, alerts and anomalies, comparison, league, health, policy push, staffing. */
import { useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, Gauge, History, Megaphone, Radar, Scale, Trophy, Users } from "lucide-react";
import { Badge, Button, EmptyState, Input, KpiStrip, Segmented, Select, Sheet, Switch, Table, useToast, type KpiItem } from "@/ui";
import { PageHeader } from "@/shell/PageHeader";
import { useLive } from "@/data/hooks";
import type { BranchRole, PolicyPush, RuleKey, RuleValue } from "@/data/branchTypes";
import { major } from "@/lib/money";
import { AreaGate } from "../useAccess";
import { Meter, Panel } from "../branches/bits";
import { ackPolicy, addDoc, putDoc, removeDoc } from "../branches/docs";
import { overrideNotices, prunable } from "../branches/governance";
import { liveBoard, type LiveRows } from "../branches/live";
import { addDays, hm } from "../branches/geo";
import { LEAGUE_METRICS, ackStatus, alerts, applyPolicy, compare, healthScore, league, totals, type LeagueMetric } from "../branches/hq";
import { RULES, ruleValue } from "../branches/rules";
import { anomalyAlert, detectAnomalies, forecastCovers, staffingGaps, staffingPlan, staffingSummary } from "../branches/smart";
import { roleAt, roleLabel } from "../branches/staff";
import { useBranches, pct } from "../branches/useBranches";

export default function HqPage() {
  return (
    <div className="grid gap-5">
      <PageHeader icon={<Radar />} title="برج المراقبة" />
      <AreaGate id="hq.tower">
        <Tower />
      </AreaGate>
    </div>
  );
}

function Tower() {
  const { state, outlets, name, money, rulesOf, today, db, orgId, perm, staff, loc } = useBranches();
  const { toast } = useToast();
  const s = state.settings;
  const [metric, setMetric] = useState<LeagueMetric>(s.hq.leagueMetric);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [planBranch, setPlanBranch] = useState(outlets[0]?.id ?? "");
  const rota = useLive("rotaShifts", { where: { date: today } }).data;
  const ids = outlets.map((b) => b.id);
  // «تحديث البرج كل (ثانية)»: the clock-driven figures (late tickets, who is due on shift) recompute on this beat and
  // the rows are re-read; the rows also stream in live between beats
  const [tick, setTick] = useState(() => Date.now());
  const since = `${addDays(today, -1)}T00:00:00.000Z`;
  const q = {
    checks: useLive("checks", { gte: { openedAt: since } }),
    orders: useLive("orders", { gte: { openedAt: since } }),
    items: useLive("orderItems", { gte: { updatedAt: since } }),
    tables: useLive("tables"),
    payments: useLive("payments", { gte: { createdAt: since } }),
    shifts: useLive("shifts", { where: { status: "open" } }),
    moves: useLive("cashMovements", { gte: { createdAt: since } }),
    punches: useLive("attendancePunches", { gte: { at: since } }),
    rotaY: useLive("rotaShifts", { where: { date: addDays(today, -1) } }),
  };
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      setTick(Date.now());
      for (const l of Object.values(q)) l.refresh();
    }, Math.max(5, s.hq.refreshSec) * 1000);
    return () => clearInterval(t);
  }, [s.hq.refreshSec]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows: LiveRows = {
    checks: q.checks.data, orders: q.orders.data, items: q.items.data, tables: q.tables.data, payments: q.payments.data, shifts: q.shifts.data, cashMoves: q.moves.data,
    rota: [...rota, ...q.rotaY.data], punches: q.punches.data,
    waiting: Object.fromEntries(ids.map((id) => [id, state.waitlist.filter((w) => w.branchId === id && (w.data.status === "waiting" || w.data.status === "notified")).length])),
  };
  const board = liveBoard(ids, rows, state.live, { now: tick, tz: s.org.timezone, kitchenLateMin: s.hq.kitchenLateMin });
  const live = board.filter((l) => l.source !== "none");
  const notices = overrideNotices(state.rows.filter((d) => d.kind === "rules").map((d) => ({ ...d, data: d.data as never })), s, new Date(tick - 86_400_000).toISOString());
  const old = perm("branches.lock") ? prunable(state.rows, s.rules.keepHistoryDays, today) : [];
  const [pruning, setPruning] = useState(false);
  const prune = async () => {
    setPruning(true);
    try {
      for (const id of old) await removeDoc(db, id, "branches.history.prune");
      toast({ title: `اتمسح ${old.length} سجل أقدم من ${s.rules.keepHistoryDays} يوم`, tone: "success" });
    } finally {
      setPruning(false);
    }
  };
  const tot = totals(live);
  const yesterday = addDays(today, -1);
  const anomalies = useMemo(() => detectAnomalies(state.dayStats, yesterday, s.hq.anomalyZ), [state.dayStats, yesterday, s.hq.anomalyZ]);
  const all = useMemo(
    () => [...alerts(live, s, (id) => ruleValue<number>(rulesOf(id), "cash.drawerMax"), name), ...anomalies.map((a) => anomalyAlert(a, name(a.branchId)))],
    [live, s, rulesOf, name, anomalies],
  );
  const cmp = useMemo(() => compare(state.dayStats, ids, today, s.hq.compareDays), [state.dayStats, ids.join(), today, s.hq.compareDays]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = Date.now();
  const health = cmp.map((c) => {
    const unacked = state.policies.filter((p) => ackStatus(p.data, ids, s, now).missing.includes(c.branchId)).length;
    const ignored = [...rulesOf(c.branchId).values()].filter((r) => r.ignoredOverride).length;
    return healthScore(c, s, s.hall.turnTargetMin, { alerts: all.filter((a) => a.branchId === c.branchId && a.severity !== "info").length, unacked, ignored });
  });
  const leagueRows = league(cmp.map((c) => ({ branchId: c.branchId, c, h: health.find((h) => h.branchId === c.branchId)! })), (r) => (metric === "health" ? r.h.score : metric === "labourBp" ? r.c.now.labourBp : metric === "avgCheck" ? r.c.now.avgCheck : metric === "covers" ? r.c.now.covers : r.c.now.sales), LEAGUE_METRICS.find((m) => m.id === metric)?.lowerIsBetter);

  // staffing: today's forecast covers against today's roster
  const forecast = forecastCovers(state.dayStats, planBranch, today);
  const plan = staffingPlan(forecast);
  const assignments = state.assignments.map((a) => a.data);
  const planned = (role: BranchRole, hour: number) =>
    rota.filter((r) => r.branchId === planBranch && r.membershipId && roleAt(r.membershipId, planBranch, assignments, today) === role && covers(r.start, r.end, hour)).length;
  const summary = staffingSummary(staffingGaps(plan, planned), plan).filter((x) => x.short || x.over);

  const kpis: KpiItem[] = [
    { key: "sales", label: "مبيعات النهارده", value: money(tot.sales) },
    { key: "covers", label: "الضيوف", value: String(tot.covers) },
    { key: "check", label: "متوسط الفرد", value: money(tot.avgCheck) },
    { key: "occ", label: "الترابيزات المشغولة", value: `${tot.openTables}/${tot.tables}`, hint: pct(tot.occupancyBp) },
    { key: "late", label: "طلبات متأخرة", value: String(tot.kitchenLate) },
    { key: "staff", label: "الموظفين", value: `${tot.staffOnShift}/${tot.staffPlanned}` },
  ];

  const ack = async (pid: string, p: PolicyPush, branchId: string) => {
    await ackPolicy(db, pid, p, branchId, staff?.id ?? "");
    toast({ title: "اتأكد استلام السياسة", tone: "success" });
  };
  const push = async (p: PolicyPush) => {
    const before = state.layers.map((l) => l.data);
    const after = applyPolicy(p, before, orgId, ids);
    for (const l of after) {
      const row = state.layers.find((r) => r.data.scope === l.scope && r.data.scopeId === l.scopeId && (r.data.effectiveFrom ?? null) === (l.effectiveFrom ?? null));
      if (row && JSON.stringify(row.data) === JSON.stringify(l)) continue;
      await putDoc(db, { kind: "rules", code: `rules:${l.scope}:${l.scopeId}:now`, name: l.note || l.scope, branchId: l.scope === "branch" ? l.scopeId : null, data: l }, row?.id ?? null, "hq.policy.apply");
    }
    const number = `POL-${String(state.policies.length + 1).padStart(4, "0")}`;
    await addDoc(db, { kind: "policy", code: number, name: p.title, branchId: null, status: "pushed", data: { ...p, pushedAt: new Date().toISOString() } }, "hq.policy.push");
    setPolicyOpen(false);
    toast({ title: "اتنشرت السياسة على الفروع", tone: "success" });
  };

  if (!outlets.length) return <EmptyState icon={<Radar />} title="مفيش فروع لسه" />;
  return (
    <>
      <KpiStrip items={kpis} />
      <div className="grid gap-5 xl:grid-cols-[2fr_1fr]">
        <Panel title="الفروع دلوقتي" subtitle={`من الكاشير والمطبخ والصالة · بيتحدث كل ${s.hq.refreshSec} ثانية`} icon={<Activity />}>
          <ul className="grid gap-3 sm:grid-cols-2">
            {outlets.map((b) => {
              const l = live.find((x) => x.branchId === b.id);
              const src = board.find((x) => x.branchId === b.id)?.source;
              const h = health.find((x) => x.branchId === b.id);
              const n = all.filter((a) => a.branchId === b.id && a.severity !== "info").length;
              return (
                <li key={b.id} className="rounded-2xl border border-line p-4">
                  <div className="flex items-center gap-2">
                    <b className="flex-1 truncate">{name(b.id)}</b>
                    {h ? <Badge size="sm" tone={h.grade === "A" ? "ok" : h.grade === "B" ? "primary" : h.grade === "C" ? "warn" : "danger"}>{h.score} · {h.grade}</Badge> : null}
                    {n ? <Badge size="sm" tone="danger">{n} تنبيه</Badge> : null}
                    {src === "snapshot" ? <Badge size="sm" tone="neutral">آخر لقطة</Badge> : null}
                  </div>
                  {l ? (
                    <dl className="mt-2 grid grid-cols-3 gap-2 text-[12.5px]">
                      <Stat k="المبيعات" v={money(l.sales)} />
                      <Stat k="الضيوف" v={l.covers} />
                      <Stat k="الترابيزات" v={`${l.openTables}/${l.tables}`} />
                      <Stat k="متأخر" v={l.kitchenLate} />
                      <Stat k="الموظفين" v={`${l.staffOnShift}/${l.staffPlanned}`} />
                      <Stat k="منتظرين" v={l.waiting} />
                    </dl>
                  ) : (
                    <p className="mt-2 text-[12.5px] text-muted">مفيش بيانات حية من الفرع ده دلوقتي</p>
                  )}
                </li>
              );
            })}
          </ul>
        </Panel>
        <Panel title="التنبيهات" subtitle={`${all.length} تنبيه · منها ${anomalies.length} حاجة غريبة امبارح`} icon={<AlertTriangle />}>
          {all.length ? (
            <ul className="grid gap-2">
              {all.map((a) => (
                <li key={a.id} className={a.severity === "danger" ? "rounded-xl bg-danger-soft p-2.5 text-[13px]" : a.severity === "warn" ? "rounded-xl bg-warn-soft p-2.5 text-[13px]" : "rounded-xl bg-surface-2 p-2.5 text-[13px]"}>
                  {a.kind === "anomaly" ? <Badge size="sm" tone="info" className="me-1">ذكي</Badge> : null}
                  {loc(a.message)}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState compact icon={<AlertTriangle />} title="كله تمام" />
          )}
        </Panel>
      </div>

      {notices.length || old.length ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {notices.length ? (
            <Panel title="تعديلات الفروع على القواعد" subtitle={s.rules.notifyOnOverride ? "آخر 24 ساعة، والطلبات المستنية موافقتك" : "الطلبات المستنية موافقتك"} icon={<Scale />} action={<a className="text-[13px] font-semibold text-primary" href={`${import.meta.env.BASE_URL.replace(/\/$/, "")}/branches/rules`}>افتح القواعد</a>}>
              <ul className="grid gap-2 text-[13px]">
                {notices.map((n) => (
                  <li key={n.id} className={n.pending ? "rounded-xl bg-info-soft p-2.5" : "rounded-xl bg-surface-2 p-2.5"}>
                    {n.pending ? <Badge size="sm" tone="info" className="me-1">مستني موافقة</Badge> : null}
                    <b>{name(n.branchId)}</b>{n.by ? ` (${n.by})` : ""}: {n.keys.map((k) => RULES.find((r) => r.key === k)?.label.ar ?? k).join("، ")}
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
          {old.length ? (
            <Panel title="سجل قديم" subtitle={`${old.length} سجل تشغيل أقدم من ${s.rules.keepHistoryDays} يوم (الإعدادات ← الاحتفاظ بالسجل)`} icon={<History />}>
              <p className="mb-3 text-[13px] text-muted">إحصائيات الأيام ولقطات البرج وحالات الترابيزات وقائمة الانتظار المقفولة والطلبات اللي اتقفلت. التحويلات والسلف والسياسات مش بتتمسح.</p>
              <Button size="sm" variant="secondary" loading={pruning} onClick={prune}>امسح السجل القديم</Button>
            </Panel>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="ترتيب الفروع" subtitle={`آخر ${s.hq.compareDays} يوم`} icon={<Trophy />} action={<Select size="sm" aria-label="ترتيب حسب" value={metric} onChange={(e) => setMetric(e.target.value as LeagueMetric)} options={LEAGUE_METRICS.map((m) => ({ value: m.id, label: loc(m.label) }))} />}>
          <ol className="grid gap-2">
            {leagueRows.map((r) => (
              <li key={r.branchId} className="flex items-center gap-3">
                <span className="num grid size-7 place-items-center rounded-full bg-surface-2 font-bold">{r.rank}</span>
                <span className="flex-1">{name(r.branchId)}</span>
                <span className="num font-semibold">{metric === "sales" || metric === "avgCheck" ? money(r.value) : metric === "labourBp" ? pct(r.value) : r.value}</span>
              </li>
            ))}
          </ol>
        </Panel>
        <Panel title="صحة الفروع" subtitle="مبيعات، خدمة، تكلفة، جودة، التزام" icon={<Gauge />}>
          <ul className="grid gap-3">
            {health.map((h) => (
              <li key={h.branchId} className="grid gap-1">
                <div className="flex justify-between text-[13.5px]"><span>{name(h.branchId)}</span><span className="num font-bold">{h.score}</span></div>
                <Meter value={h.score} tone={h.score >= 85 ? "ok" : h.score >= 70 ? "primary" : h.score >= 55 ? "warn" : "danger"} />
                <p className="num text-[11.5px] text-muted">مبيعات {h.parts.sales} · خدمة {h.parts.service} · تكلفة {h.parts.cost} · جودة {h.parts.quality} · التزام {h.parts.compliance}</p>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <Panel title="مقارنة الفروع" subtitle={`آخر ${s.hq.compareDays} يوم مقابل اللي قبلهم`}>
        <Table
          rows={cmp}
          rowKey={(r) => r.branchId}
          columns={[
            { key: "b", header: "الفرع", cell: (r) => name(r.branchId) },
            { key: "s", header: "المبيعات", align: "end", cell: (r) => <span className="num">{money(r.now.sales)}</span> },
            { key: "d", header: "التغيير", align: "end", cell: (r) => (r.salesDeltaBp === null ? "—" : <span className={r.salesDeltaBp < 0 ? "num text-danger" : "num text-ok"}>{r.salesDeltaBp > 0 ? "+" : ""}{pct(r.salesDeltaBp)}</span>) },
            { key: "c", header: "الضيوف", align: "end", cell: (r) => <span className="num">{r.now.covers}</span> },
            { key: "a", header: "متوسط الفرد", align: "end", hideOnMobile: true, cell: (r) => <span className="num">{money(r.now.avgCheck)}</span> },
            { key: "l", header: "عمالة", align: "end", hideOnMobile: true, cell: (r) => <span className="num">{pct(r.now.labourBp)}</span> },
            { key: "f", header: "خامات", align: "end", hideOnMobile: true, cell: (r) => <span className="num">{pct(r.now.foodBp)}</span> },
            { key: "v", header: "إلغاء", align: "end", hideOnMobile: true, cell: (r) => <span className="num">{pct(r.now.voidBp)}</span> },
            { key: "t", header: "القعدة", align: "end", hideOnMobile: true, cell: (r) => <span className="num">{r.now.avgTurnMin}′</span> },
            { key: "r", header: "التقييم", align: "end", cell: (r) => <span className="num">{(r.now.rating / 10).toFixed(1)}★</span> },
          ]}
        />
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="السياسات المنشورة" subtitle={s.rules.pushRequiresAck ? `الفرع يأكد خلال ${s.rules.ackDeadlineHours} ساعة` : "من غير تأكيد"} icon={<Megaphone />} action={perm("branches.lock") ? <Button size="sm" onClick={() => setPolicyOpen(true)}>سياسة جديدة</Button> : null}>
          <ul className="grid gap-3">
            {state.policies.map((p) => {
              const a = ackStatus(p.data, ids, s, now);
              const mine = a.missing.filter((id) => staff?.role === "owner" || staff?.role === "admin" || (staff?.role === "manager" && (!staff.branchIds.length || staff.branchIds.includes(id))));
              return (
                <li key={p.id} className="rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <b>{p.data.title}</b>
                    {p.data.lock ? <Badge size="sm" tone="warn">مقفولة</Badge> : null}
                    <Badge size="sm" tone={a.overdue ? "danger" : a.missing.length ? "warn" : "ok"}>{a.acked}/{a.targets} أكدوا</Badge>
                  </div>
                  <p className="text-[12.5px] text-muted">{Object.keys(p.data.values).map((k) => loc(RULES.find((r) => r.key === k)!.label)).join("، ")}</p>
                  {mine.length ? <div className="mt-2 flex flex-wrap gap-2">{mine.map((id) => <Button key={id} size="sm" variant="soft" onClick={() => ack(p.id, p.data, id)}>تأكيد استلام {name(id)}</Button>)}</div> : null}
                </li>
              );
            })}
          </ul>
        </Panel>
        <Panel title="اقتراح الموظفين النهارده" subtitle={`متوقع ${forecast} ضيف · مقابل جدول الورديات`} icon={<Users />} action={<Select size="sm" aria-label="الفرع" value={planBranch} onChange={(e) => setPlanBranch(e.target.value)} options={outlets.map((b) => ({ value: b.id, label: name(b.id) }))} />}>
          {summary.length ? (
            <ul className="grid gap-2 text-[13.5px]">
              {summary.map((x) => (
                <li key={x.role} className="flex flex-wrap items-center gap-2">
                  <b className="w-20">{roleLabel(x.role).ar}</b>
                  {x.short ? <Badge size="sm" tone="danger">ناقص {x.short} {x.hours.length ? `(${x.hours.slice(0, 4).map((h) => `${h}:00`).join("، ")})` : ""}</Badge> : null}
                  {x.over ? <Badge size="sm" tone="info">زيادة {x.over}</Badge> : null}
                  <span className="text-muted">الذروة محتاجة {x.peakNeed}</span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState compact icon={<Users />} title="الجدول مظبوط على التوقع" />
          )}
        </Panel>
      </div>
      {policyOpen ? <PolicySheet onClose={() => setPolicyOpen(false)} onPush={push} /> : null}
    </>
  );
}

const covers = (start: string, end: string, hour: number) => {
  const s = hm(start);
  const e = hm(end) <= s ? hm(end) + 1440 : hm(end);
  const m = (hour < 6 ? hour + 24 : hour) * 60;
  return m >= s && m < e;
};

function Stat({ k, v }: { k: string; v: string | number }) {
  return (
    <div>
      <dt className="text-muted">{k}</dt>
      <dd className="num font-semibold">{v}</dd>
    </div>
  );
}

function PolicySheet({ onClose, onPush }: { onClose: () => void; onPush: (p: PolicyPush) => Promise<void> }) {
  const { outlets, name, loc } = useBranches();
  const [title, setTitle] = useState("");
  const [key, setKey] = useState<RuleKey>("discount.maxBp");
  const [raw, setRaw] = useState("");
  const [lock, setLock] = useState(true);
  const [targets, setTargets] = useState<string[]>([]);
  const def = RULES.find((r) => r.key === key)!;
  const value = (): RuleValue => (def.type === "bool" ? raw === "1" : def.type === "list" ? raw.split(/[,،]/).map((x) => x.trim()).filter(Boolean) : def.type === "enum" ? raw : def.type === "bp" ? Math.round(Number(raw) * 100) : def.type === "money" ? major(raw || "0") : Number(raw));
  return (
    <Sheet open onClose={onClose} title="نشر سياسة على الفروع" footer={<Button disabled={!title.trim() || raw === ""} onClick={() => onPush({ title, values: { [key]: value() }, lock, branchIds: targets, note: "", pushedAt: null, acks: {} })}>انشر</Button>}>
      <div className="grid gap-3">
        <Input label="عنوان السياسة" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="خصم أقصى ١٠٪ في رمضان" />
        <Select label="القاعدة" value={key} onChange={(e) => { setKey(e.target.value as RuleKey); setRaw(""); }} options={RULES.map((r) => ({ value: r.key, label: loc(r.label) }))} />
        {def.type === "bool" ? (
          <Segmented label="القيمة" value={raw || "0"} onChange={setRaw} options={[{ value: "1", label: "أيوه" }, { value: "0", label: "لأ" }]} />
        ) : def.type === "enum" ? (
          <Select label="القيمة" value={raw} onChange={(e) => setRaw(e.target.value)} options={[{ value: "", label: "—" }, ...(def.options ?? []).map((o) => ({ value: o, label: o }))]} />
        ) : (
          <Input label={`القيمة${def.type === "bp" ? " (٪)" : def.type === "money" ? " (جنيه)" : ""}`} value={raw} onChange={(e) => setRaw(e.target.value)} />
        )}
        <Switch label="اقفلها على الفروع" description="الفروع مش هتقدر تغيّرها، وأي تعديل عندهم يتشال" checked={lock} onChange={setLock} />
        <fieldset className="grid gap-1">
          <legend className="text-[13px] font-semibold">الفروع (من غير اختيار = كل الفروع)</legend>
          {outlets.map((b) => <Switch key={b.id} label={name(b.id)} checked={targets.includes(b.id)} onChange={(v) => setTargets(v ? [...targets, b.id] : targets.filter((x) => x !== b.id))} />)}
        </fieldset>
      </div>
    </Sheet>
  );
}

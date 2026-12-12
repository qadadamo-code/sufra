/**
 * إدارة الصالة: the nine table states with timers and alerts, merge / move / split, the walk-in waitlist with honest
 * quotes and the SMS / WhatsApp slot, seating suggestions, balanced waiter sections, hall KPIs and layout checks.
 */
import { useMemo, useState } from "react";
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter, AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, Armchair, BarChart3, Clock, Grid3x3, ListOrdered, MessageCircle, Plus, Shuffle, Sparkles, Undo2, UserPlus, Users } from "lucide-react";
import { Badge, Button, EmptyState, Input, KpiStrip, Segmented, Select, Sheet, Switch, useToast, type KpiItem } from "@/ui";
import { PageHeader } from "@/shell/PageHeader";
import { ViewBranchPicker } from "@/shell/ViewBranchPicker";
import type { DiningTable } from "@/data/types";
import type { HallState, HallTable, TableTag, WaitlistEntry } from "@/data/branchTypes";
import { useFloorData } from "@/modules/floor/useFloor";
import { AreaGate, useArea } from "../useAccess";
import { Panel } from "../branches/bits";
import { addDoc, patchDoc, putDoc } from "../branches/docs";
import { hoursFor, openMinutes, tableSeats } from "../branches/org";
import { useBranches, pct } from "../branches/useBranches";
import {
  HALL_STATES, OCCUPIED, align, autoNumber, balanceSections, canMerge, canMove, canMoveParty, canWaitMove, crowded, deriveState, distribute, hallKpis, isNoShow, minutesIn, nextStates, notifyLink, quoteWait,
  readyMessage, seatSuggestions, snap, splitPlan, stateAlerts, stateInfo, toTableStatus, turnMinutes, waiterLoads, type SeatOption,
} from "./hall";

const TAGS: { id: TableTag; ar: string }[] = [
  { id: "window", ar: "جنب الشباك" },
  { id: "quiet", ar: "هادية" },
  { id: "booth", ar: "كنبة" },
  { id: "kids", ar: "أطفال" },
  { id: "accessible", ar: "كرسي متحرك" },
  { id: "outdoor", ar: "برّه" },
  { id: "vip", ar: "VIP" },
];

export default function HallPage() {
  return (
    <div className="grid gap-5">
      <PageHeader icon={<Armchair />} title="إدارة الصالة" actions={<ViewBranchPicker />} />
      <AreaGate id="hall.board">
        <Hall />
      </AreaGate>
    </div>
  );
}

function Hall() {
  const f = useFloorData();
  const { state, db, staff, money, today, profileOf, loc } = useBranches();
  const area = useArea();
  const { toast } = useToast();
  const s = state.settings;
  const [view, setView] = useState<"board" | "waitlist" | "sections" | "kpis" | "layout">("board");
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [zone, setZone] = useState("");
  const role = staff?.role ?? null;
  const canEdit = area.edit;
  const now = f.now;
  const branchId = f.branch?.id ?? "";
  const memberName = (id: string | null | undefined) => (id ? (f.members.find((m) => m.id === id)?.name ?? "—") : "—");
  const waiters = f.members.filter((m) => m.role === "waiter" && (!m.branchIds.length || m.branchIds.includes(branchId)));

  // the hall view of every table: its nine-state status, timers and party
  const tables: HallTable[] = useMemo(() => {
    const marks = new Map(state.marks.map((m) => [m.tableId, m]));
    return f.tables.map((t) => {
      const check = f.checks.find((c) => c.tableIds.includes(t.id)) ?? null;
      const orders = f.orders.filter((o) => o.tableIds.includes(t.id));
      const allServed = orders.length > 0 && orders.every((o) => o.status === "served");
      const st = deriveState(t, check, allServed, marks.get(t.id) ?? null);
      const seats = tableSeats(t);
      return {
        id: t.id, label: t.label, seats, minSeats: Math.max(1, Math.floor(seats / 3)), zoneId: t.zoneId, sectionId: null, waiterId: t.waiterId ?? null, state: st,
        since: Date.parse(marks.get(t.id)?.at ?? t.statusSince ?? new Date(now).toISOString()), seatedAt: check ? Date.parse(check.openedAt) : null, party: check?.guests ?? 0, total: check?.total ?? 0,
        tags: [], x: t.x, y: t.y, w: t.w, h: t.h,
      };
    });
  }, [f.tables, f.checks, f.orders, state.marks, now]);
  const byId = new Map(tables.map((t) => [t.id, t]));
  const alerts = stateAlerts(tables, s, now);
  const waitlist = state.waitlist.filter((w) => w.branchId === branchId && (w.data.status === "waiting" || w.data.status === "notified"));

  /** move a table to a hall state: the table row keeps the 7 stored states, the mark keeps eating / paid and who did it */
  const setState = async (t: HallTable, to: HallState, force = false) => {
    if (!force && !canMove(t.state, to, role)) return toast({ title: "الحركة دي مش من صلاحيتك", tone: "warn" });
    const at = new Date().toISOString();
    const final: HallState = to === "paid" && s.hall.autoDirtyOnPaid && t.party === 0 ? "dirty" : to;
    await db.update("tables", t.id, { status: toTableStatus(final), statusSince: at } as Partial<DiningTable>);
    await putDoc(db, { kind: "table-state", code: `ts:${t.id}`, name: t.label, branchId, status: final, data: { tableId: t.id, state: final, at, by: staff?.id ?? null } }, null, `hall.state.${final}`);
  };
  const moveParty = async (fromId: string, toId: string) => {
    const a = byId.get(fromId)!;
    const b = byId.get(toId)!;
    const v = canMoveParty(a, b);
    if (!v.ok) return toast({ title: loc(v.reason), tone: "warn" });
    const check = f.checks.find((c) => c.tableIds.includes(fromId));
    if (check) await db.update("checks", check.id, { tableIds: check.tableIds.map((x) => (x === fromId ? toId : x)) });
    await setState(b, a.state, true);
    await setState(a, "dirty", true);
    await db.audit("hall.move", "tables", fromId, { to: toId });
    setPicked([]);
    toast({ title: `اتنقلوا من ${a.label} لـ ${b.label}`, tone: "success" });
  };
  const merge = async (ids: string[]) => {
    const ts = ids.map((id) => byId.get(id)!);
    const v = canMerge(ts, s);
    if (!v.ok) return toast({ title: loc(v.reason), tone: "warn" });
    const primary = ts.find((t) => OCCUPIED.includes(t.state)) ?? ts[0];
    const check = f.checks.find((c) => c.tableIds.includes(primary.id));
    if (check) await db.update("checks", check.id, { tableIds: [primary.id, ...ts.filter((t) => t.id !== primary.id).map((t) => t.id)] });
    for (const t of ts) if (t.id !== primary.id) await setState(t, primary.state === "free" ? "seated" : primary.state, true);
    await db.audit("hall.merge", "tables", primary.id, { tables: ids });
    setPicked([]);
    toast({ title: `اتدمجت ${ts.map((t) => t.label).join(" + ")}`, tone: "success" });
  };
  const split = async (primaryId: string) => {
    const check = f.checks.find((c) => c.tableIds.includes(primaryId));
    if (!check || check.tableIds.length < 2) return;
    const ts = check.tableIds.map((id) => byId.get(id)).filter((x): x is HallTable => !!x);
    for (const p of splitPlan(ts, primaryId, check.tableIds)) await setState(byId.get(p.tableId)!, p.state, true);
    await db.update("checks", check.id, { tableIds: [primaryId] });
    await db.audit("hall.split", "tables", primaryId, { tables: check.tableIds });
  };

  const totalSeats = tables.reduce((a, t) => a + t.seats, 0);
  const prof = profileOf(branchId)?.data;
  const openHours = prof ? Math.max(1, openMinutes(hoursFor(prof, today, state.settings.org.ramadanAuto).intervals) / 60) : 12;
  const kpi = hallKpis(
    f.paidToday.filter((c) => c.closedAt).map((c) => ({ tableId: c.tableIds[0] ?? "", waiterId: byId.get(c.tableIds[0] ?? "")?.waiterId ?? null, seats: byId.get(c.tableIds[0] ?? "")?.seats ?? 0, party: c.guests, seatedAt: Date.parse(c.openedAt), leftAt: Date.parse(c.closedAt!), total: c.total })),
    totalSeats,
    openHours,
  );
  const occupied = tables.filter((t) => OCCUPIED.includes(t.state));
  const kpis: KpiItem[] = [
    { key: "occ", label: "مشغول", value: `${occupied.length}/${tables.length}`, hint: `${occupied.reduce((a, t) => a + t.party, 0)} ضيف` },
    { key: "turn", label: "متوسط القعدة", value: `${kpi.avgTurnMin}′`, hint: `الهدف ${s.hall.turnTargetMin}′` },
    { key: "covers", label: "ضيوف النهارده", value: String(kpi.covers) },
    { key: "revpash", label: "الإيراد لكل كرسي/ساعة", value: money(kpi.revPash), hint: `استغلال الكراسي ${pct(kpi.seatUseBp)}` },
    { key: "wait", label: "منتظرين", value: String(waitlist.length), tone: waitlist.length ? "warn" : undefined },
    { key: "alerts", label: "تنبيهات", value: String(alerts.length), tone: alerts.length ? "danger" : undefined },
  ];

  if (!f.branch) return <EmptyState icon={<Armchair />} title="اختار فرع" />;
  if (!tables.length) return <EmptyState icon={<Armchair />} title="مفيش ترابيزات في الفرع ده" body="صمم الصالة من الصالة ← تصميم الأول." />;
  return (
    <>
      <KpiStrip items={kpis} />
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="العرض" value={view} onChange={setView} options={[{ value: "board", label: "الترابيزات" }, { value: "waitlist", label: "قائمة الانتظار", badge: waitlist.length || undefined }, { value: "sections", label: "الأقسام" }, { value: "kpis", label: "المؤشرات" }, { value: "layout", label: "فحص التصميم" }]} />
        {view === "board" && picked.length ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] text-muted">اخترت {picked.map((id) => byId.get(id)?.label).join("، ")}</span>
            {picked.length === 2 ? <Button size="sm" variant="soft" icon={<Shuffle />} onClick={() => moveParty(picked[0], picked[1])}>انقل من {byId.get(picked[0])?.label} لـ {byId.get(picked[1])?.label}</Button> : null}
            {picked.length >= 2 ? <Button size="sm" variant="soft" onClick={() => merge(picked)}>ادمج</Button> : null}
            <Button size="sm" variant="ghost" onClick={() => setPicked([])}>إلغاء</Button>
          </div>
        ) : null}
      </div>

      {view === "board" ? (
        <>
          {alerts.length ? (
            <div className="flex flex-wrap gap-2" role="status">
              {alerts.slice(0, 8).map((a) => (
                <Badge key={`${a.tableId}${a.kind}`} tone={a.severity === "danger" ? "danger" : "warn"} icon={<Clock />}>
                  {a.label}: {a.kind === "turn" ? `قاعدين ${a.minutes}′` : `${stateInfo(a.state).label.ar} من ${a.minutes}′`}
                </Badge>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-1.5 text-[12px]">{HALL_STATES.map((h) => <Badge key={h.id} size="sm" tone={h.tone}>{h.label.ar} {tables.filter((t) => t.state === h.id).length}</Badge>)}</div>
          {f.zones.map((z) => {
            const ts = tables.filter((t) => t.zoneId === z.id);
            if (!ts.length) return null;
            return (
              <Panel key={z.id} title={loc(z.name)} subtitle={`${ts.length} ترابيزة · ${ts.reduce((a, t) => a + t.seats, 0)} كرسي`}>
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                  {ts.map((t) => {
                    const info = stateInfo(t.state);
                    const al = alerts.find((a) => a.tableId === t.id);
                    const on = picked.includes(t.id);
                    return (
                      <li key={t.id}>
                        <button
                          type="button"
                          onClick={() => setOpen(t.id)}
                          onContextMenu={(e) => { e.preventDefault(); setPicked(on ? picked.filter((x) => x !== t.id) : [...picked, t.id]); }}
                          aria-pressed={on}
                          className={`w-full rounded-2xl border p-3 text-start transition-colors ${on ? "border-primary bg-primary-soft" : al?.severity === "danger" ? "border-danger" : "border-line"} hover:bg-surface-2`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <b className="num text-[17px]">{t.label}</b>
                            <span className="num text-[11.5px] text-muted">{t.party ? `${t.party}/` : ""}{t.seats}</span>
                          </div>
                          <Badge size="sm" tone={info.tone} className="mt-1">{info.label.ar}</Badge>
                          <p className="num mt-1 text-[11.5px] text-muted">{minutesIn(t, now)}′{t.seatedAt ? ` · قعدة ${turnMinutes(t, now)}′` : ""}</p>
                          <p className="truncate text-[11.5px] text-muted">{memberName(t.waiterId)}</p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </Panel>
            );
          })}
          <p className="text-[12px] text-muted">اضغط على الترابيزة لتغيير حالتها. للدمج أو النقل: اختار الترابيزات من جوه الترابيزة («اختار للدمج/النقل»).</p>
        </>
      ) : null}

      {view === "waitlist" ? <Waitlist tables={tables} branchId={branchId} canEdit={canEdit} staff={waiters.map((m) => ({ id: m.id, name: m.name }))} onSeat={async (opt, entryId, entry) => {
        for (const id of opt.tableIds) await setState(byId.get(id)!, "seated", true);
        await patchDoc(db, entryId, { status: "seated", data: { ...entry, status: "seated", tableIds: opt.tableIds } }, "hall.waitlist.seat");
        toast({ title: `${entry.name} على ${opt.labels.join(" + ")}`, tone: "success" });
      }} /> : null}

      {view === "sections" ? (
        <Panel title="أقسام الويترية" subtitle={`أقصى ${s.hall.maxCoversPerWaiter} ضيف للويتر`} icon={<Users />} action={canEdit && waiters.length ? <Button size="sm" variant="soft" onClick={async () => {
          const plan = balanceSections(tables, waiters.map((w) => w.id));
          for (const [w, ids] of Object.entries(plan)) for (const id of ids) if (byId.get(id)?.waiterId !== w) await db.update("tables", id, { waiterId: w } as Partial<DiningTable>);
          await db.audit("hall.sections.balance", "tables", branchId, { waiters: waiters.length });
          toast({ title: "اتوزعت الترابيزات بالتساوي", tone: "success" });
        }}>وزّع بالتساوي</Button> : null}>
          {waiters.length ? (
            <ul className="grid gap-3 sm:grid-cols-2">
              {waiterLoads(tables, waiters.map((w) => w.id)).map((l) => {
                const mine = tables.filter((t) => t.waiterId === l.waiterId);
                const over = l.covers > s.hall.maxCoversPerWaiter;
                return (
                  <li key={l.waiterId} className="rounded-xl border border-line p-3">
                    <div className="flex items-center gap-2">
                      <b className="flex-1">{memberName(l.waiterId)}</b>
                      <Badge size="sm" tone={over ? "danger" : "neutral"}>{l.covers} ضيف</Badge>
                      {l.needy ? <Badge size="sm" tone="warn">{l.needy} مستنيين</Badge> : null}
                    </div>
                    <p className="num mt-1 text-[12.5px] text-muted">{mine.map((t) => t.label).join("، ") || "مفيش ترابيزات"} · {mine.reduce((a, t) => a + t.seats, 0)} كرسي</p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState compact icon={<Users />} title="مفيش ويترية في الفرع ده" />
          )}
        </Panel>
      ) : null}

      {view === "kpis" ? (
        <Panel title="مؤشرات الصالة النهارده" icon={<BarChart3 />}>
          <div className="grid gap-4 sm:grid-cols-2">
            <ul className="grid gap-1 text-[13.5px]">
              <li>عدد القعدات: <b className="num">{kpi.turns}</b></li>
              <li>متوسط القعدة: <b className="num">{kpi.avgTurnMin}′</b> · الوسيط <b className="num">{kpi.medianTurnMin}′</b></li>
              <li>متوسط الفرد: <b className="num">{money(kpi.avgCheckPerCover)}</b></li>
              <li>الإيراد لكل كرسي في الساعة (RevPASH): <b className="num">{money(kpi.revPash)}</b></li>
              <li>استغلال الكراسي: <b className="num">{pct(kpi.seatUseBp)}</b> على {Math.round(openHours)} ساعة شغل</li>
            </ul>
            <div>
              <p className="mb-1 font-semibold">ضيوف كل ويتر</p>
              <ul className="grid gap-1 text-[13.5px]">{Object.entries(kpi.coversPerWaiter).sort((a, b) => b[1] - a[1]).map(([w, n]) => <li key={w} className="flex justify-between"><span>{memberName(w)}</span><b className="num">{n}</b></li>)}</ul>
            </div>
          </div>
        </Panel>
      ) : null}

      {view === "layout" ? (
        <Panel title="فحص تصميم الصالة" subtitle={`شبكة ${s.hall.gridCm} سم`} icon={<Grid3x3 />} action={<Select size="sm" aria-label="الصالة" value={zone || f.zones[0]?.id || ""} onChange={(e) => setZone(e.target.value)} options={f.zones.map((z) => ({ value: z.id, label: loc(z.name) }))} />}>
          {(() => {
            const zid = zone || f.zones[0]?.id || "";
            const ts = f.tables.filter((t) => t.zoneId === zid);
            const tight = crowded(ts);
            const labels = autoNumber(ts);
            const off = ts.filter((t) => snap(t.x, s.hall.gridCm) !== t.x || snap(t.y, s.hall.gridCm) !== t.y);
            return (
              <div className="grid gap-3">
                {tight.length ? <ul className="grid gap-1 text-[13px]">{tight.map(([a, b]) => <li key={a + b} className="rounded-lg bg-warn-soft p-2">الترابيزة {ts.find((t) => t.id === a)?.label} لازقة في {ts.find((t) => t.id === b)?.label}: الكراسي محتاجة ٦٠ سم على الأقل</li>)}</ul> : <p className="text-[13px] text-ok">المسافات بين الترابيزات كويسة</p>}
                {canEdit && perm_layout(role) ? (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" icon={<ListOrdered />} onClick={async () => { for (const t of ts) if (labels[t.id] !== t.label) await db.update("tables", t.id, { label: labels[t.id] } as Partial<DiningTable>); await db.audit("hall.layout.number", "zones", zid, {}); toast({ title: "اترقمت الترابيزات من اليمين لليسار", tone: "success" }); }}>رقّم الترابيزات بالترتيب</Button>
                    <Button size="sm" variant="secondary" icon={<Grid3x3 />} disabled={!off.length} onClick={async () => { for (const t of off) await db.update("tables", t.id, { x: snap(t.x, s.hall.gridCm), y: snap(t.y, s.hall.gridCm) } as Partial<DiningTable>); await db.audit("hall.layout.snap", "zones", zid, { n: off.length }); }}>ظبط {off.length} ترابيزة على الشبكة</Button>
                  </div>
                ) : null}
                <AlignTools key={zid} zoneId={zid} tables={ts} tight={tight} editable={canEdit && perm_layout(role)} />
              </div>
            );
          })()}
        </Panel>
      ) : null}

      {open && byId.get(open) ? (
        <TableSheet
          t={byId.get(open)!}
          role={role}
          joined={f.checks.find((c) => c.tableIds.includes(open))?.tableIds.length ?? 0}
          picked={picked.includes(open)}
          onPick={() => { setPicked(picked.includes(open) ? picked.filter((x) => x !== open) : [...picked, open]); setOpen(null); }}
          onClose={() => setOpen(null)}
          onState={async (to) => { await setState(byId.get(open)!, to); setOpen(null); }}
          onSplit={async () => { await split(open); setOpen(null); }}
          waiterName={memberName(byId.get(open)!.waiterId)}
          canEdit={canEdit}
        />
      ) : null}
    </>
  );
}

type Edge = Parameters<typeof align>[1];
const EDGES: { edge: Edge; label: string; icon: React.ReactNode }[] = [
  // the plan is drawn as stored (x grows to the right), so «يمين» is the larger x
  { edge: "right", label: "حافة يمين", icon: <AlignEndVertical /> },
  { edge: "centerX", label: "وسط بالطول", icon: <AlignCenterVertical /> },
  { edge: "left", label: "حافة شمال", icon: <AlignStartVertical /> },
  { edge: "top", label: "حافة فوق", icon: <AlignStartHorizontal /> },
  { edge: "centerY", label: "وسط بالعرض", icon: <AlignCenterHorizontal /> },
  { edge: "bottom", label: "حافة تحت", icon: <AlignEndHorizontal /> },
];

/** تصميم الصالة: pick tables on the plan, line them up on an edge or centre, space them evenly, with one-step undo */
function AlignTools({ zoneId, tables, tight, editable }: { zoneId: string; tables: DiningTable[]; tight: [string, string][]; editable: boolean }) {
  const { db } = useBranches();
  const { toast } = useToast();
  const [sel, setSel] = useState<string[]>([]);
  const [undo, setUndo] = useState<{ id: string; x: number; y: number }[] | null>(null);
  const [busy, setBusy] = useState(false);
  if (!tables.length) return null;
  const picked = tables.filter((t) => sel.includes(t.id));
  const bad = new Set(tight.flat());
  const pad = 40;
  const minX = Math.min(...tables.map((t) => t.x - t.w / 2)) - pad;
  const minY = Math.min(...tables.map((t) => t.y - t.h / 2)) - pad;
  const maxX = Math.max(...tables.map((t) => t.x + t.w / 2)) + pad;
  const maxY = Math.max(...tables.map((t) => t.y + t.h / 2)) + pad;
  const apply = async (next: DiningTable[], what: string) => {
    const moved = next.filter((n) => { const t = tables.find((x) => x.id === n.id)!; return t.x !== n.x || t.y !== n.y; });
    if (!moved.length) return toast({ title: "الترابيزات متظبطة أصلاً", tone: "info" });
    setBusy(true);
    try {
      setUndo(moved.map((n) => { const t = tables.find((x) => x.id === n.id)!; return { id: t.id, x: t.x, y: t.y }; }));
      for (const n of moved) await db.update("tables", n.id, { x: Math.round(n.x), y: Math.round(n.y) } as Partial<DiningTable>);
      await db.audit(`hall.layout.${what}`, "zones", zoneId, { tables: moved.map((n) => n.id) });
    } finally {
      setBusy(false);
    }
  };
  const back = async () => {
    if (!undo) return;
    setBusy(true);
    try {
      for (const u of undo) await db.update("tables", u.id, { x: u.x, y: u.y } as Partial<DiningTable>);
      await db.audit("hall.layout.undo", "zones", zoneId, { tables: undo.map((u) => u.id) });
      setUndo(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-3 rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[13.5px]">ترتيب الترابيزات</b>
        <span className="text-[12.5px] text-muted">{picked.length ? `مختار ${picked.length}` : "دوس على الترابيزات اللي عايز تظبطها"}</span>
        <span className="ms-auto flex gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => setSel(sel.length === tables.length ? [] : tables.map((t) => t.id))}>{sel.length === tables.length ? "شيل الاختيار" : "اختار الكل"}</Button>
          {undo ? <Button size="sm" variant="ghost" icon={<Undo2 />} disabled={busy} onClick={back}>تراجع</Button> : null}
        </span>
      </div>
      <svg viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} className="h-56 w-full rounded-lg bg-surface-2" role="group" aria-label="مسقط الصالة">
        {tables.map((t) => {
          const on = sel.includes(t.id);
          return (
            <g key={t.id} transform={`translate(${t.x} ${t.y}) rotate(${t.rotation ?? 0})`} className={editable ? "cursor-pointer" : ""} role={editable ? "checkbox" : undefined} aria-checked={editable ? on : undefined} aria-label={`ترابيزة ${t.label}`} tabIndex={editable ? 0 : undefined}
              onClick={() => editable && setSel(on ? sel.filter((x) => x !== t.id) : [...sel, t.id])}
              onKeyDown={(e) => { if (editable && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setSel(on ? sel.filter((x) => x !== t.id) : [...sel, t.id]); } }}>
              {t.shape === "round" ? <ellipse rx={t.w / 2} ry={t.h / 2} fill={on ? "var(--sf-primary-soft, #dbeafe)" : "var(--sf-surface, #fff)"} stroke={bad.has(t.id) ? "var(--sf-danger, #dc2626)" : on ? "var(--sf-primary, #2563eb)" : "currentColor"} strokeWidth={on ? 6 : 3} />
                : <rect x={-t.w / 2} y={-t.h / 2} width={t.w} height={t.h} rx={8} fill={on ? "var(--sf-primary-soft, #dbeafe)" : "var(--sf-surface, #fff)"} stroke={bad.has(t.id) ? "var(--sf-danger, #dc2626)" : on ? "var(--sf-primary, #2563eb)" : "currentColor"} strokeWidth={on ? 6 : 3} />}
              <text textAnchor="middle" dominantBaseline="central" fontSize={Math.max(18, Math.min(t.w, t.h) / 3)} fill="currentColor" transform={`rotate(${-(t.rotation ?? 0)})`}>{t.label}</text>
            </g>
          );
        })}
      </svg>
      {editable ? (
        <div className="flex flex-wrap gap-1.5">
          {EDGES.map((e) => <Button key={e.edge} size="sm" variant="secondary" icon={e.icon} disabled={busy || picked.length < 2} onClick={() => apply(align(picked, e.edge), `align.${e.edge}`)}>{e.label}</Button>)}
          <Button size="sm" variant="secondary" icon={<AlignHorizontalDistributeCenter />} disabled={busy || picked.length < 3} onClick={() => apply(distribute(picked, "x"), "distribute.x")}>وزّع بالعرض</Button>
          <Button size="sm" variant="secondary" icon={<AlignVerticalDistributeCenter />} disabled={busy || picked.length < 3} onClick={() => apply(distribute(picked, "y"), "distribute.y")}>وزّع بالطول</Button>
        </div>
      ) : null}
      {editable ? <p className="text-[12px] text-muted">المحاذاة محتاجة ترابيزتين على الأقل، والتوزيع بالتساوي ٣. اللي بالأحمر لازق في ترابيزة تانية.</p> : null}
    </div>
  );
}

const perm_layout = (role: string | null) => role === "owner" || role === "admin" || role === "manager";

function TableSheet({ t, role, joined, picked, onPick, onClose, onState, onSplit, waiterName, canEdit }: { t: HallTable; role: string | null; joined: number; picked: boolean; onPick: () => void; onClose: () => void; onState: (s: HallState) => void; onSplit: () => void; waiterName: string; canEdit: boolean }) {
  const { money } = useBranches();
  const info = stateInfo(t.state);
  const now = Date.now();
  return (
    <Sheet open onClose={onClose} title={`ترابيزة ${t.label}`} description={`${info.label.ar} من ${minutesIn(t, now)} دقيقة · ${t.seats} كرسي · ${waiterName}`}>
      <div className="grid gap-4">
        {t.party ? <p className="text-[13.5px]">{t.party} ضيف · قاعدين من {turnMinutes(t, now)} دقيقة · الحساب {money(t.total)}</p> : null}
        {canEdit ? (
          <>
            <div className="flex flex-wrap gap-2">
              {nextStates(t.state).map((to) => {
                const ok = canMove(t.state, to, role);
                return <Button key={to} variant={ok ? "secondary" : "ghost"} disabled={!ok} title={ok ? undefined : "مش من صلاحية دورك"} onClick={() => onState(to)}>{stateInfo(to).label.ar}</Button>;
              })}
            </div>
            <div className="flex flex-wrap gap-2 border-t border-line pt-3">
              <Button size="sm" variant={picked ? "soft" : "ghost"} onClick={onPick}>{picked ? "شيلها من الاختيار" : "اختار للدمج/النقل"}</Button>
              {joined > 1 ? <Button size="sm" variant="ghost" onClick={onSplit}>افصل الترابيزات المدموجة</Button> : null}
            </div>
          </>
        ) : null}
      </div>
    </Sheet>
  );
}

function Waitlist({ tables, branchId, canEdit, staff, onSeat }: { tables: HallTable[]; branchId: string; canEdit: boolean; staff: { id: string; name: string }[]; onSeat: (o: SeatOption, entryId: string, e: WaitlistEntry) => Promise<void> }) {
  const { state, db, loc, name } = useBranches();
  const { toast } = useToast();
  const s = state.settings;
  const now = Date.now();
  const [draft, setDraft] = useState<{ name: string; phone: string; party: number; prefs: TableTag[]; waiterId: string | null } | null>(null);
  const [seating, setSeating] = useState<string | null>(null);
  const rows = state.waitlist.filter((w) => w.branchId === branchId && (w.data.status === "waiting" || w.data.status === "notified"));
  const active = rows.map((r) => r.data);
  const quote = draft ? quoteWait(draft.party, tables, active, s, now) : 0;
  const hasKey = !!import.meta.env.VITE_WAITLIST_SMS_PROVIDER;

  const add = async () => {
    if (!draft || !draft.name.trim() || draft.party < 1) return;
    const e: WaitlistEntry = { ...draft, joinedAt: new Date().toISOString(), quotedMin: quote, status: "waiting", notifiedAt: null, channel: s.hall.waitlistNotify, tableIds: [], note: "" };
    await addDoc(db, { kind: "waitlist", code: `wl:${Date.now().toString(36)}`, name: e.name, branchId, status: "waiting", data: e }, "hall.waitlist.add");
    setDraft(null);
    toast({ title: quote ? `${e.name}: الانتظار حوالي ${quote} دقيقة` : `${e.name}: فيه ترابيزة دلوقتي`, tone: "success" });
  };
  const move = async (id: string, e: WaitlistEntry, to: WaitlistEntry["status"]) => {
    if (!canWaitMove(e.status, to)) return;
    await patchDoc(db, id, { status: to, data: { ...e, status: to, notifiedAt: to === "notified" ? new Date().toISOString() : e.notifiedAt } }, `hall.waitlist.${to}`);
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
      <Panel title="قائمة الانتظار" subtitle={`مهلة ${s.hall.waitlistHoldMin} دقايق بعد الإبلاغ`} icon={<ListOrdered />} action={canEdit ? <Button size="sm" icon={<UserPlus />} onClick={() => setDraft({ name: "", phone: "", party: 2, prefs: [], waiterId: null })}>ضيف جديد</Button> : null}>
        {rows.length ? (
          <ol className="grid gap-2">
            {rows.map((r, i) => {
              const e = r.data;
              const waited = Math.floor((now - Date.parse(e.joinedAt)) / 60000);
              const late = isNoShow(e, s, now);
              const msg = loc(readyMessage(e, name(branchId), s.hall.waitlistHoldMin));
              // auto-seat: the best table is offered for every waiting party without asking
              const auto = s.hall.autoSeat && e.status !== "seated" && seating !== r.id;
              const opts = seating === r.id || auto ? seatSuggestions(e.party, e.prefs, tables, s, { limit: auto ? 1 : 5, waiterId: e.waiterId ?? null }) : [];
              return (
                <li key={r.id} className={`rounded-xl border p-3 ${late ? "border-danger" : "border-line"}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="num grid size-6 place-items-center rounded-full bg-surface-2 text-[12px] font-bold">{i + 1}</span>
                    <b>{e.name}</b>
                    <Badge size="sm">{e.party} أفراد</Badge>
                    <Badge size="sm" tone={waited > e.quotedMin ? "warn" : "neutral"}>مستني {waited}′ من {e.quotedMin}′</Badge>
                    {e.status === "notified" ? <Badge size="sm" tone={late ? "danger" : "info"}>{late ? "ماجاش" : "اتبلغ"}</Badge> : null}
                    {e.prefs.map((p) => <Badge key={p} size="sm" tone="primary">{TAGS.find((x) => x.id === p)?.ar ?? p}</Badge>)}
                    {e.waiterId ? <Badge size="sm" tone="info">مع {staff.find((w) => w.id === e.waiterId)?.name ?? "ويتر"}</Badge> : null}
                  </div>
                  {canEdit ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button size="sm" variant="soft" icon={<Sparkles />} onClick={() => setSeating(seating === r.id ? null : r.id)}>اقترح ترابيزة</Button>
                      {e.phone && e.status === "waiting" && s.hall.waitlistNotify !== "none" ? (
                        <a className="inline-flex h-9 items-center gap-1 rounded-xl border border-line px-3 text-[13px] font-semibold" href={notifyLink(s.hall.waitlistNotify, e.phone, msg)} target="_blank" rel="noreferrer" onClick={() => move(r.id, e, "notified")}>
                          <MessageCircle className="size-4" />بلّغه {s.hall.waitlistNotify === "whatsapp" ? "واتساب" : "SMS"}
                        </a>
                      ) : null}
                      {late ? <Button size="sm" variant="ghost" onClick={() => move(r.id, e, "no_show")}>ماجاش</Button> : null}
                      <Button size="sm" variant="ghost" onClick={() => move(r.id, e, "left")}>مشي</Button>
                    </div>
                  ) : null}
                  {opts.length ? (
                    <ul className="mt-2 grid gap-1.5">
                      {opts.map((o) => (
                        <li key={o.tableIds.join()} className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-2 p-2 text-[13px]">
                          <b className="num">{o.labels.join(" + ")}</b>
                          <span className="num text-muted">{o.seats} كرسي · {o.score}</span>
                          <span className="text-muted">{o.reasons.map((x) => loc(x)).join("، ")}</span>
                          <Button size="sm" className="ms-auto" onClick={() => { setSeating(null); void onSeat(o, r.id, e); }}>قعّدهم</Button>
                        </li>
                      ))}
                    </ul>
                  ) : seating === r.id || auto ? <p className="mt-2 text-[13px] text-muted">مفيش ترابيزة فاضية تناسبهم دلوقتي</p> : null}
                </li>
              );
            })}
          </ol>
        ) : (
          <EmptyState compact icon={<ListOrdered />} title="مفيش حد مستني" />
        )}
      </Panel>
      <Panel title="الإبلاغ" subtitle="رسالة «ترابيزتك جاهزة»" icon={<MessageCircle />}>
        <p className="text-[13px] text-muted">
          {hasKey
            ? "الإرسال من خلال مزود الرسائل المتسجل."
            : "needs owner setup: VITE_WAITLIST_SMS_PROVIDER — لحد ما يتسجل مزود رسائل، الزرار بيفتح واتساب أو الرسائل على الجهاز بالرسالة جاهزة."}
        </p>
      </Panel>
      {draft ? (
        <Sheet open onClose={() => setDraft(null)} title="ضيف على قائمة الانتظار" footer={<Button disabled={!draft.name.trim()} icon={<Plus />} onClick={add}>أضف{quote ? ` (حوالي ${quote} دقيقة)` : " (فيه ترابيزة)"}</Button>}>
          <div className="grid gap-3">
            <Input label="الاسم" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            <Input label="الموبايل" dir="ltr" inputMode="tel" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
            <Input label="عدد الأفراد" type="number" min={1} className="num" value={String(draft.party)} onChange={(e) => setDraft({ ...draft, party: Math.max(1, Number(e.target.value || 1)) })} />
            {staff.length ? <Select label="ويتر معيّن" value={draft.waiterId ?? ""} hint={s.hall.seatPreferSection ? "القعاد بيفضّل قسمه" : "الويتر بيروح للترابيزة اللي تناسب"} onChange={(e) => setDraft({ ...draft, waiterId: e.target.value || null })} options={[{ value: "", label: "أي ويتر" }, ...staff.map((w) => ({ value: w.id, label: w.name }))]} /> : null}
            <fieldset className="grid gap-1">
              <legend className="text-[13px] font-semibold">طلبات الضيف</legend>
              {TAGS.map((t) => <Switch key={t.id} label={t.ar} checked={draft.prefs.includes(t.id)} onChange={(v) => setDraft({ ...draft, prefs: v ? [...draft.prefs, t.id] : draft.prefs.filter((x) => x !== t.id) })} />)}
            </fieldset>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}

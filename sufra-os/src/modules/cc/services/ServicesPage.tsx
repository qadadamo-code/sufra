/** شاشة الخدمات: نداءات الترابيزات والمرافق، المهام الدورية بزر «تم»، والتقرير اليومي. */
import { useMemo, useState } from "react";
import { BarChart3, Check, ClipboardCheck, Hand, Sparkles } from "lucide-react";
import { useDb, useLive } from "@/data/hooks";
import type { HallCall } from "@/data/types";
import { startOfDay } from "@/lib/time";
import { cn } from "@/lib/cn";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Button, Card, CardHeader, Segmented, useToast } from "@/ui";
import { useNow } from "@/lib/service-calls";
import { MyTasks } from "@/modules/cc/tasks/MyTasks";
import { taskPeriod } from "@/modules/cc/tasks/logic";
import { AlertToggle, age, placeOf, useCallAlarm, useHall } from "@/modules/cc/hall/staffUi";
import { BusserBoard } from "@/modules/floor/BusserBoard";

export default function ServicesPage() {
  const db = useDb();
  const h = useHall();
  const { toast } = useToast();
  const now = useNow(30_000);
  const [tab, setTab] = useState<"now" | "report">("now");
  const dayStart = useMemo(() => startOfDay(), []);
  const log = useLive("staffTaskLog", { where: { ...(h.branchId ? { branchId: h.branchId } : {}) }, gte: { doneAt: dayStart.toISOString() } }).data;

  const label = (c: HallCall) => `${placeOf(c, h.tableLabel)}${c.note ? ` · ${c.note}` : ""}`;
  useCallAlarm(h.calls, "service", label);
  const calls = h.calls.filter((c) => c.kind === "service" && (c.status === "open" || c.status === "ack")).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const stamp = () => ({ by: h.staff?.id ?? null, at: new Date().toISOString() });
  const ack = (c: HallCall) => db.update("hallCalls", c.id, { status: "ack", ackBy: stamp().by, ackAt: stamp().at } as never);
  const done = async (c: HallCall) => {
    const s = stamp();
    await db.update("hallCalls", c.id, { status: "done", doneBy: s.by, doneAt: s.at, ...(c.ackAt ? {} : { ackBy: s.by, ackAt: s.at }) } as never);
    toast({ title: "تم", tone: "success" });
  };

  return (
    <div className="grid gap-5">
      <PageHeader icon={<Sparkles />} title="شاشة الخدمات" subtitle="نداءات الصالة والمرافق، ومهام الموظفين" actions={<AlertToggle kind="service" />} />
      <Segmented label="العرض" value={tab} onChange={setTab} options={[{ value: "now", label: "دلوقتي" }, { value: "report", label: "التقرير اليومي" }]} />
      {tab === "now" ? <BusserBoard /> : null}
      {tab === "now" ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader icon={<Hand />} title="النداءات" subtitle={`${calls.length} مفتوح`} />
            <ul className="grid gap-2 p-3 pt-0">
              {calls.map((c) => (
                <li key={c.id} className={cn("grid gap-2 rounded-2xl border-2 p-3", c.status === "open" ? "animate-pulse border-brass" : "border-line")}>
                  <div className="flex items-center gap-2">
                    <span className="flex-1 text-[17px] font-bold">{placeOf(c, h.tableLabel)}</span>
                    <span className="text-[12px] text-muted">{age(c.createdAt)}</span>
                  </div>
                  {c.note ? <p className="text-[14px]">{c.note}</p> : null}
                  <p className="text-[12px] text-muted">من: {h.memberName.get(c.createdBy ?? "") ?? "—"}{c.status === "ack" ? ` · رايح: ${h.memberName.get(c.ackBy ?? "") ?? "—"}` : ""}</p>
                  <div className="flex gap-2">
                    {c.status === "open" ? <Button variant="outline" icon={<Hand />} onClick={() => void ack(c)}>جاي</Button> : null}
                    <Button className="flex-1" icon={<Check />} onClick={() => void done(c)}>تم</Button>
                  </div>
                </li>
              ))}
              {!calls.length ? <li className="py-5 text-center text-muted">مفيش نداءات دلوقتي</li> : null}
            </ul>
          </Card>
          <MyTasks tasks={h.hall.tasks} memberId={h.staff?.id ?? null} branchId={h.branchId} restaurantId={h.restaurantId} all empty="مفيش مهام دلوقتي" />
        </div>
      ) : (
        <Report h={h} log={log} dayStart={dayStart} now={now} />
      )}
    </div>
  );
}

function Report({ h, log, dayStart, now }: { h: ReturnType<typeof useHall>; log: { taskId: string; doneAt: string; dueAt?: string | null; doneBy?: string | null }[]; dayStart: Date; now: number }) {
  const lg = log.map((l) => ({ taskId: l.taskId, doneAt: l.doneAt, doneBy: l.doneBy ?? null }));
  const rows = h.hall.tasks.filter((t) => t.title).map((t) => {
    const r = taskPeriod(t, lg, null, dayStart, new Date(now), new Date(now));
    return { id: t.id, title: t.title, done: r.done, expected: r.expected, rate: r.expected ? Math.min(100, Math.round((r.done / r.expected) * 100)) : 100 };
  });
  const svc = h.calls.filter((c) => c.kind === "service");
  const pass = h.calls.filter((c) => c.kind === "waiter");
  const avg = (cs: HallCall[]) => {
    const ms = cs.filter((c) => c.ackAt || c.doneAt).map((c) => Date.parse((c.ackAt ?? c.doneAt)!) - Date.parse(c.createdAt));
    return ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length / 60_000) : null;
  };
  const per = new Map<string, { calls: number; tasks: number }>();
  for (const c of h.calls) if (c.status === "done" && c.doneBy) per.set(c.doneBy, { ...(per.get(c.doneBy) ?? { calls: 0, tasks: 0 }), calls: (per.get(c.doneBy)?.calls ?? 0) + 1 });
  for (const l of log) if (l.doneBy) per.set(l.doneBy, { ...(per.get(l.doneBy) ?? { calls: 0, tasks: 0 }), tasks: (per.get(l.doneBy)?.tasks ?? 0) + 1 });
  const stat = (title: string, value: string, sub?: string) => (
    <div className="rounded-2xl border border-line bg-surface p-3">
      <p className="text-[13px] text-muted">{title}</p>
      <p className="text-[22px] font-black num">{value}</p>
      {sub ? <p className="text-[12px] text-muted">{sub}</p> : null}
    </div>
  );
  const a1 = avg(svc);
  const a2 = avg(pass);
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stat("نداءات الخدمات", String(svc.length), `${svc.filter((c) => c.status === "done").length} اتعمل`)}
        {stat("متوسط الاستجابة (خدمات)", a1 === null ? "—" : `${a1} د`)}
        {stat("نداءات الباس للويتر", String(pass.length), `${pass.filter((c) => c.status === "done").length} اتسلم`)}
        {stat("متوسط الاستجابة (ويتر)", a2 === null ? "—" : `${a2} د`)}
      </div>
      <Card>
        <CardHeader icon={<ClipboardCheck />} title="مهام الموظفين النهارده" />
        <ul className="grid gap-1.5 p-3 pt-0">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[14px]">
              <span className="min-w-0 flex-1 truncate font-semibold">{r.title}</span>
              <span className="text-muted">{r.done} من {r.expected}</span>
              <Badge size="sm" tone={r.rate >= 90 ? "ok" : r.rate >= 60 ? "warn" : "danger"}>{r.rate}%</Badge>
            </li>
          ))}
          {!rows.length ? <li className="py-3 text-center text-[13px] text-muted">مفيش مهام متعرفة</li> : null}
        </ul>
      </Card>
      <Card>
        <CardHeader icon={<BarChart3 />} title="شغل كل موظف النهارده" />
        <ul className="grid gap-1.5 p-3 pt-0">
          {[...per.entries()].sort((a, b) => b[1].calls + b[1].tasks - (a[1].calls + a[1].tasks)).map(([id, v]) => (
            <li key={id} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[14px]">
              <span className="min-w-0 flex-1 truncate font-semibold">{h.memberName.get(id) ?? "—"}</span>
              <span className="text-muted">نداءات {v.calls}</span>
              <span className="text-muted">مهام {v.tasks}</span>
            </li>
          ))}
          {!per.size ? <li className="py-3 text-center text-[13px] text-muted">لسه مفيش شغل متسجل النهارده</li> : null}
        </ul>
      </Card>
    </div>
  );
}

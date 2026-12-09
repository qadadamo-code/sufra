/** Floor reports: covers by hour/zone, turn by party size, table utilization, waiter performance on the floor. */
import { useMemo, useState } from "react";
import { Armchair, Clock, Coins, Users } from "lucide-react";
import { useBranch } from "@/auth/session";
import { useLive } from "@/data/hooks";
import type { Check, Order, ServiceCall } from "@/data/types";
import { useDict, useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { Avatar, BarChart, Card, EmptyState, Segmented, StatTile } from "@/ui";
import { cmdDict } from "./cmdDict";
import { heatHue } from "./FloorCanvas";
import { localMinuteOfDay } from "./core/predict";
import { coversByHour, turnBySize, utilization, waiterFloorStats, type ClosedVisit } from "./core/reports";
import { toMin } from "./model";
import type { useFloorData } from "./useFloor";

type Range = "today" | "7" | "28";

export function FloorReports({ data, fmtMoney, fmtElapsed }: { data: ReturnType<typeof useFloorData>; fmtMoney: (u: number) => string; fmtElapsed: (m: number) => string }) {
  const c = useDict(cmdDict);
  const { loc, t } = useT();
  const branch = useBranch();
  const [range, setRange] = useState<Range>("7");
  const since = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    if (range !== "today") d.setDate(d.getDate() - Number(range) + 1);
    return d.toISOString();
  }, [range]);
  const bq = branch ? { branchId: branch.id } : {};
  const checks = useLive("checks", { where: { ...bq, status: "paid" }, gte: { closedAt: since } }).data as Check[];
  const orders = useLive("orders", { where: { ...bq, mode: "dine_in" }, gte: { openedAt: since } }).data as Order[];
  const calls = useLive("serviceCalls", { where: bq, gte: { createdAt: since } }).data as ServiceCall[];

  const zoneOf = useMemo(() => new Map(data.allTables.map((x) => [x.id, x.zoneId])), [data.allTables]);
  const visits: ClosedVisit[] = useMemo(() => {
    const waiterOf = new Map<string, string>();
    for (const o of [...orders].sort((a, b) => a.openedAt.localeCompare(b.openedAt))) if (o.checkId && o.waiterId && !waiterOf.has(o.checkId)) waiterOf.set(o.checkId, o.waiterId);
    return checks
      .filter((x) => x.closedAt && x.tableIds.length)
      .map((x) => ({ tableIds: x.tableIds, zoneId: zoneOf.get(x.tableIds[0]) ?? null, waiterId: waiterOf.get(x.id) ?? null, openedAt: toMin(x.openedAt), closedAt: toMin(x.closedAt!), guests: x.guests, total: x.total, dayMinute: localMinuteOfDay(toMin(x.openedAt)) }));
  }, [checks, orders, zoneOf]);

  const days = range === "today" ? 1 : Number(range);
  const hours = useMemo(() => coversByHour(visits), [visits]);
  const firstHour = Math.min(...hours.filter((h) => h.covers).map((h) => h.hour), 12);
  const lastHour = Math.max(...hours.filter((h) => h.covers).map((h) => h.hour), 23);
  const bySize = useMemo(() => turnBySize(visits), [visits]);
  const util = useMemo(() => {
    const open = Date.parse(since) / 60000;
    const close = Math.min(Date.now() / 60000, open + days * 1440);
    // the floor is open ~13 h a day; scale the window so a full table reads 100%
    const span = Math.max(60, Math.min(close - open, days * 13 * 60));
    return utilization(visits, [...data.view.tables.values()].map((tv) => ({ id: tv.table.id, capacity: tv.capacity })), open, open + span);
  }, [visits, data.view, since, days]);
  const memberById = new Map(data.members.map((m) => [m.id, m]));
  const waiterStats = useMemo(
    () => waiterFloorStats(visits, calls.filter((x) => x.ackAt).map((x) => ({ waiterId: x.ackBy, createdAt: toMin(x.createdAt), ackAt: x.ackAt ? toMin(x.ackAt) : null }))),
    [visits, calls],
  );
  const covers = visits.reduce((s, v) => s + v.guests, 0);
  const turns = visits.filter((v) => v.closedAt - v.openedAt >= 5 && v.closedAt - v.openedAt <= 360);
  const avgTurn = turns.length ? Math.round(turns.reduce((s, v) => s + v.closedAt - v.openedAt, 0) / turns.length) : 0;
  const seats = [...data.view.tables.values()].reduce((s, tv) => s + tv.capacity, 0);
  const revenue = visits.reduce((s, v) => s + v.total, 0);
  const perSeatHour = seats ? Math.round(revenue / seats / Math.max(1, days * 13)) : 0;
  const zoneTotals = useMemo(() => {
    const m = new Map<string, number>();
    for (const v of visits) m.set(v.zoneId ?? "-", (m.get(v.zoneId ?? "-") ?? 0) + v.guests);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [visits]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[18px] font-bold">{c("rep.title")}</h2>
        <Segmented label={c("rep.range")} value={range} onChange={setRange} options={[{ value: "today", label: c("rep.today") }, { value: "7", label: c("rep.7") }, { value: "28", label: c("rep.28") }]} />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} icon={<Users />} label={c("rep.covers")} value={<span className="num">{covers}</span>} sub={`${visits.length} · ${c("rep.visits")}`} />
        <StatTile index={1} icon={<Clock />} tone="brass" label={c("rep.avgTurn")} value={<span className="num">{avgTurn ? fmtElapsed(avgTurn) : "—"}</span>} />
        <StatTile index={2} icon={<Coins />} tone="ok" label={c("rep.perSeat")} value={<span className="num">{fmtMoney(perSeatHour)}</span>} />
        <StatTile index={3} icon={<Armchair />} tone="info" label={c("rep.util")} value={<span className="num">{util.length ? Math.round(util.reduce((s, u) => s + u.pct, 0) / util.length) : 0}%</span>} />
      </div>
      {!visits.length ? (
        <Card>
          <EmptyState icon={<Users />} title={c("rep.empty")} />
        </Card>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Card className="p-4">
              <h3 className="mb-3 text-[15px] font-bold">{c("rep.byHour")}</h3>
              <BarChart
                ariaLabel={c("rep.byHour")}
                height={190}
                data={hours.filter((h) => h.hour >= firstHour && h.hour <= lastHour).map((h) => ({ key: String(h.hour), label: `${h.hour}`, value: h.covers, tip: `${h.hour}:00 · ${h.covers}` }))}
              />
              <div className="mt-4 space-y-1.5">
                <p className="text-[13px] font-bold text-ink-2">{c("rep.byZone")}</p>
                {zoneTotals.map(([z, n]) => (
                  <div key={z} className="flex items-center gap-3 text-[13.5px]">
                    <span className="w-28 truncate font-semibold">{loc(data.zones.find((x) => x.id === z)?.name ?? { ar: "—", en: "—" })}</span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-3">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${(n / Math.max(1, covers)) * 100}%` }} />
                    </div>
                    <span className="num w-10 text-end font-bold">{n}</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card className="p-4">
              <h3 className="mb-3 text-[15px] font-bold">{c("rep.bySize")}</h3>
              <ul className="grid gap-2.5">
                {bySize.map((b) => {
                  const max = Math.max(1, ...bySize.map((x) => x.avg));
                  return (
                    <li key={b.bucket}>
                      <div className="mb-1 flex items-baseline justify-between text-[13.5px]">
                        <span className="font-semibold">{c("rep.size", { n: b.bucket === "8+" ? "7+" : b.bucket === "2" ? "1–2" : b.bucket === "4" ? "3–4" : "5–6" })}</span>
                        <span className="num text-muted">
                          {b.count ? fmtElapsed(b.avg) : "—"} · {c("rep.turns", { n: b.count })}
                        </span>
                      </div>
                      <div className="h-3 overflow-hidden rounded-full bg-surface-3">
                        <div className="h-full rounded-full bg-brass transition-[width] duration-700" style={{ width: `${(b.avg / max) * 100}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          </div>
          <Card className="p-4">
            <h3 className="text-[15px] font-bold">{c("rep.util")}</h3>
            <p className="mb-3 text-[12.5px] text-muted">{c("rep.utilHint")}</p>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2">
              {util.map((u) => {
                const tv = data.view.tables.get(u.tableId);
                return (
                  <div key={u.tableId} className="fl-root fl-heat-cell rounded-xl border p-2 text-center" style={{ "--hh": heatHue(u.pct / 100) } as React.CSSProperties}>
                    <div className="text-[12px] font-semibold">
                      {t("common.table", { n: tv?.table.label ?? "?" })}
                    </div>
                    <div className="num text-[19px] font-bold">
                      {u.pct}%
                    </div>
                    <div className="num text-[11px] text-ink-2">{c("rep.turns", { n: u.turns })}</div>
                  </div>
                );
              })}
            </div>
          </Card>
          <Card className="overflow-hidden p-0">
            <h3 className="px-4 pt-4 pb-2 text-[15px] font-bold">{c("rep.waiters")}</h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-[13.5px]">
                <thead>
                  <tr className="border-y border-line bg-surface-2/60 text-start text-[12px] text-muted">
                    {["rep.waiter", "rep.tables", "rep.covers", "rep.sales", "rep.avgCheck", "rep.avgTurn", "rep.response"].map((k) => (
                      <th key={k} className="px-3 py-2 text-start font-semibold">
                        {c(k as "rep.waiter")}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {waiterStats.map((w) => {
                    const m = memberById.get(w.waiterId);
                    return (
                      <tr key={w.waiterId} className="border-b border-line last:border-0">
                        <td className="px-3 py-2.5">
                          <span className="flex items-center gap-2">
                            <Avatar name={m?.name ?? "?"} color={m?.color} size="sm" />
                            <span className="font-semibold">{m?.name ?? "—"}</span>
                          </span>
                        </td>
                        <td className="num px-3">{w.tables}</td>
                        <td className="num px-3">{w.covers}</td>
                        <td className="num px-3 font-semibold">{fmtMoney(w.sales)}</td>
                        <td className="num px-3">{fmtMoney(w.avgCheck)}</td>
                        <td className="num px-3">{w.avgTurn ? fmtElapsed(w.avgTurn) : "—"}</td>
                        <td className={cn("num px-3", w.response != null && w.response > 3 && "text-warn")}>{w.response != null ? `${w.response}′` : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

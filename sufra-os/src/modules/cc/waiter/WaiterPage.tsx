/** شاشة الويتر: نداءات الباس، مكان الزبون على الترابيزة، شيك كل ترابيزة ووقت التجهيز، ونداء الخدمات. */
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BellRing, Check, Clock, Hand, MapPin, Megaphone, Plus, Receipt, UtensilsCrossed } from "lucide-react";
import { useDb, useLive } from "@/data/hooks";
import type { HallCall, Order } from "@/data/types";
import { cn } from "@/lib/cn";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Button, Dialog, EmptyState, Money, useToast } from "@/ui";
import { HALL_LABEL } from "@/modules/cc/hall/setup";
import { AlertToggle, CallServiceDialog, TableGrid, age, handOver, minsLeft, placeOf, useCallAlarm, useHall } from "@/modules/cc/hall/staffUi";
import { MySection } from "@/modules/floor/MySection";

const STAGE: Record<string, { label: string; tone: "warn" | "info" | "ok" | "neutral" }> = {
  received: { label: "اتبعت للمطبخ", tone: "neutral" },
  preparing: { label: "بيتحضر", tone: "warn" },
  ready: { label: "جاهز في الباس", tone: "ok" },
  picked: { label: "اتسلم", tone: "info" },
};

export default function WaiterPage() {
  const db = useDb();
  const h = useHall();
  const nav = useNavigate();
  const { toast } = useToast();
  const [serviceFor, setServiceFor] = useState<string | null | false>(false);
  const [placing, setPlacing] = useState<{ order: Order; call?: HallCall } | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const full = h.hall.system === "full";
  const checks = useLive("checks", { where: { status: ["open", "bill_requested"], ...(h.branchId ? { branchId: h.branchId } : {}) } }).data;
  const orderById = useMemo(() => new Map(h.orders.map((o) => [o.id, o])), [h.orders]);

  const callLabel = (c: HallCall) => {
    const o = c.orderId ? orderById.get(c.orderId) : null;
    return `${o ? `طلب #${o.number} · ` : ""}${placeOf(c, h.tableLabel)}`;
  };
  useCallAlarm(h.calls, "waiter", callLabel);

  const passCalls = h.calls.filter((c) => c.kind === "waiter" && (c.status === "open" || c.status === "ack")).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const noPlace = h.live.filter((o) => !o.tableIds?.length);
  const tablesBusy = h.tables
    .map((t) => ({ t, orders: h.live.filter((o) => o.tableIds?.includes(t.id)), check: checks.find((c) => c.tableIds?.includes(t.id)) }))
    .filter((x) => x.orders.length || x.check);

  const ack = (c: HallCall) => db.update("hallCalls", c.id, { status: "ack", ackBy: h.staff?.id ?? null, ackAt: new Date().toISOString() } as never);
  const done = async (c: HallCall) => {
    await db.update("hallCalls", c.id, { status: "done", doneBy: h.staff?.id ?? null, doneAt: new Date().toISOString(), ...(c.ackAt ? {} : { ackBy: h.staff?.id ?? null, ackAt: new Date().toISOString() }) } as never);
    if (c.orderId) await handOver(db, h.itemsOf(c.orderId));
    toast({ title: "تمام، اتسلم", tone: "success" });
  };
  const place = async () => {
    if (!placing || !pick) return;
    await db.update("orders", placing.order.id, { tableIds: [pick] } as never);
    const open = h.calls.filter((c) => c.orderId === placing.order.id && c.status !== "done" && c.status !== "cancelled");
    await Promise.all(open.map((c) => db.update("hallCalls", c.id, { tableId: pick } as never)));
    toast({ title: `طلب #${placing.order.number} على ترابيزة ${h.tableLabel.get(pick) ?? ""}`, tone: "success" });
    setPlacing(null);
    setPick(null);
  };

  return (
    <div className="grid gap-5">
      <PageHeader
        icon={<UtensilsCrossed />}
        title="شاشة الويتر"
        subtitle={HALL_LABEL[h.hall.system]}
        actions={
          <div className="flex flex-wrap gap-2">
            <AlertToggle kind="waiter" />
            <Button variant="outline" icon={<Megaphone />} onClick={() => setServiceFor(null)}>نادي الخدمات</Button>
          </div>
        }
      />

      {full ? <MySection title="ترابيزات قسمي" /> : null}

      <section aria-label="نداءات الباس" className="grid gap-2">
        <h2 className="flex items-center gap-2 text-[17px] font-bold"><BellRing className="size-5 text-brass-text" /> نداءات الباس <span className="font-mono text-muted">({passCalls.length})</span></h2>
        {passCalls.length ? (
          <ul className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]">
            {passCalls.map((c) => {
              const o = c.orderId ? orderById.get(c.orderId) : null;
              return (
                <li key={c.id} className={cn("grid gap-2 rounded-2xl border-2 bg-surface p-3", c.status === "open" ? "animate-pulse border-brass" : "border-line")}>
                  <div className="flex items-center gap-2">
                    <span className="font-display text-[26px] font-bold" dir="ltr">#{o?.number ?? "?"}</span>
                    <span className="flex-1 truncate text-[15px] font-semibold">{placeOf(c, h.tableLabel)}</span>
                    <span className="text-[12px] text-muted">{age(c.createdAt)}</span>
                  </div>
                  {c.status === "ack" ? <p className="text-[13px] text-muted">رايح يستلمه: {h.memberName.get(c.ackBy ?? "") ?? "—"}</p> : null}
                  <div className="flex flex-wrap gap-2">
                    {c.status === "open" ? <Button variant="outline" icon={<Hand />} onClick={() => void ack(c)}>جاي</Button> : null}
                    {o && !o.tableIds?.length ? <Button variant="outline" icon={<MapPin />} onClick={() => setPlacing({ order: o, call: c })}>حدد الترابيزة</Button> : null}
                    <Button className="flex-1" icon={<Check />} onClick={() => void done(c)}>اتسلم</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="rounded-2xl border border-dashed border-line px-4 py-5 text-center text-muted">مفيش نداءات دلوقتي</p>
        )}
      </section>

      {noPlace.length ? (
        <section aria-label="طلبات من غير ترابيزة" className="grid gap-2">
          <h2 className="flex items-center gap-2 text-[17px] font-bold"><MapPin className="size-5 text-warn" /> طلبات لسه من غير ترابيزة</h2>
          <ul className="flex flex-wrap gap-2">
            {noPlace.map((o) => (
              <li key={o.id}>
                <button type="button" onClick={() => setPlacing({ order: o })} className="flex h-14 items-center gap-2 rounded-xl border border-warn/50 bg-warn-soft px-4 font-bold">
                  <span dir="ltr">#{o.number}</span>
                  <Badge tone={STAGE[h.stageOf(o)].tone} size="sm">{STAGE[h.stageOf(o)].label}</Badge>
                  <span className="text-[13px] font-semibold text-muted">حدد مكانه</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-label="الترابيزات" className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex flex-1 items-center gap-2 text-[17px] font-bold"><Receipt className="size-5 text-muted" /> الترابيزات المشغولة</h2>
          {full ? <Button icon={<Plus />} onClick={() => setPick("__new")}>طلب على ترابيزة</Button> : null}
        </div>
        {tablesBusy.length ? (
          <ul className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(250px,1fr))]">
            {tablesBusy.map(({ t, orders, check }) => (
              <li key={t.id} className="grid gap-2 rounded-2xl border border-line bg-surface p-3">
                <div className="flex items-center gap-2">
                  <span className="grid size-11 place-items-center rounded-xl bg-primary-soft text-[18px] font-black text-primary num">{t.label}</span>
                  <div className="flex-1">
                    <p className="text-[13px] text-muted">الشيك</p>
                    {check ? <Money value={check.total} className="text-[17px] font-bold" /> : <span className="text-muted">—</span>}
                  </div>
                  <Button size="sm" variant="ghost" icon={<Megaphone />} onClick={() => setServiceFor(t.id)} aria-label="نادي الخدمات للترابيزة" />
                </div>
                <ul className="grid gap-1.5">
                  {orders.map((o) => {
                    const st = STAGE[h.stageOf(o)];
                    const m = minsLeft(h.dueOf(o.id));
                    return (
                      <li key={o.id} className="flex items-center gap-2 rounded-xl bg-surface-2 px-2.5 py-1.5 text-[14px]">
                        <span className="font-bold" dir="ltr">#{o.number}</span>
                        <Badge tone={st.tone} size="sm">{st.label}</Badge>
                        <span className="flex-1" />
                        {m !== null && h.stageOf(o) !== "ready" ? <span className="flex items-center gap-1 text-[13px] text-muted"><Clock className="size-3.5" />{m ? `${m} د` : "دلوقتي"}</span> : null}
                      </li>
                    );
                  })}
                </ul>
                {full ? <Button variant="outline" icon={<Plus />} onClick={() => nav(`/pos?table=${t.id}`)}>زوّد على الطلب / الشيك</Button> : null}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={<UtensilsCrossed />} title="مفيش ترابيزات مشغولة" />
        )}
      </section>

      <Dialog open={!!placing} onClose={() => (setPlacing(null), setPick(null))} title={placing ? `طلب #${placing.order.number}: الزبون قاعد فين؟` : ""}
        footer={<Button size="lg" variant="brass" icon={<MapPin />} disabled={!pick || pick === "__new"} onClick={() => void place()}>ثبّت المكان</Button>}>
        <TableGrid value={pick} onPick={setPick} />
      </Dialog>
      <Dialog open={pick === "__new" && !placing} onClose={() => setPick(null)} title="اختار الترابيزة">
        <TableGrid value={null} busy={new Set(tablesBusy.map((x) => x.t.id))} onPick={(id) => (setPick(null), nav(`/pos?table=${id}`))} />
      </Dialog>
      <CallServiceDialog open={serviceFor !== false} onClose={() => setServiceFor(false)} tableId={serviceFor || null} />
    </div>
  );
}

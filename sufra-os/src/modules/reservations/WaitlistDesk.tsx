/**
 * Staff waitlist desk (/reservations/desk, "reservations.view"; actions need "reservations.manage").
 * Walk-in queue with quoted wait + hold timer, "table ready" by WhatsApp / SMS link (no API key: the staff phone sends it),
 * seat → hands off to the floor (seatReservation opens the check), no-show after the hold, and the online "notify me" list.
 * Pure logic: ./waitlistDesk.ts · online list storage: ./waitlistStore.ts
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Armchair, BellRing, CalendarCheck2, CalendarPlus, Clock, Globe, Hourglass, ListOrdered, MessageCircle, MessageSquareText, Percent, RefreshCw, UserX, X } from "lucide-react";
import { useBranch, useSession } from "@/auth/session";
import { useDb, useLive, useRepo } from "@/data/hooks";
import type { Reservation } from "@/data/types";
import { guestSettingsOf } from "@/data/guestTypes";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { nowIso } from "@/lib/time";
import { Badge, Button, Card, EmptyState, StatTile, Tabs, useToast } from "@/ui";
import { PageHeader } from "@/shell/PageHeader";
import { defaultDuration } from "@/modules/floor/core/reservations";
import { useFloorData } from "@/modules/floor/useFloor";
import { isoDate } from "./booking";
import { LIVE, sameDay, seatReservation, setStatus, useWeekReservations } from "./useRes";
import { deskStats, notifyLinks, queueRows, readyText, slotFreeText, sortOnline, type OnlineWaitEntry, type OnlineWaitStatus } from "./waitlistDesk";
import { waitlistStore } from "./waitlistStore";

type Tab = "queue" | "online";
const ONLINE_TONE: Record<OnlineWaitStatus, "warn" | "info" | "ok" | "neutral"> = { waiting: "warn", notified: "info", booked: "ok", expired: "neutral", cancelled: "neutral" };

export default function WaitlistDesk() {
  const { L, loc, lang } = useT();
  const db = useDb();
  const repo = useRepo();
  const session = useSession();
  const branch = useBranch();
  const nav = useNavigate();
  const { toast } = useToast();
  const floor = useFloorData();
  const settings = useLive("settings");
  const holdMin = guestSettingsOf(settings.data[0]?.guest).booking.waitlistHoldMin;
  const canManage = session.can("reservations.manage");
  const today = isoDate(new Date());
  const { week, waiting } = useWeekReservations(today);
  const [tab, setTab] = useState<Tab>("queue");
  const [busy, setBusy] = useState<string | null>(null);
  const [online, setOnline] = useState<OnlineWaitEntry[]>([]);
  const [onlineErr, setOnlineErr] = useState(false);
  const place = session.restaurant ? loc(session.restaurant.name) : "";
  const restaurantId = session.restaurant?.id ?? "";
  const slug = session.restaurant?.slug ?? "";
  const store = useMemo(() => waitlistStore(repo, restaurantId, slug), [repo, restaurantId, slug]);
  const l = lang === "ar" ? "ar" : "en";

  const loadOnline = useCallback(() => {
    store
      .list(today)
      .then((x) => {
        setOnline(sortOnline(x, today));
        setOnlineErr(false);
      })
      .catch(() => setOnlineErr(true));
  }, [store, today]);
  useEffect(loadOnline, [loadOnline]);

  const labels = useMemo(() => new Map(floor.allTables.map((x) => [x.id, x.label])), [floor.allTables]);
  const allLive = useMemo(() => [...floor.reservations, ...week].filter((x, i, a) => LIVE.includes(x.status) && a.findIndex((y) => y.id === x.id) === i), [floor.reservations, week]);
  const rows = useMemo(() => queueRows(waiting, floor.now, holdMin), [waiting, floor.now, holdMin]);
  const todayRes = useMemo(() => [...week.filter((x) => sameDay(x.arrivedAt ?? x.startsAt, today)), ...waiting], [week, waiting, today]);
  const stats = useMemo(() => deskStats(todayRes, online), [todayRes, online]);

  const run = async (id: string, fn: () => Promise<void>) => {
    setBusy(id);
    try {
      await fn();
    } catch (e) {
      toast({ title: (e as Error).message === "no_table" ? L("مفيش ترابيزة فاضية تكفيهم دلوقتي", "No free table fits them right now") : L("حصلت مشكلة", "Something went wrong"), tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const markNotified = (w: Reservation) => run(w.id, async () => {
    await db.update("reservations", w.id, { notifiedAt: nowIso() } as Partial<Reservation>);
    await db.audit("reservation.notified", "reservations", w.id);
  });
  const seat = (w: Reservation) => run(w.id, async () => {
    const tables = await seatReservation(db, w, floor.view.layout, allLive, floor.checks);
    toast({ title: L(`اتقعدوا على ${tables.map((x) => labels.get(x)).join(" + ")}`, `Seated at ${tables.map((x) => labels.get(x)).join(" + ")}`), tone: "success", action: { label: L("افتح الصالة", "Open floor"), onClick: () => nav("/floor") } });
  });
  const noShow = (w: Reservation) => run(w.id, () => setStatus(db, w, "no_show"));

  const onlineSet = (e: OnlineWaitEntry, s: OnlineWaitStatus) => run(e.id, async () => {
    await store.setStatus(e.id, s);
    loadOnline();
  });
  const bookOnline = (e: OnlineWaitEntry) => run(e.id, async () => {
    if (!branch) throw new Error("no_branch");
    const [y, m, d] = e.wantedDate.split("-").map(Number);
    const [hh, mm] = (e.wantedTime ?? "20:00").split(":").map(Number);
    await db.insert("reservations", {
      branchId: branch.id, customerId: null, name: e.name, phone: e.phone, party: e.party, startsAt: new Date(y, m - 1, d, hh, mm).toISOString(), durationMin: defaultDuration(e.party), tableIds: [],
      status: "confirmed", note: e.note, tags: [], source: "online", quotedWaitMin: null, deposit: 0, depositPaid: false, arrivedAt: null, seatedAt: null,
    } as never);
    await store.setStatus(e.id, "booked");
    loadOnline();
    toast({ title: L("اتحجزلهم — ابعتلهم تأكيد", "Booked — send them a confirmation"), tone: "success" });
  });

  const pct = (n: number | null) => (n === null ? "—" : `${n}%`);
  const min = (n: number | null) => (n === null ? "—" : L(`${n} د`, `${n} min`));

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <PageHeader
        icon={<ListOrdered />}
        kicker={L("الحجوزات", "Reservations")}
        title={L("مكتب الانتظار", "Waitlist desk")}
        subtitle={L("الدور، الوقت المتوقع، بلّغهم لما الترابيزة تجهز، وقعّدهم على الصالة", "The queue, quoted waits, tell guests when their table is ready, then seat them on the floor")}
        actions={<Button variant="secondary" size="sm" icon={<CalendarCheck2 />} onClick={() => nav("/reservations")}>{L("كل الحجوزات", "All bookings")}</Button>}
      />

      <section aria-label={L("أرقام النهارده", "Today's numbers")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} icon={<Hourglass />} tone="warn" label={L("مستنيين دلوقتي", "Waiting now")} value={<span className="num">{stats.waitingNow}</span>} sub={L(`${stats.seated} اتقعدوا · ${stats.left} مشيوا`, `${stats.seated} seated · ${stats.left} left`)} />
        <StatTile index={1} icon={<Clock />} tone="primary" label={L("متوسط الانتظار", "Average wait")} value={<span className="num">{min(stats.avgWaitMin)}</span>} sub={L(`المتوقع ${min(stats.avgQuotedMin)}`, `quoted ${min(stats.avgQuotedMin)}`)} />
        <StatTile index={2} icon={<Percent />} tone="ok" label={L("في الميعاد", "Seated on time")} value={<span className="num">{pct(stats.onTimePct)}</span>} sub={L("خلال المتوقع + ٥ دقايق", "within quote + 5 min")} />
        <StatTile index={3} icon={<Globe />} tone="info" label={L("قايمة أونلاين", "Online list")} value={<span className="num">{stats.onlineWaiting}</span>} sub={L(`${stats.onlineBooked} اتحجزوا · تحويل ${pct(stats.conversionPct)}`, `${stats.onlineBooked} booked · ${pct(stats.conversionPct)} converted`)} />
      </section>

      <Tabs
        value={tab}
        onChange={setTab}
        label={L("القوايم", "Lists")}
        items={[
          { value: "queue" as Tab, label: L(`الدور (${rows.length})`, `Walk-in queue (${rows.length})`), icon: <ListOrdered className="size-4" /> },
          { value: "online" as Tab, label: L(`بلّغني أونلاين (${stats.onlineWaiting})`, `Online notify-me (${stats.onlineWaiting})`), icon: <Globe className="size-4" /> },
        ]}
      />

      {tab === "queue" ? (
        rows.length ? (
          <ol className="space-y-2.5">
            {rows.map((q) => {
              const w = q.r;
              const links = w.phone ? notifyLinks(w.phone, readyText({ name: w.name, place, holdMin, lang: l })) : { whatsapp: null, sms: null };
              const pctBar = Math.min(100, (q.waitedMin / Math.max(1, q.quotedMin)) * 100);
              return (
                <li key={w.id}>
                  <Card className="relative overflow-hidden p-3.5">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="num grid size-11 shrink-0 place-items-center rounded-2xl bg-surface-3 text-[18px] font-bold" aria-label={L(`رقم ${q.position}`, `Position ${q.position}`)}>{q.position}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[16px] font-bold">{w.name}{w.pager ? <span className="num ms-2 text-[13px] text-muted">#{w.pager}</span> : null}</p>
                        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
                          <span>{L(`${w.party} أفراد`, `${w.party} guests`)}</span>
                          <span className={cn("font-semibold", q.over ? "text-danger" : "text-ink-2")}>
                            {L("استنوا", "Waited")} <span className="num" dir="ltr">{`${q.waitedMin}′ / ${q.quotedMin}′`}</span>
                          </span>
                          {q.over ? <Badge tone="danger" size="sm">{L("عدّى المتوقع", "Over quote")}</Badge> : null}
                          {q.holdLeftMin !== null ? (
                            <Badge tone={q.canNoShow ? "danger" : "info"} size="sm" icon={<BellRing />}>
                              {q.canNoShow ? L("خلص وقت الحجز", "Hold expired") : L(`اتبلّغوا · فاضل ${q.holdLeftMin} د`, `Notified · ${q.holdLeftMin} min left`)}
                            </Badge>
                          ) : null}
                        </p>
                      </div>
                      {canManage ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {links.whatsapp ? (
                            <a href={links.whatsapp} target="_blank" rel="noreferrer" onClick={() => void markNotified(w)} className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-ok-soft px-3 text-[13.5px] font-semibold text-ok hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ok">
                              <MessageCircle className="size-4" /> {L("واتساب", "WhatsApp")}
                            </a>
                          ) : null}
                          {links.sms ? (
                            <a href={links.sms} onClick={() => void markNotified(w)} className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-surface-3 px-3 text-[13.5px] font-semibold text-ink-2 hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                              <MessageSquareText className="size-4" /> SMS
                            </a>
                          ) : null}
                          <Button size="md" icon={<Armchair />} loading={busy === w.id} onClick={() => void seat(w)}>{L("قعّدهم", "Seat")}</Button>
                          <Button size="md" variant={q.canNoShow ? "danger-soft" : "ghost"} icon={<UserX />} disabled={busy === w.id} onClick={() => void noShow(w)} title={q.canNoShow ? undefined : L("لسه وقت الحجز ماخلصش", "The hold hasn't run out yet")}>
                            {L("ماجوش", "No-show")}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                    <div className="absolute inset-x-0 bottom-0 h-1 bg-surface-3" aria-hidden>
                      <div className={cn("h-full transition-[width] motion-reduce:transition-none", q.over ? "bg-danger" : "bg-primary")} style={{ width: `${pctBar}%` }} />
                    </div>
                  </Card>
                </li>
              );
            })}
          </ol>
        ) : (
          <EmptyState icon={<Hourglass />} title={L("مفيش حد مستني", "Nobody is waiting")} body={L("ضيف الواقفين من شاشة الحجوزات ← قايمة الانتظار", "Add walk-ins from Reservations → Waitlist")} action={<Button variant="secondary" onClick={() => nav("/reservations")}>{L("افتح الحجوزات", "Open reservations")}</Button>} />
        )
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13.5px] text-muted">{L("الناس اللي طلبوا نبلّغهم لو فضيت ترابيزة في يوم مليان", "Guests who asked to hear if a table opens on a full day")}</p>
            <Button size="sm" variant="ghost" icon={<RefreshCw />} onClick={loadOnline}>{L("تحديث", "Refresh")}</Button>
          </div>
          {onlineErr ? <p role="alert" className="rounded-xl bg-danger-soft p-3 text-[13.5px] text-danger">{L("مقدرناش نجيب القايمة", "Couldn't load the list")}</p> : null}
          {online.length ? (
            <ul className="space-y-2.5">
              {online.map((e) => {
                const links = notifyLinks(e.phone, slotFreeText({ name: e.name, place, date: e.wantedDate, time: e.wantedTime, lang: l }));
                const open = e.status === "waiting" || e.status === "notified";
                return (
                  <li key={e.id}>
                    <Card className="flex flex-wrap items-center gap-3 p-3.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[16px] font-bold">{e.name}</p>
                        <p className="flex flex-wrap items-center gap-x-3 text-[13px] text-muted">
                          <span className="num" dir="ltr">{e.wantedDate}{e.wantedTime ? ` · ${e.wantedTime.slice(0, 5)}` : ""}</span>
                          <span>{L(`${e.party} أفراد`, `${e.party} guests`)}</span>
                          {e.note ? <span className="truncate">“{e.note}”</span> : null}
                        </p>
                      </div>
                      <Badge tone={ONLINE_TONE[e.status]} size="sm">{statusLabel(e.status, L)}</Badge>
                      {canManage && open ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {links.whatsapp ? (
                            <a href={links.whatsapp} target="_blank" rel="noreferrer" onClick={() => void onlineSet(e, "notified")} className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-ok-soft px-3 text-[13.5px] font-semibold text-ok hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ok">
                              <MessageCircle className="size-4" /> {L("واتساب", "WhatsApp")}
                            </a>
                          ) : null}
                          {links.sms ? (
                            <a href={links.sms} onClick={() => void onlineSet(e, "notified")} className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-surface-3 px-3 text-[13.5px] font-semibold text-ink-2 hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                              <MessageSquareText className="size-4" /> SMS
                            </a>
                          ) : null}
                          <Button size="md" icon={<CalendarPlus />} loading={busy === e.id} onClick={() => void bookOnline(e)}>{L("احجزلهم", "Book")}</Button>
                          <Button size="md" variant="ghost" icon={<X />} disabled={busy === e.id} onClick={() => void onlineSet(e, "cancelled")}>{L("شيل", "Remove")}</Button>
                        </div>
                      ) : null}
                    </Card>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState compact icon={<Globe />} title={L("القايمة فاضية", "The list is empty")} body={L("لما يوم يتملى، صفحة الحجز بتعرض على الضيف يسيب رقمه هنا", "When a day is full, the booking page offers guests to leave their number here")} />
          )}
        </div>
      )}
    </div>
  );
}

function statusLabel(s: OnlineWaitStatus, L: (ar: string, en: string) => string) {
  switch (s) {
    case "waiting": return L("مستني", "Waiting");
    case "notified": return L("اتبلّغ", "Notified");
    case "booked": return L("اتحجز", "Booked");
    case "expired": return L("فات", "Expired");
    default: return L("اتشال", "Removed");
  }
}

/**
 * شاشة الهوست (host stand): the live floor + arrivals board, waitlist with honest quotes, pager / QR ticket,
 * walk-in seating with the best-table suggestion (party size, section load, predicted free time), and
 * "table ready" signals from the bussers.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Armchair, BellRing, CalendarClock, Check, ConciergeBell, Crown, Hourglass, MessageCircle, MessageSquareText, Minus, Plus, Printer, ShieldAlert, Sparkles, Ticket, Timer, UserCheck, UserPlus, UserX, Users, X } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { Reservation } from "@/data/types";
import { useDict, useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { nowIso, startOfDay } from "@/lib/time";
import { qrSvg } from "@/lib/receipt/qr";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Button, Card, Dialog, IconButton, Input, Segmented, Sheet, Spinner, Switch, useHotkeys, useReduced, useToast } from "@/ui";
import { AlertToggle } from "@/modules/cc/hall/staffUi";
import { cmdDict } from "@/modules/floor/cmdDict";
import { useCommand } from "@/modules/floor/command";
import { Forecast } from "@/modules/floor/CommandRail";
import { useHostBrain, type Suggestion } from "@/modules/floor/hostBrain";
import { seatU, useLiveUndo } from "@/modules/floor/liveOps";
import { defaultDuration } from "@/modules/floor/core/reservations";
import { useFloorData, useFormatters } from "@/modules/floor/useFloor";
import { normalizePhone } from "@/modules/reservations/booking";
import "@/modules/floor/floor.css";

const FloorPage = lazy(() => import("@/modules/floor/FloorPage"));

type Tab = "arrivals" | "waitlist" | "ready";

export default function HostPage() {
  const c = useDict(cmdDict);
  const { loc } = useT();
  const db = useDb();
  const session = useSession();
  const { toast } = useToast();
  const data = useFloorData();
  const cmd = useCommand(data);
  const brain = useHostBrain(data, cmd);
  const { fmtTime } = useFormatters();
  const live = useLiveUndo(useMemo(() => ({ undo: c("undo"), undone: c("undone"), failed: c("failed"), cantUndo: c("cantUndo") }), [c]));
  const [tab, setTab] = useState<Tab>("arrivals");
  const [walkin, setWalkin] = useState(false);
  const [highlight, setHighlight] = useState<Set<string> | undefined>(undefined);
  const [ticket, setTicket] = useState<Reservation | null>(null);
  const restaurantName = session.restaurant ? loc(session.restaurant.name) : "";
  const labels = useMemo(() => new Map(data.allTables.map((x) => [x.id, x.label])), [data.allTables]);
  const from = useMemo(() => startOfDay().toISOString(), []);
  const to = useMemo(() => new Date(startOfDay().getTime() + 86_400_000).toISOString(), []);
  const bq = data.branch ? { branchId: data.branch.id } : {};
  const today = (useLive("reservations", { where: { ...bq, status: ["pending", "confirmed"] }, gte: { startsAt: from }, lte: { startsAt: to }, orderBy: [{ field: "startsAt" }] }).data as Reservation[]).filter((r) => Date.parse(r.startsAt) > data.now - 3 * 3600_000);
  const waiting = cmd.waiting;

  const free = [...data.view.tables.values()].filter((x) => x.state === "free").length;
  const soon = [...cmd.intel.entries()].filter(([id, x]) => x.freeAt != null && x.freeIn <= 15 && data.view.tables.get(id)?.check?.tableIds[0] === id).length;

  // "table ready" signal: a table that turns from dirty to free pings the host
  const prev = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    const now = new Map([...data.view.tables.values()].map((x) => [x.table.id, x.state]));
    if (prev.current)
      for (const [id, st] of now)
        if (st === "free" && prev.current.get(id) === "dirty") {
          const label = data.view.tables.get(id)?.table.label ?? "";
          toast({ title: c("host.newReady", { t: label }), tone: "success" });
        }
    prev.current = now;
  }, [data.view, toast, c]);

  useHotkeys({ w: () => setWalkin(true) }, { descriptions: { w: { ar: "زبون ماشي", en: "Walk-in" } } });

  const seat = (s: Suggestion, party: number, extra: { reservationId?: string | null; customerId?: string | null } = {}) =>
    live.run(c("done.seat", { t: s.labels.join(" + ") }), () => seatU(db, { tableIds: s.tableIds, guests: party, waiterId: s.waiterId, reservationId: extra.reservationId ?? null, customerId: extra.customerId ?? null }));

  const waLink = (r: Pick<Reservation, "phone" | "name">) => `https://wa.me/${normalizePhone(r.phone).replace(/^0/, "20")}?text=${encodeURIComponent(c("host.readyMsg", { name: r.name, place: restaurantName }))}`;
  const smsLink = (r: Pick<Reservation, "phone" | "name">) => `sms:${normalizePhone(r.phone)}?body=${encodeURIComponent(c("host.readyMsg", { name: r.name, place: restaurantName }))}`;

  return (
    <div className="fl-root grid gap-4">
      <PageHeader
        icon={<ConciergeBell />}
        title={c("host.title")}
        subtitle={c("host.sub", { free, soon, wait: waiting.length })}
        actions={
          <div className="flex flex-wrap gap-2">
            <AlertToggle kind="host" />
            <Button size="lg" icon={<UserPlus />} onClick={() => setWalkin(true)}>
              {c("host.walkin")}
            </Button>
          </div>
        }
      />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_25rem]">
        <div className="min-w-0">
          <Suspense fallback={<Spinner />}>
            <FloorPage embedded initialMode="live" hideRail highlight={highlight} />
          </Suspense>
        </div>
        <Card className="flex min-h-0 flex-col overflow-hidden p-0 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-7rem)]">
          <div className="border-b border-line p-2">
            <Segmented
              block
              label={c("host.title")}
              value={tab}
              onChange={setTab}
              options={[
                { value: "arrivals", label: `${c("host.arrivals")}${today.length ? ` · ${today.length}` : ""}` },
                { value: "waitlist", label: `${c("host.waitlist")}${waiting.length ? ` · ${waiting.length}` : ""}` },
                { value: "ready", label: c("host.ready") },
              ]}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2.5 thin-scrollbar">
            {tab === "arrivals" ? (
              <Arrivals list={today} now={data.now} brain={brain} cmd={cmd} view={data.view} labels={labels} fmtTime={fmtTime} onSeat={seat} onHighlight={setHighlight} waLink={waLink} />
            ) : tab === "waitlist" ? (
              <Waitlist list={waiting} now={data.now} brain={brain} onSeat={seat} onHighlight={setHighlight} waLink={waLink} smsLink={smsLink} onTicket={setTicket} onAdd={() => setWalkin(true)} />
            ) : (
              <ReadyTab data={data} cmd={cmd} />
            )}
          </div>
        </Card>
      </div>

      <WalkIn open={walkin} onClose={() => (setWalkin(false), setHighlight(undefined))} brain={brain} waiting={waiting} onSeat={seat} onHighlight={setHighlight} onTicket={setTicket} />
      <TicketDialog r={ticket} onClose={() => setTicket(null)} restaurantName={restaurantName} slug={session.restaurant?.slug ?? ""} />
    </div>
  );
}

/* ───────────── arrivals ───────────── */

function Flags({ r }: { r: Reservation }) {
  const c = useDict(cmdDict);
  return (
    <>
      {r.tags.includes("vip") ? (
        <Badge tone="brass" size="sm" icon={<Crown />}>
          {c("vip")}
        </Badge>
      ) : null}
      {r.tags.includes("birthday") ? <Badge tone="info" size="sm">{c("birthday")}</Badge> : null}
      {r.allergies ? (
        <Badge tone="danger" size="sm" icon={<ShieldAlert />}>
          {r.allergies}
        </Badge>
      ) : null}
    </>
  );
}

function Arrivals({ list, now, brain, cmd, view, labels, fmtTime, onSeat, onHighlight, waLink }: { list: Reservation[]; now: number; brain: ReturnType<typeof useHostBrain>; cmd: ReturnType<typeof useCommand>; view: ReturnType<typeof useFloorData>["view"]; labels: Map<string, string>; fmtTime: (iso: string) => string; onSeat: (s: Suggestion, party: number, extra?: { reservationId?: string | null; customerId?: string | null }) => Promise<boolean>; onHighlight: (s: Set<string> | undefined) => void; waLink: (r: Reservation) => string }) {
  const c = useDict(cmdDict);
  const { t } = useT();
  const db = useDb();
  const reduced = useReduced();
  const { toast } = useToast();
  if (!list.length)
    return (
      <div className="space-y-4">
        <p className="px-4 py-8 text-center text-[14px] text-muted">{c("host.noArrivals")}</p>
        <Forecast cmd={cmd} view={view} compact />
      </div>
    );
  return (
    <ul className="grid gap-2">
      <AnimatePresence initial={false}>
        {list.map((r) => {
          const mins = Math.round((Date.parse(r.startsAt) - now) / 60000);
          const late = mins < -5;
          const arrived = !!r.arrivedAt;
          const own = r.tableIds.length && r.tableIds.every((id) => brain.candidates.some((x) => x.tableIds.length === 1 && x.tableIds[0] === id && x.freeIn === 0));
          const best = own ? null : brain.suggest(r.party, { maxWait: 0 })[0] ?? null;
          const s: Suggestion | null = own ? { tableIds: r.tableIds, labels: r.tableIds.map((id) => labels.get(id) ?? "?"), capacity: 0, zoneId: "", waiterId: null, freeIn: 0, bookingIn: null, score: 0, reasons: [] } : best;
          return (
            <motion.li key={r.id} layout={!reduced} initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }}>
              <div className={cn("rounded-2xl border bg-surface p-3 shadow-sf-sm", late && !arrived ? "border-danger/50" : arrived ? "border-ok/50" : "border-line")} onMouseEnter={() => s && onHighlight(new Set(s.tableIds))} onMouseLeave={() => onHighlight(undefined)}>
                <div className="flex items-start gap-2.5">
                  <span className={cn("grid w-[4.75rem] shrink-0 place-items-center rounded-xl px-1 py-1.5 text-center", late && !arrived ? "bg-danger-soft text-danger" : arrived ? "bg-ok-soft text-ok" : "bg-surface-3 text-ink-2")}>
                    <span className="num text-[14px] font-bold leading-tight" dir="ltr">{fmtTime(r.startsAt)}</span>
                    <span className="text-[10.5px] font-semibold leading-tight">{arrived ? c("host.arrived") : late ? c("host.lateBy", { n: -mins }) : c("host.dueIn", { n: Math.max(0, mins) })}</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-bold">{r.name}</p>
                    <p className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted">
                      <span className="inline-flex items-center gap-1">
                        <Users className="size-3.5" /> {r.party}
                      </span>
                      {r.tableIds.length ? <span>· {t("common.table", { n: r.tableIds.map((id) => labels.get(id) ?? "?").join("+") })}</span> : null}
                      <Flags r={r} />
                    </p>
                    {r.note ? <p className="mt-0.5 line-clamp-1 text-[12px] text-faint">{r.note}</p> : null}
                  </div>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {!arrived ? (
                    <Button size="sm" variant="secondary" icon={<UserCheck />} onClick={() => void db.update("reservations", r.id, { arrivedAt: nowIso() })}>
                      {c("host.arrived")}
                    </Button>
                  ) : null}
                  {s ? (
                    <Button size="sm" icon={<Armchair />} onClick={() => void onSeat(s, r.party, { reservationId: r.id, customerId: r.customerId })}>
                      {c("host.seat")} {own ? "" : `· ${s.labels.join("+")}`}
                    </Button>
                  ) : null}
                  {late && !arrived ? (
                    <Button
                      size="sm"
                      variant="danger-soft"
                      icon={<UserX />}
                      onClick={() =>
                        void db.update("reservations", r.id, { status: "no_show" }).then(() =>
                          toast({ title: `${r.name} · ${c("host.noShow")}`, tone: "warn", action: { label: c("undo"), onClick: () => void db.update("reservations", r.id, { status: r.status }) } }),
                        )
                      }
                    >
                      {c("host.noShow")}
                    </Button>
                  ) : null}
                  {r.phone ? (
                    <a href={waLink(r)} target="_blank" rel="noreferrer" aria-label="WhatsApp" className="grid size-9 place-items-center rounded-xl bg-ok-soft text-ok hover:brightness-95">
                      <MessageCircle className="size-4" />
                    </a>
                  ) : null}
                </div>
              </div>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}

/* ───────────── waitlist ───────────── */

function Waitlist({ list, now, brain, onSeat, onHighlight, waLink, smsLink, onTicket, onAdd }: { list: Reservation[]; now: number; brain: ReturnType<typeof useHostBrain>; onSeat: (s: Suggestion, party: number, extra?: { reservationId?: string | null; customerId?: string | null }) => Promise<boolean>; onHighlight: (s: Set<string> | undefined) => void; waLink: (r: Reservation) => string; smsLink: (r: Reservation) => string; onTicket: (r: Reservation) => void; onAdd: () => void }) {
  const c = useDict(cmdDict);
  const db = useDb();
  const reduced = useReduced();
  const { toast } = useToast();
  if (!list.length)
    return (
      <div className="grid place-items-center gap-3 px-4 py-10 text-center">
        <Hourglass className="size-8 text-faint" />
        <p className="text-[14px] font-semibold text-muted">{c("host.empty")}</p>
        <Button icon={<UserPlus />} onClick={onAdd}>
          {c("host.walkin")}
        </Button>
      </div>
    );
  const taken = new Set<string>();
  return (
    <ul className="grid gap-2">
      <AnimatePresence initial={false}>
        {list.map((w, i) => {
          const waited = Math.max(0, Math.floor((now - Date.parse(w.arrivedAt ?? w.createdAt)) / 60000));
          const q = w.quotedWaitMin ?? 0;
          const over = q > 0 && waited > q;
          const best = brain.suggest(w.party, { exclude: taken, maxWait: 0 })[0] ?? null;
          if (best) best.tableIds.forEach((id) => taken.add(id));
          const pct = q ? Math.min(100, (waited / q) * 100) : 100;
          return (
            <motion.li key={w.id} layout={!reduced} initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }}>
              <div className="relative overflow-hidden rounded-2xl border border-line bg-surface p-3 shadow-sf-sm" onMouseEnter={() => best && onHighlight(new Set(best.tableIds))} onMouseLeave={() => onHighlight(undefined)}>
                <div className="flex items-center gap-2.5">
                  <span className="num grid size-11 shrink-0 place-items-center rounded-xl bg-surface-3 text-[17px] font-bold">{w.pager || i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-bold">{w.name}</p>
                    <p className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
                      <span className="inline-flex items-center gap-1 text-muted">
                        <Users className="size-3.5" /> {w.party}
                      </span>
                      <span className={cn("num font-semibold", over ? "text-danger" : "text-ink-2")}>{c("host.waited", { n: waited, q })}</span>
                      <Flags r={w} />
                    </p>
                  </div>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  {best ? (
                    <Button size="sm" icon={<Armchair />} onClick={() => void onSeat(best, w.party, { reservationId: w.id })}>
                      {c("host.seatHere")} · {best.labels.join("+")}
                    </Button>
                  ) : (
                    <span className="text-[12px] font-semibold text-muted">{c("host.noFit")}</span>
                  )}
                  {w.phone ? (
                    <>
                      <a href={waLink(w)} target="_blank" rel="noreferrer" aria-label={c("host.notify")} title={c("host.notify")} className="grid size-9 place-items-center rounded-xl bg-ok-soft text-ok hover:brightness-95">
                        <MessageCircle className="size-4" />
                      </a>
                      <a href={smsLink(w)} aria-label={c("host.sms")} title={c("host.sms")} className="grid size-9 place-items-center rounded-xl bg-surface-3 text-ink-2 hover:bg-line">
                        <MessageSquareText className="size-4" />
                      </a>
                    </>
                  ) : null}
                  <IconButton size="sm" variant="secondary" label={c("host.ticket")} onClick={() => onTicket(w)}>
                    <Ticket />
                  </IconButton>
                  <IconButton
                    size="sm"
                    label={c("host.left")}
                    onClick={() =>
                      void db.update("reservations", w.id, { status: "cancelled" }).then(() => toast({ title: `${w.name} · ${c("host.left")}`, tone: "warn", action: { label: c("undo"), onClick: () => void db.update("reservations", w.id, { status: "waiting" }) } }))
                    }
                  >
                    <X />
                  </IconButton>
                </div>
                <div className="absolute inset-x-0 bottom-0 h-1 bg-surface-3">
                  <div className={cn("h-full transition-[width] duration-700", over ? "bg-danger" : pct > 75 ? "bg-warn" : "bg-ok")} style={{ width: `${pct}%` }} />
                </div>
              </div>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}

/* ───────────── ready ───────────── */

function ReadyTab({ data, cmd }: { data: ReturnType<typeof useFloorData>; cmd: ReturnType<typeof useCommand> }) {
  const c = useDict(cmdDict);
  const { t } = useT();
  const freeNow = [...data.view.tables.values()]
    .filter((x) => x.state === "free")
    .map((x) => ({ x, since: x.table.statusSince ? Math.max(0, Math.round((data.now - Date.parse(x.table.statusSince)) / 60000)) : null }))
    .sort((a, b) => (a.since ?? 999) - (b.since ?? 999));
  const freeing = [...cmd.intel.entries()]
    .filter(([id, i]) => i.freeAt != null && data.view.tables.get(id)?.check?.tableIds[0] === id)
    .sort((a, b) => a[1].freeIn - b[1].freeIn)
    .slice(0, 8);
  return (
    <div className="space-y-4">
      <section>
        <h3 className="mb-2 flex items-center gap-2 text-[14px] font-bold">
          <Sparkles className="size-4 text-ok" /> {c("host.readyList")}
        </h3>
        {freeNow.length ? (
          <ul className="grid grid-cols-3 gap-2">
            {freeNow.map(({ x, since }) => (
              <li key={x.table.id} className={cn("rounded-2xl border-2 bg-surface p-2.5 text-center", since != null && since <= 15 ? "border-ok" : "border-line")}>
                <div className="font-display text-[22px] font-bold">{x.table.label}</div>
                <div className="text-[11.5px] text-muted">{t("common.guests", { n: x.capacity })}</div>
                {since != null && since <= 15 ? <div className="mt-0.5 text-[11px] font-bold text-ok">{c("host.ready")}</div> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-3 text-center text-[13px] text-muted">{c("host.nothingReady")}</p>
        )}
      </section>
      <section>
        <h3 className="mb-2 flex items-center gap-2 text-[14px] font-bold">
          <Timer className="size-4 text-info" /> {c("host.freeing")}
        </h3>
        <ul className="grid gap-1.5">
          {freeing.map(([id, i]) => {
            const x = data.view.tables.get(id)!;
            return (
              <li key={id} className="flex items-center gap-2.5 rounded-xl bg-surface-2 px-3 py-2">
                <span className="font-display text-[17px] font-bold">{x.table.label}</span>
                <span className="text-[12.5px] text-muted">{t("common.guests", { n: x.capacity })}</span>
                <span className={cn("ms-auto num text-[13px] font-bold", i.freeIn <= 15 ? "text-ok" : "text-info")}>{c("freeIn", { n: i.freeIn })}</span>
              </li>
            );
          })}
        </ul>
      </section>
      <Forecast cmd={cmd} view={data.view} compact />
    </div>
  );
}

/* ───────────── walk-in ───────────── */

function WalkIn({ open, onClose, brain, waiting, onSeat, onHighlight, onTicket }: { open: boolean; onClose: () => void; brain: ReturnType<typeof useHostBrain>; waiting: Reservation[]; onSeat: (s: Suggestion, party: number, extra?: { reservationId?: string | null; customerId?: string | null }) => Promise<boolean>; onHighlight: (s: Set<string> | undefined) => void; onTicket: (r: Reservation) => void }) {
  const c = useDict(cmdDict);
  const db = useDb();
  const session = useSession();
  const [party, setParty] = useState(2);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [pager, setPager] = useState("");
  const [allergies, setAllergies] = useState("");
  const [vip, setVip] = useState(false);
  const suggestions = useMemo(() => (open ? brain.suggest(party, { maxWait: 0 }) : []), [open, brain, party]);
  const quote = useMemo(() => brain.quote(party, waiting.map((w) => w.party)), [brain, party, waiting]);
  useEffect(() => {
    if (open) onHighlight(suggestions[0] ? new Set(suggestions[0].tableIds) : undefined);
  }, [open, suggestions, onHighlight]);
  const reset = () => {
    setName("");
    setPhone("");
    setPager("");
    setAllergies("");
    setVip(false);
    setParty(2);
  };
  const addToWait = async () => {
    const branchId = session.branchId;
    if (!branchId) return;
    const n = waiting.length + 1;
    const row = await db.insert("reservations", {
      branchId, customerId: null, name: name.trim() || `${c("host.walkin")} ${n}`, phone: phone ? normalizePhone(phone) : "", party, startsAt: nowIso(), durationMin: defaultDuration(party), tableIds: [],
      status: "waiting", note: "", tags: vip ? ["vip"] : [], source: "walk_in", quotedWaitMin: quote ?? 30, deposit: 0, depositPaid: false, arrivedAt: nowIso(), seatedAt: null, pager: pager || String(n), allergies: allergies.trim() || null,
    } as never);
    reset();
    onClose();
    onTicket(row as Reservation);
  };
  return (
    <Sheet open={open} onClose={onClose} title={c("host.walkin")} size="md">
      <div className="space-y-4 pb-3">
        <div>
          <p className="mb-2 text-[14px] font-bold">{c("host.party")}</p>
          <div className="flex flex-wrap items-center gap-2">
            {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
              <button key={n} type="button" onClick={() => setParty(n)} className={cn("num grid size-13 place-items-center rounded-2xl border-2 text-[19px] font-bold transition-colors", party === n ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface hover:border-line-strong")}>
                {n}
              </button>
            ))}
            <span className="inline-flex items-center gap-1 rounded-2xl border border-line p-1">
              <IconButton size="sm" label="−" onClick={() => setParty((p) => Math.max(1, p - 1))}>
                <Minus />
              </IconButton>
              <span className="num w-8 text-center text-[17px] font-bold">{party}</span>
              <IconButton size="sm" label="+" onClick={() => setParty((p) => Math.min(40, p + 1))}>
                <Plus />
              </IconButton>
            </span>
          </div>
        </div>

        <section>
          <p className="mb-2 text-[14px] font-bold">{c("host.best")}</p>
          {suggestions.length ? (
            <ul className="grid gap-2">
              {suggestions.map((s, i) => (
                <li key={s.tableIds.join()}>
                  <div className={cn("flex items-center gap-3 rounded-2xl border p-3", i === 0 ? "border-primary bg-primary-soft/40" : "border-line")} onMouseEnter={() => onHighlight(new Set(s.tableIds))}>
                    <span className={cn("grid min-w-12 place-items-center rounded-xl px-2 py-1.5 font-display text-[19px] font-bold", i === 0 ? "bg-primary text-primary-ink" : "bg-surface-3")} dir="ltr">
                      {s.labels.join("+")}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="num block text-[13px] font-semibold text-muted">{s.capacity} {c("lay.seats")}</span>
                      <span className="mt-1 flex flex-wrap gap-1">
                        {s.reasons.map((r) => (
                          <span key={r} className="rounded-full bg-surface-3 px-2 py-0.5 text-[11px] font-bold text-ink-2">
                            {c(`why.${r}`)}
                          </span>
                        ))}
                      </span>
                    </span>
                    <Button size="lg" variant={i === 0 ? "primary" : "secondary"} icon={<Check />} onClick={() => void onSeat(s, party).then((ok) => ok && (reset(), onClose()))}>
                      {c("host.seatHere")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-2xl border border-dashed border-line-strong p-4 text-center text-[14px] text-muted">{c("host.noFit")}</p>
          )}
        </section>

        <section className="space-y-3 rounded-2xl border border-line bg-surface-2/60 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[14px] font-bold">{c("host.addWait")}</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface px-3 py-1 text-[13px] font-bold">
              <Hourglass className="size-4 text-brass" />
              {quote == null ? c("host.quoteNone") : quote === 0 ? c("host.quoteNow") : c("host.quoteMin", { n: quote })}
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input label={c("host.name")} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
            <Input label={c("host.phone")} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" dir="ltr" className="num" />
            <Input label={c("host.pager")} value={pager} onChange={(e) => setPager(e.target.value.replace(/\D/g, ""))} inputMode="numeric" className="num" placeholder={String(waiting.length + 1)} />
            <Input label={c("host.allergies")} value={allergies} onChange={(e) => setAllergies(e.target.value)} />
          </div>
          <Switch checked={vip} onChange={setVip} label={c("host.vip")} />
          <Button block size="lg" variant="secondary" icon={<BellRing />} onClick={() => void addToWait()}>
            {c("host.addWait")}
          </Button>
        </section>
      </div>
    </Sheet>
  );
}

/* ───────────── ticket ───────────── */

function TicketDialog({ r, onClose, restaurantName, slug }: { r: Reservation | null; onClose: () => void; restaurantName: string; slug: string }) {
  const c = useDict(cmdDict);
  const url = typeof location !== "undefined" ? `${location.origin}${import.meta.env.BASE_URL}r/${slug}` : "";
  const svg = useMemo(() => (r ? qrSvg(url, { level: "M" }) : ""), [r, url]);
  return (
    <Dialog
      open={!!r}
      onClose={onClose}
      size="sm"
      title={c("host.ticketFor")}
      footer={
        <Button icon={<Printer />} onClick={() => window.print()}>
          {c("host.print")}
        </Button>
      }
    >
      {r ? (
        <div className="grid place-items-center gap-2 py-2 text-center">
          <p className="text-[14px] font-semibold text-muted">{restaurantName}</p>
          <p className="num font-display text-[64px] font-bold leading-none">{r.pager || "—"}</p>
          <p className="text-[16px] font-bold">
            {r.name} · <Users className="inline size-4" /> {r.party}
          </p>
          <p className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-brass">
            <CalendarClock className="size-4" /> {r.quotedWaitMin ? c("host.quoteMin", { n: r.quotedWaitMin }) : c("host.quoteNow")}
          </p>
          <div className="mt-2 w-44 rounded-xl border border-line bg-white p-2" dangerouslySetInnerHTML={{ __html: svg }} />
          <p className="text-[12.5px] text-muted">{c("host.ticketScan")}</p>
        </div>
      ) : null}
    </Dialog>
  );
}

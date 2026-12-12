/**
 * "اطلبوا سوا" — group ordering on the QR table page. Each phone keeps its own cart (the normal guest cart) and
 * publishes it to the table's group channel; everyone sees the merged cart and any member can send it once all are
 * ready. Transport: BroadcastChannel (same device / local demo) + Supabase Realtime broadcast (cloud). No server
 * state: the order itself goes through the normal guest_place_order flow.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Check, Copy, LogOut, Users } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { loadJSON, saveJSON } from "@/lib/storage";
import { Button, Dialog, Input } from "@/ui";
import type { GuestService } from "../api/service";
import type { CartLine } from "../cart";
import { AVATARS, emptyGroup, groupChannel, groupCode, groupSummary, isGroupCode, mergedCart, parseGroupEvent, pruneIdle, reduceGroup, type GroupEvent, type GroupMember, type GroupState } from "../group";
import { useGuest } from "./context";

type Rt = {
  channel(name: string, opts?: unknown): {
    on(kind: "broadcast", filter: { event: string }, cb: (m: { payload: unknown }) => void): unknown;
    subscribe(): unknown;
    send(m: { type: "broadcast"; event: string; payload: unknown }): unknown;
  };
  removeChannel(c: unknown): unknown;
};

interface Transport {
  send(ev: GroupEvent): void;
  close(): void;
}

function openTransport(name: string, onEvent: (raw: unknown) => void, realtime: unknown): Transport {
  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(name) : null;
  if (bc) bc.onmessage = (e) => onEvent(e.data);
  const client = realtime as Rt | null;
  let ch: ReturnType<Rt["channel"]> | null = null;
  try {
    if (client?.channel) {
      ch = client.channel(name, { config: { broadcast: { self: false } } });
      ch.on("broadcast", { event: "g" }, (m) => onEvent(m.payload));
      ch.subscribe();
    }
  } catch {
    ch = null;
  }
  return {
    send(ev) {
      bc?.postMessage(ev);
      try {
        void ch?.send({ type: "broadcast", event: "g", payload: ev });
      } catch {
        /* offline: the next heartbeat re-sends the full snapshot */
      }
    },
    close() {
      bc?.close();
      if (ch && client) void client.removeChannel(ch);
    },
  };
}

interface Session {
  code: string;
  me: GroupMember;
}

export interface GroupApi {
  session: Session | null;
  state: GroupState;
  start(code?: string): void;
  leave(): void;
  setReady(r: boolean): void;
  ready: boolean;
  /** call after the merged order was placed */
  placed(orderNo: number | null): void;
}

const HEARTBEAT_MS = 15_000;

export function useGroupCart(svc: GuestService, slug: string, table: string, maxMembers: number, idleMin: number): GroupApi {
  const { cart, clearCart, menu } = useGuest();
  const key = `sufra-guest.group.${slug}.${table}`;
  const [session, setSession] = useState<Session | null>(() => loadJSON<Session | null>(key, null));
  const [state, dispatch] = useReducer((s: GroupState, e: GroupEvent | { t: "reset" }) => (e.t === "reset" ? emptyGroup() : e.t === "hello" ? s : reduceGroup(s, e, maxMembers)), undefined, emptyGroup);
  const [ready, setReady] = useState(false);
  const rev = useRef(0);
  const tr = useRef<Transport | null>(null);
  const roundRef = useRef(0);
  roundRef.current = state.round;
  const known = useMemo(() => new Set(menu.items.map((i) => i.id)), [menu.items]);
  const cartRef = useRef<CartLine[]>(cart);
  cartRef.current = cart;
  const readyRef = useRef(ready);
  readyRef.current = ready;

  useEffect(() => saveJSON(key, session), [key, session]);

  const publish = useCallback(() => {
    if (!session || !tr.current) return;
    const ev: GroupEvent = { t: "snap", s: { member: session.me, rev: ++rev.current, at: Date.now(), round: roundRef.current, lines: cartRef.current, ready: readyRef.current } };
    dispatch(ev);
    tr.current.send(ev);
  }, [session]);

  // connect / disconnect
  useEffect(() => {
    if (!session) return;
    const onRaw = (raw: unknown) => {
      const ev = parseGroupEvent(raw, known);
      if (!ev) return;
      if (ev.t === "hello") return publish(); // a new phone: tell it what we have
      if (ev.t === "placed") {
        clearCart();
        setReady(false);
      }
      dispatch(ev);
    };
    tr.current = openTransport(groupChannel(slug, table, session.code), onRaw, svc.realtime);
    tr.current.send({ t: "hello", memberId: session.me.id, at: Date.now() });
    publish();
    const hb = window.setInterval(publish, HEARTBEAT_MS);
    return () => {
      window.clearInterval(hb);
      tr.current?.close();
      tr.current = null;
    };
  }, [session, slug, table, svc, known, publish, clearCart]);

  // publish on every cart / ready change
  useEffect(() => {
    if (session) publish();
  }, [cart, ready, session, publish]);

  // prune silent phones
  const pruned = useMemo(() => pruneIdle(state, Date.now(), idleMin * 60_000), [state, idleMin]);

  return {
    session,
    state: pruned,
    ready,
    setReady,
    start(code) {
      const me: GroupMember = { id: crypto.randomUUID().slice(0, 8), name: "", avatar: AVATARS[Math.floor(Math.random() * AVATARS.length)]! };
      dispatch({ t: "reset" });
      setSession({ code: code && isGroupCode(code) ? code : groupCode(), me });
    },
    leave() {
      if (session) tr.current?.send({ t: "leave", memberId: session.me.id, at: Date.now() });
      setSession(null);
      setReady(false);
      dispatch({ t: "reset" });
    },
    placed(orderNo) {
      const ev: GroupEvent = { t: "placed", round: roundRef.current, by: session?.me.id ?? "", orderNo, at: Date.now() };
      tr.current?.send(ev);
      dispatch(ev);
      clearCart();
      setReady(false);
    },
  };
}

/** the strip on the table page: start / join, or the live group status */
export function GroupBar({ group, onOpen, onJoin }: { group: GroupApi; onOpen: () => void; onJoin: () => void }) {
  const { L } = useT();
  const sum = groupSummary(group.state);
  if (!group.session)
    return (
      <div className="flex items-center gap-3 rounded-3xl border border-line bg-surface p-3 shadow-sf-sm">
        <span className="grid size-11 place-items-center rounded-2xl bg-primary-soft text-primary">
          <Users className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14.5px] font-bold">{L("اطلبوا سوا", "Order together")}</p>
          <p className="text-[12.5px] text-muted">{L("كل واحد يختار من موبايله، وطلب واحد يروح المطبخ", "Everyone picks on their own phone — one order goes to the kitchen")}</p>
        </div>
        <Button size="sm" variant="soft" onClick={() => group.start()}>
          {L("ابدأ", "Start")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onJoin}>
          {L("انضم", "Join")}
        </Button>
      </div>
    );
  const avatars = Object.values(group.state.members).slice(0, 6);
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-3xl border border-primary/30 bg-primary-soft/50 p-3 text-start">
      <span className="flex -space-x-2 rtl:space-x-reverse">
        {avatars.map((m) => (
          <span key={m.member.id} className={cn("grid size-9 place-items-center rounded-full border-2 border-bg bg-surface text-[17px]", m.ready && "ring-2 ring-success")}>
            {m.member.avatar}
          </span>
        ))}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-bold">
          {L("طلب الترابيزة", "Table order")} · <span className="num">{group.session.code}</span>
        </span>
        <span className="block text-[12.5px] text-muted">
          {L(`${sum.members} موبايل · ${sum.items} صنف · ${sum.ready} جاهز`, `${sum.members} phones · ${sum.items} items · ${sum.ready} ready`)}
        </span>
      </span>
    </button>
  );
}

/** merged cart sheet: who ordered what, ready toggle, send */
export function GroupSheet({ open, onClose, group, onPlace, placing }: { open: boolean; onClose: () => void; group: GroupApi; onPlace: (lines: CartLine[]) => void; placing: boolean }) {
  const { L, loc, lang } = useT();
  const { menu } = useGuest();
  const [copied, setCopied] = useState(false);
  const lines = mergedCart(group.state);
  const sum = groupSummary(group.state);
  const members = group.state.members;
  const total = lines.reduce((a, l) => {
    const it = menu.items.find((i) => i.id === l.itemId);
    const mods = menu.modifiers.filter((m) => l.modifierIds.includes(m.id)).reduce((x, m) => x + m.price, 0);
    return a + ((it?.price ?? 0) + mods) * l.qty;
  }, 0);
  if (!group.session) return null;
  const link = `${location.origin}${location.pathname}?group=${group.session.code}`;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={L("طلب الترابيزة", "Table order")}
      description={L("شاركوا الكود عشان الباقي ينضم", "Share the code so the others can join")}
      size="md"
      footer={
        <div className="grid w-full gap-2">
          <Button variant={group.ready ? "secondary" : "soft"} block onClick={() => group.setReady(!group.ready)} icon={group.ready ? <Check className="size-4" /> : undefined}>
            {group.ready ? L("أنا جاهز ✓", "I'm ready ✓") : L("أنا خلّصت اختيار", "I'm done choosing")}
          </Button>
          <Button size="lg" block loading={placing} disabled={!lines.length} onClick={() => onPlace(lines)}>
            {sum.allReady ? L("ابعتوا الطلب", "Send the order") : L(`ابعت دلوقتي (${sum.ready}/${Object.values(members).filter((m) => m.lines.length).length} جاهزين)`, `Send now (${sum.ready}/${Object.values(members).filter((m) => m.lines.length).length} ready)`)} · <span className="num">{formatMoney(total, { lang, bare: true })}</span>
          </Button>
        </div>
      }
    >
      <div className="grid gap-4 pb-2">
        <div className="flex items-center gap-3 rounded-2xl bg-surface-2 p-3">
          <span className="num font-display text-[28px] tracking-[0.2em]">{group.session.code}</span>
          <span className="flex-1 text-[12.5px] text-muted">{L("الكود ده لترابيزتكم بس", "This code works at your table only")}</span>
          <Button
            size="sm"
            variant="secondary"
            icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            onClick={() => {
              void navigator.clipboard?.writeText(link).then(() => setCopied(true));
              if (navigator.share) void navigator.share({ url: link, title: loc(menu.restaurant.name) }).catch(() => undefined);
            }}
          >
            {L("شارك", "Share")}
          </Button>
        </div>
        {lines.length ? (
          <ul className="grid gap-2">
            {lines.map((l) => {
              const it = menu.items.find((i) => i.id === l.itemId);
              return (
                <li key={l.key} className="flex items-center gap-3 rounded-2xl border border-line p-2.5">
                  <span className="num grid size-8 place-items-center rounded-xl bg-primary-soft text-[13px] font-bold text-primary">{l.qty}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">{it ? loc(it.name) : l.itemId}</span>
                    {l.modifierIds.length ? <span className="block truncate text-[12px] text-muted">{menu.modifiers.filter((m) => l.modifierIds.includes(m.id)).map((m) => loc(m.name)).join(" · ")}</span> : null}
                  </span>
                  <span className="flex gap-0.5 text-[15px]">
                    {l.by.map((b) => (
                      <span key={b.memberId} title={`${b.qty}`}>
                        {members[b.memberId]?.member.avatar}
                      </span>
                    ))}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="rounded-2xl border border-dashed border-line p-5 text-center text-[13.5px] text-muted">{L("لسه محدش اختار — كل واحد يضيف من المنيو على موبايله", "Nothing yet — everyone adds from the menu on their phone")}</p>
        )}
        <button type="button" onClick={group.leave} className="inline-flex items-center gap-1.5 justify-self-center text-[12.5px] text-muted hover:text-danger">
          <LogOut className="size-3.5" />
          {L("اخرج من الطلب الجماعي", "Leave the group order")}
        </button>
      </div>
    </Dialog>
  );
}

/** join with a 4-digit code */
export function JoinGroupDialog({ open, onClose, onJoin }: { open: boolean; onClose: () => void; onJoin: (code: string) => void }) {
  const { L } = useT();
  const [code, setCode] = useState("");
  const ok = isGroupCode(code);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={L("انضم لطلب الترابيزة", "Join the table order")}
      size="sm"
      footer={
        <Button block disabled={!ok} onClick={() => onJoin(code)}>
          {L("انضم", "Join")}
        </Button>
      }
    >
      <Input inputMode="numeric" autoFocus maxLength={4} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="1234" className="num text-center text-[24px] tracking-[0.3em]" aria-label={L("كود المجموعة", "Group code")} />
    </Dialog>
  );
}

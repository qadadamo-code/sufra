/**
 * الجرسون الذكي — the guest-facing chat (QR table + online ordering). Lazy-loaded.
 * The model never acts: every "add to cart" or service request is a card the guest confirms with a tap.
 * Hooks for other teams: `speakSlot` (Voice & Conversations: a mic / read-aloud button) and `loyaltySlot` (Loyalty widget).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, BellRing, Check, Droplets, ReceiptText, Sparkles, UtensilsCrossed, X } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney, UNITS_PER_MAJOR } from "@/lib/money";
import { Dialog, useReduced } from "@/ui";
import { itemImage } from "../data/images";
import { useGuest } from "../ui/context";
import { Photo } from "../ui/bits";
import { compactMenu } from "./compact";
import { askWaiter, rulesFromSettings } from "./client";
import { itemById, type ChatTurn, type L2, type ServiceAction, type Suggestion } from "./protocol";
import type { AiWaiterSettings } from "@/data/guestTypes";

interface Msg extends ChatTurn {
  id: number;
  suggestions?: Suggestion[];
  itemIds?: string[];
  source?: "ai" | "local";
  /** suggestion indexes the guest already confirmed */
  done?: number[];
}

const SERVICE_ICON: Record<ServiceAction, ReactNode> = {
  call_waiter: <BellRing className="size-4" />,
  request_bill: <ReceiptText className="size-4" />,
  water: <Droplets className="size-4" />,
  napkins: <UtensilsCrossed className="size-4" />,
};
const SERVICE_LABEL: Record<ServiceAction, L2> = {
  call_waiter: { ar: "نادي الجرسون", en: "Call the waiter" },
  request_bill: { ar: "اطلب الحساب", en: "Ask for the bill" },
  water: { ar: "اطلب مياه", en: "Ask for water" },
  napkins: { ar: "اطلب مناديل", en: "Ask for napkins" },
};

export interface WaiterChatProps {
  open: boolean;
  onClose: () => void;
  mode: "table" | "online";
  settings: AiWaiterSettings;
  /** run a confirmed service action; resolve true when it was sent */
  onService?: (a: ServiceAction) => Promise<boolean>;
  /** Voice & Conversations team: a speak / read-aloud control rendered next to the composer */
  speakSlot?: ReactNode;
  /** Loyalty team: a small widget shown under the greeting */
  loyaltySlot?: ReactNode;
  /** tests / screenshots: replace the network */
  fetchImpl?: Parameters<typeof askWaiter>[1];
}

export default function WaiterChat({ open, onClose, mode, settings, onService, speakSlot, loyaltySlot, fetchImpl }: WaiterChatProps) {
  const { L, loc, lang } = useT();
  const reduced = useReduced();
  const { slug, tableCode, menu, cart, add } = useGuest();
  const wMenu = useMemo(() => compactMenu(menu), [menu]);
  const rules = useMemo(() => rulesFromSettings(settings), [settings]);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<L2 | null>(null);
  const seq = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);

  const asked = msgs.filter((m) => m.role === "user").length;
  const capped = asked >= settings.maxMessagesPerSession;

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: reduced ? "auto" : "smooth" });
  }, [msgs.length, busy, reduced]);
  useEffect(() => () => abort.current?.abort(), []);

  const quick: L2[] = [
    { ar: "إيه أحسن حاجة عندكم؟", en: "What's your best dish?" },
    { ar: "عايز حاجة نباتي", en: "Something vegetarian" },
    { ar: "إحنا 4 ومعانا 800 جنيه", en: "We're 4 with 800 EGP" },
    { ar: "عندي حساسية من المكسرات", en: "I'm allergic to nuts" },
    ...(mode === "table" && settings.serviceActions ? [{ ar: "ممكن الحساب؟", en: "Can we get the bill?" }] : []),
  ];

  const send = async (raw: string) => {
    const q = raw.trim().slice(0, 600);
    if (!q || busy || capped) return;
    const user: Msg = { id: ++seq.current, role: "user", text: q };
    const history = [...msgs, user];
    setMsgs(history);
    setText("");
    setBusy(true);
    abort.current?.abort();
    abort.current = new AbortController();
    const turns: ChatTurn[] = history.slice(-12).map(({ role, text }) => ({ role, text }));
    const f = fetchImpl ?? ((url, init) => fetch(url, init));
    try {
      const { reply, notice: n } = await askWaiter(
        { slug, tableCode, lang, messages: turns, menu: wMenu, context: { mode, cart: cart.map((l) => ({ itemId: l.itemId, qty: l.qty })), rules } },
        f,
        abort.current.signal,
      );
      if (n) setNotice(n);
      setMsgs((m) => [...m, { id: ++seq.current, role: "assistant", text: reply.reply, suggestions: reply.suggestions, itemIds: reply.itemIds, source: reply.source }]);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (msgId: number, idx: number, s: Suggestion) => {
    if (s.kind === "add") {
      add({ itemId: s.itemId, qty: s.qty, modifierIds: s.optionIds, notes: s.note });
      navigator.vibrate?.(12);
    } else {
      const ok = (await onService?.(s.action)) ?? false;
      if (!ok) return;
    }
    setMsgs((m) => m.map((x) => (x.id === msgId ? { ...x, done: [...(x.done ?? []), idx] } : x)));
  };

  const price = (n: number) => formatMoney(Math.round(n * UNITS_PER_MAJOR), { lang });

  return (
    <Dialog open={open} onClose={onClose} variant="sheet-end" size="md" hideClose className="!p-0">
      <div className="flex h-[min(86dvh,760px)] flex-col sm:h-dvh">
        {/* header */}
        <div className="flex items-center gap-3 border-b border-line/70 px-4 py-3">
          <span className="grid size-10 place-items-center rounded-2xl bg-[linear-gradient(135deg,var(--sf-primary),var(--sf-brass))] text-white shadow-sf-sm">
            <Sparkles className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-display text-[17px] leading-tight">{L("الجرسون الذكي", "Smart waiter")}</p>
            <p className="truncate text-[12px] text-muted">{L(`بيعرف منيو ${loc(menu.restaurant.name)} كويس`, `Knows ${loc(menu.restaurant.name)}'s menu by heart`)}</p>
          </div>
          <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-full text-muted hover:bg-surface-3" aria-label={L("اقفل", "Close")}>
            <X className="size-5" />
          </button>
        </div>

        {/* messages */}
        <div ref={list} className="flex-1 overflow-y-auto overscroll-contain px-4 py-4" aria-live="polite">
          {!msgs.length ? (
            <div className="grid gap-4">
              <div className="rounded-3xl bg-surface-2 p-4">
                <p className="text-[15px] leading-relaxed">
                  {L("أهلاً بيك 👋 أنا الجرسون الذكي. اسألني عن أي طبق، الحساسية، السعرات، أو قولّي عددكم وميزانيتكم وأنا أرشّحلكم.", "Welcome 👋 I'm the smart waiter. Ask me about any dish, allergens or calories — or tell me your party size and budget and I'll suggest a spread.")}
                </p>
                <p className="mt-2 text-[12px] text-muted">{L("مش هضيف حاجة للسلة غير لما تأكد بنفسك.", "I never add anything to your cart until you confirm.")}</p>
              </div>
              {loyaltySlot}
              <div className="grid grid-cols-2 gap-2">
                {quick.slice(0, 4).map((q) => (
                  <button key={q.en} type="button" onClick={() => send(loc(q))} className="rounded-2xl border border-line bg-surface p-3 text-start text-[13.5px] leading-snug shadow-sf-sm transition hover:border-primary/50 hover:bg-primary-soft/40 active:scale-[0.98]">
                    {loc(q)}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="grid gap-3">
            <AnimatePresence initial={false}>
              {msgs.map((m) => (
                <motion.div key={m.id} initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className={cn("flex flex-col gap-2", m.role === "user" ? "items-end" : "items-start")}>
                  <div className={cn("max-w-[86%] whitespace-pre-line rounded-[20px] px-3.5 py-2.5 text-[14.5px] leading-relaxed", m.role === "user" ? "rounded-ee-md bg-primary text-primary-ink" : "rounded-es-md bg-surface-2 text-ink")}>
                    {m.text}
                  </div>
                  {m.role === "assistant" && m.source === "local" ? <span className="text-[11px] text-faint">{L("من المنيو مباشرةً", "Straight from the menu")}</span> : null}

                  {/* items talked about */}
                  {m.itemIds?.length && !m.suggestions?.some((s) => s.kind === "add") ? (
                    <div className="flex max-w-full gap-2 overflow-x-auto pb-1">
                      {m.itemIds.map((id) => {
                        const it = menu.items.find((i) => i.id === id);
                        return it ? (
                          <div key={id} className="flex w-44 shrink-0 items-center gap-2 rounded-2xl border border-line bg-surface p-1.5">
                            <Photo src={itemImage(it)} alt="" className="size-11 shrink-0 rounded-xl" />
                            <div className="min-w-0">
                              <p className="truncate text-[13px] font-semibold">{loc(it.name)}</p>
                              <p className="num text-[12px] text-muted">{formatMoney(it.price, { lang })}</p>
                            </div>
                          </div>
                        ) : null;
                      })}
                    </div>
                  ) : null}

                  {/* proposals: the guest confirms each one */}
                  {m.suggestions?.length ? (
                    <div className="grid w-full max-w-[92%] gap-2">
                      {m.suggestions.map((s, i) => {
                        const done = m.done?.includes(i);
                        if (s.kind === "add") {
                          const it = itemById(wMenu, s.itemId);
                          const full = menu.items.find((x) => x.id === s.itemId);
                          if (!it || !full) return null;
                          const opts = wMenu.groups.flatMap((g) => g.options).filter((o) => s.optionIds.includes(o.id));
                          const each = it.price + opts.reduce((a, o) => a + o.price, 0);
                          return (
                            <div key={i} className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-2 shadow-sf-sm">
                              <Photo src={itemImage(full)} alt="" className="size-14 shrink-0 rounded-xl" />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-[14px] font-semibold">
                                  <span className="num">{s.qty}×</span> {loc(it.name)}
                                </p>
                                {opts.length ? <p className="truncate text-[12px] text-muted">{opts.map((o) => loc(o.name)).join(" · ")}</p> : null}
                                <p className="num text-[12.5px] text-ink-2">{price(each * s.qty)}</p>
                              </div>
                              <button type="button" disabled={done} onClick={() => confirm(m.id, i, s)} className={cn("h-10 shrink-0 rounded-xl px-3 text-[13px] font-bold transition active:scale-[0.97]", done ? "bg-success-soft text-success" : "bg-primary text-primary-ink hover:bg-primary-hover")}>
                                {done ? <Check className="size-4" /> : L("أضف", "Add")}
                              </button>
                            </div>
                          );
                        }
                        return (
                          <div key={i} className="flex items-center gap-3 rounded-2xl border border-brass/40 bg-brass-soft/40 p-2.5">
                            <span className="grid size-9 place-items-center rounded-xl bg-brass text-brass-ink">{SERVICE_ICON[s.action]}</span>
                            <p className="flex-1 text-[13.5px] font-semibold">{loc(SERVICE_LABEL[s.action])}</p>
                            <button type="button" disabled={done} onClick={() => confirm(m.id, i, s)} className={cn("h-10 rounded-xl px-3 text-[13px] font-bold transition active:scale-[0.97]", done ? "bg-success-soft text-success" : "bg-brass text-brass-ink")}>
                              {done ? L("اتبعت", "Sent") : L("أكّد", "Confirm")}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </motion.div>
              ))}
            </AnimatePresence>
            {busy ? (
              <div className="flex w-16 items-center justify-center gap-1 rounded-[20px] rounded-es-md bg-surface-2 py-3" aria-label={L("بيكتب…", "Typing…")}>
                {[0, 1, 2].map((d) => (
                  <span key={d} className="size-1.5 animate-bounce rounded-full bg-muted motion-reduce:animate-none" style={{ animationDelay: `${d * 120}ms` }} />
                ))}
              </div>
            ) : null}
          </div>
        </div>

        {/* composer */}
        <div className="border-t border-line/70 bg-bg/95 px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+10px)]">
          {notice ? <p className="mb-1.5 px-1 text-[11.5px] text-faint">{loc(notice)}</p> : null}
          {msgs.length && !capped ? (
            <div className="mb-2 flex gap-1.5 overflow-x-auto pb-0.5">
              {quick.slice(1).map((q) => (
                <button key={q.en} type="button" onClick={() => send(loc(q))} className="h-8 shrink-0 rounded-full border border-line bg-surface px-3 text-[12.5px] text-ink-2 hover:border-primary/50">
                  {loc(q)}
                </button>
              ))}
            </div>
          ) : null}
          {capped ? (
            <p className="rounded-2xl bg-surface-2 p-3 text-center text-[13px] text-muted">{L("وصلت لآخر عدد رسايل في الجلسة دي — الجرسون موجود لو محتاج حاجة.", "That's the message limit for this visit — your waiter is around if you need anything.")}</p>
          ) : (
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void send(text);
              }}
            >
              {speakSlot}
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(text);
                  }
                }}
                rows={1}
                maxLength={600}
                dir="auto"
                placeholder={L("اسأل عن أي طبق…", "Ask about any dish…")}
                aria-label={L("رسالتك", "Your message")}
                className="max-h-28 min-h-11 flex-1 resize-none rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-[15px] outline-none focus:border-primary focus-visible:ring-2 focus-visible:ring-primary/30"
              />
              <button type="submit" disabled={!text.trim() || busy} className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary text-primary-ink transition enabled:active:scale-95 disabled:opacity-40" aria-label={L("ابعت", "Send")}>
                <ArrowUp className="size-5" />
              </button>
            </form>
          )}
        </div>
      </div>
    </Dialog>
  );
}

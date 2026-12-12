/** The current check: lines by course, live totals (@finance/tax), and the actions that move it along. */
import { modText } from "@/lib/modCount";
import { useMemo, useState } from "react";
import { AnimatePresence, motion, useMotionValue, useTransform } from "motion/react";
import { ArrowLeftRight, BadgePercent, ChefHat, Flame, Minus, MoreHorizontal, PauseCircle, Plus, Printer, ReceiptText, Scissors, Send, ShoppingBag, Shuffle, Ticket, Trash2, Users, Wallet } from "lucide-react";
import type { Check, Order, OrderItem, OrderItemStatus } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { lineUnitPrice } from "@/data/pricing";
import { AnimatedMoney, Badge, Button, Dialog, IconButton, Kbd, spring, useReduced, type Tone } from "@/ui";
import { courseStates, sendableItems } from "../math";

const STATUS_TONE: Record<OrderItemStatus, Tone> = { new: "neutral", sent: "info", preparing: "warn", ready: "ok", served: "primary", void: "danger" };
export const STATUS_LABEL: Record<OrderItemStatus, { ar: string; en: string }> = {
  new: { ar: "جديد", en: "New" },
  sent: { ar: "اتبعت", en: "Sent" },
  preparing: { ar: "بيتعمل", en: "Cooking" },
  ready: { ar: "جاهز", en: "Ready" },
  served: { ar: "اتقدّم", en: "Served" },
  void: { ar: "ملغي", en: "Void" },
};
const COURSE = (c: number, L: (a: string, e: string) => string) => (c === 1 ? L("كورس ١ · مقبلات", "Course 1 · Starters") : c === 2 ? L("كورس ٢ · رئيسي", "Course 2 · Mains") : c === 3 ? L("كورس ٣ · حلو", "Course 3 · Dessert") : L(`كورس ${c}`, `Course ${c}`));

export interface TicketActions {
  onLine: (it: OrderItem) => void;
  onQty: (it: OrderItem, qty: number) => void;
  /** the line's discount button (opens its discount percentages) */
  onLineDiscount?: (it: OrderItem) => void;
  /** swiped left or right: remove (or void, once the kitchen has it) */
  onSwipe?: (it: OrderItem) => void;
  /** "سفري": marks a line of a dine-in order as packed to go (only offered on dine-in) */
  onToGo?: (it: OrderItem) => void;
  onSend: () => void;
  /** إعادة الإرسال للمطبخ: given only when the user may; the send button sends again once nothing is new */
  onResend?: () => void;
  /** lines whose kitchen ticket did not print */
  printFailed?: Set<string>;
  /** lines missing required options: yellow until they are picked (Saqr 2026-12-10) */
  incomplete?: Set<string>;
  onFire: (course: number) => void;
  onHold: () => void;
  onPay: () => void;
  /** العهدة مع مستخدم تاني: الدفع مع صاحبها، أو بموافقة مدير */
  payWith?: string | null;
  /** الوقت المتوقع لتجهيز الأوردر قبل الإرسال */
  eta?: number | null;
  /** طلب توصيل: الوقت لحد ما يوصل للزبون (Saqr 2026-12-11) */
  etaDelivery?: boolean;
  onDiscount: () => void;
  onSplit: () => void;
  onTransfer: () => void;
  onMerge: () => void;
  onPrebill: () => void;
  onDiscard: () => void;
  onGuests: (n: number) => void;
  /** تحويل الطلب لقناة بيع تانية */
  onChannel?: () => void;
  /** offers, coupons & loyalty (marketing/pos/PromoDialog) */
  onPromo?: () => void;
}

export function TicketPanel({ check, orders, items, header, busy, className, ...a }: { check: Check | null; orders: Order[]; items: OrderItem[]; header: React.ReactNode; busy?: boolean; className?: string } & TicketActions) {
  const { L, loc, lang } = useT();
  const reduced = useReduced();
  const [more, setMore] = useState(false);
  const courses = useMemo(() => courseStates(items), [items]);
  const sendable = useMemo(() => sendableItems(items).length, [items]);
  const live = items.filter((i) => i.status !== "void");
  const due = check ? Math.max(0, check.total - check.paid) : 0;
  const order = orders[0];
  const anySent = items.some((i) => i.status !== "new" && i.status !== "void");
  const resend = !!a.onResend && anySent;

  return (
    <section className={cn("flex min-h-0 flex-col bg-surface", className)} aria-label={L("الشيك الحالي", "Current check")}>
      {header}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 thin-scrollbar">
        {!live.length && !items.length ? (
          <div className="grid h-full min-h-48 place-items-center px-6 text-center">
            <div>
              <span className="mx-auto mb-3 grid size-14 place-items-center rounded-2xl bg-surface-2 text-faint">
                <ShoppingBag className="size-7" />
              </span>
              <p className="font-semibold text-ink-2">{L("الشيك فاضي", "Empty check")}</p>
              <p className="mt-1 text-[13.5px] text-muted">{L("اضغط على أي صنف عشان يتضاف هنا", "Tap any item to add it here")}</p>
            </div>
          </div>
        ) : (
          courses.map((c) => (
            <div key={c.course} className="mt-2.5 first:mt-1.5">
              {courses.length > 1 || c.course > 1 ? (
                <div className="sticky top-0 z-[1] -mx-1 flex items-center gap-2 bg-surface/95 px-1 py-1.5 backdrop-blur">
                  <span className="text-[12.5px] font-bold tracking-wide text-muted">{COURSE(c.course, L)}</span>
                  {c.course > 1 && !c.fired && c.waiting ? (
                    <>
                      <Badge tone="brass" size="sm" icon={<PauseCircle className="size-3" />}>
                        {L("مستني", "Held")}
                      </Badge>
                      <div className="flex-1" />
                      <Button size="sm" variant="brass" icon={<Flame className="size-4" />} onClick={() => a.onFire(c.course)} disabled={busy}>
                        {L("ابعت الكورس", "Fire")}
                      </Button>
                    </>
                  ) : c.fired ? (
                    <Badge tone="info" size="sm" icon={<ChefHat className="size-3" />}>
                      {L("في المطبخ", "Fired")}
                    </Badge>
                  ) : null}
                </div>
              ) : null}
              <ul className="grid gap-1">
                <AnimatePresence initial={false}>
                  {c.items.map((it) => {
                    const amount = lineUnitPrice(it) * it.qty;
                    const isNew = it.status === "new";
                    // صنف اتضاف بعد ما الطلب دخل المطبخ: أزرق ومكتوب «جديد»
                    const added = isNew && anySent;
                    return (
                      <motion.li
                        key={it.id}
                        layout={!reduced}
                        initial={reduced ? false : { opacity: 0, x: lang === "ar" ? -16 : 16, scale: 0.98 }}
                        animate={{ opacity: 1, x: 0, scale: 1 }}
                        exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                        transition={spring.snappy}
                      >
                        <SwipeRow
                          enabled={!!a.onSwipe && it.status !== "void"}
                          onSwipe={() => a.onSwipe?.(it)}
                          className={cn("group flex touch-pan-y items-start gap-2.5 rounded-2xl border border-transparent bg-surface px-2 py-2 hover:border-line hover:bg-surface-2", !isNew && "bg-surface-2", added && "border-info/50 bg-info-soft hover:bg-info-soft", a.incomplete?.has(it.id) && "border-warn bg-warn-soft hover:bg-warn-soft")}
                        >
                          <button type="button" onClick={() => a.onLine(it)} className="flex min-w-0 flex-1 items-start gap-2.5 text-start" aria-label={`${loc(it.name)} × ${it.qty}`}>
                            <span className={cn("num grid h-8 min-w-8 shrink-0 place-items-center rounded-xl px-1.5 text-[15px] font-bold", added ? "bg-info text-white" : isNew ? "bg-primary-soft text-primary" : "bg-surface-3 text-ink-2")}>{it.qty}</span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5">
                                <span className="truncate text-[15px] font-semibold leading-tight">{loc(it.name)}</span>
                              </span>
                              {it.modifiers.length ? <span className="mt-0.5 block text-[12.5px] leading-snug text-muted">{modText(it.modifiers, it.qty, (m) => loc(m.name)).join(" · ")}</span> : null}
                              {it.notes ? <span className="mt-0.5 block text-[12.5px] italic leading-snug text-brass-text">“{it.notes}”</span> : null}
                              <span className="mt-1 flex flex-wrap items-center gap-1">
                                {it.seat ? (
                                  <span className="num inline-flex items-center gap-1 rounded-full bg-surface-3 px-2 text-[11.5px] font-semibold text-ink-2">
                                    <Users className="size-3" /> {it.seat}
                                  </span>
                                ) : null}
                                {it.toGo ? <Badge tone="info" size="sm" icon={<ShoppingBag className="size-3" />}>{L("T.W", "T.W")}</Badge> : null}
                                {added ? <Badge tone="info" size="sm">{L("جديد", "New")}</Badge> : null}
                                {!isNew ? (
                                  <Badge tone={STATUS_TONE[it.status]} size="sm" dot pulse={it.status === "preparing"}>
                                    {STATUS_LABEL[it.status][lang]}
                                  </Badge>
                                ) : null}
                                {a.incomplete?.has(it.id) ? <Badge tone="warn" size="sm">{L("اختار الخيارات الإجبارية", "Pick required options")}</Badge> : null}
                                {a.printFailed?.has(it.id) && it.status !== "void" ? (
                                  <Badge tone="danger" size="sm" icon={<Printer className="size-3" />}>{L("ما اتطبعش في المطبخ", "Kitchen print failed")}</Badge>
                                ) : null}
                                {it.discount ? (
                                  <Badge tone="brass" size="sm">
                                    −{formatMoney(it.discount, { lang, bare: true })}
                                  </Badge>
                                ) : null}
                              </span>
                            </span>
                            <span className={cn("num shrink-0 pt-1 text-[14.5px] font-semibold", it.status === "void" && "text-faint line-through")} dir="ltr">
                              {formatMoney(amount, { lang, bare: true })}
                            </span>
                          </button>
                          {/* الأزرار جنب الصنف (Saqr 2026-12-10): + و − كبار وملونين فوق، الخصم و T.W تحتهم */}
                          <span className="grid shrink-0 grid-cols-2 gap-1">
                            {isNew ? (
                              <>
                                <button type="button" className="grid size-10 place-items-center rounded-xl bg-ok text-white shadow-sf-sm active:scale-95" onClick={() => a.onQty(it, it.qty + 1)} aria-label={L("زوّد", "Add one")}>
                                  <Plus className="size-5" strokeWidth={2.6} />
                                </button>
                                <button type="button" className="grid size-10 place-items-center rounded-xl bg-danger text-white shadow-sf-sm active:scale-95" onClick={() => a.onQty(it, it.qty - 1)} aria-label={L("قلّل", "Remove one")}>
                                  {it.qty === 1 ? <Trash2 className="size-5" /> : <Minus className="size-5" strokeWidth={2.6} />}
                                </button>
                              </>
                            ) : null}
                            {a.onLineDiscount && it.status !== "void" ? (
                              <button type="button" className={cn("grid h-8 w-10 place-items-center rounded-lg border hover:bg-surface-3", it.discount ? "border-brass/50 bg-brass-soft text-brass-text" : "border-line bg-surface text-muted")} onClick={() => a.onLineDiscount?.(it)} aria-label={L("خصم على الصنف", "Item discount")}>
                                <BadgePercent className="size-4" />
                              </button>
                            ) : null}
                            {a.onToGo && orders[0]?.mode === "dine_in" && it.status !== "void" ? (
                              <button type="button" className={cn("grid h-8 w-10 place-items-center rounded-lg border text-[11.5px] font-bold hover:bg-surface-3", it.toGo ? "border-info/50 bg-info-soft text-info" : "border-line bg-surface text-muted")} onClick={() => a.onToGo?.(it)} aria-pressed={!!it.toGo} aria-label={L("T.W", "T.W")} title={L("سفري: الصنف ده هيتلف للزبون", "To go: pack this line")}>
                                {L("T.W", "T.W")}
                              </button>
                            ) : null}
                          </span>
                        </SwipeRow>
                      </motion.li>
                    );
                  })}
                </AnimatePresence>
              </ul>
            </div>
          ))
        )}
      </div>

      <div className="border-t border-line bg-surface-2/60 px-4 pt-3 pb-3">
        {check ? (
          <dl className="grid gap-0.5 text-[14px]">
            <Row label={L("الإجمالي قبل الخصم", "Subtotal")} value={check.subtotal} lang={lang} />
            {check.discountTotal ? <Row label={`${L("خصم", "Discount")}${check.discountReason ? ` · ${check.discountReason}` : ""}`} value={-check.discountTotal} lang={lang} tone="text-brass-text" /> : null}
            {check.service ? <Row label={L("خدمة", "Service")} value={check.service} lang={lang} /> : null}
            {check.vat ? <Row label={L("ضريبة ق.م", "VAT")} value={check.vat} lang={lang} /> : null}
            {order?.deliveryFee ? <Row label={L("توصيل", "Delivery")} value={order.deliveryFee} lang={lang} /> : null}
            {check.paid ? <Row label={L("اتدفع", "Paid")} value={-check.paid} lang={lang} tone="text-ok" /> : null}
          </dl>
        ) : null}
        <div className="mt-2 flex items-end justify-between gap-3">
          <span className="flex items-center gap-2 text-[13px] font-semibold text-muted">
            {check?.paid ? L("الباقي", "Due") : L("الإجمالي", "Total")}
            {a.onPromo && check && live.length ? (
              <button type="button" onClick={a.onPromo} className="inline-flex h-7 items-center gap-1 rounded-full border border-brass/40 bg-brass-soft px-2.5 text-[12px] font-bold text-brass-text">
                <Ticket className="size-3.5" /> {L("كوبون / نقاط", "Coupon / points")}
              </button>
            ) : null}
          </span>
          <AnimatedMoney value={check ? (check.paid ? due : check.total) : 0} className="text-[30px] font-semibold leading-none tracking-tight" />
        </div>
        <div className="mt-3 grid grid-cols-[auto_1fr_1.25fr] gap-2">
          <IconButton label={L("أكتر", "More")} variant="secondary" size="lg" onClick={() => setMore(true)} disabled={!check}>
            <MoreHorizontal />
          </IconButton>
          {!sendable && resend ? (
            <Button size="lg" variant="secondary" icon={<Send className="size-5 flip-rtl" />} onClick={a.onResend} disabled={busy || !check} className="px-3">
              {L("ابعت تاني", "Send again")}
            </Button>
          ) : (
            <div className="relative grid">
            {sendable && a.eta ? (
              <span className="pointer-events-none absolute -top-3 start-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-warn px-2 py-0.5 text-[12px] font-bold text-white shadow rtl:translate-x-1/2" data-eta>
                {a.etaDelivery ? "🛵" : "⏱"} {a.etaDelivery ? L(`يوصل في حوالي ${a.eta} دقيقة`, `Arrives in ~${a.eta} min`) : L(`حوالي ${a.eta} دقيقة`, `~${a.eta} min`)}
              </span>
            ) : null}
            <Button size="lg" variant={sendable ? "primary" : "secondary"} icon={sendable ? <Send className="size-5 flip-rtl" /> : <PauseCircle className="size-5" />} onClick={sendable ? a.onSend : a.onHold} disabled={busy || !check} className="px-3">
              {sendable ? (
                <>
                  {L("ابعت", "Send")} <span className="num rounded-full bg-white/20 px-1.5 text-[13px]">{sendable}</span>
                </>
              ) : (
                L("علّق", "Hold")
              )}
            </Button>
            </div>
          )}
          <Button size="lg" variant="brass" icon={<Wallet className="size-5" />} onClick={a.onPay} disabled={busy || !check || !live.length} className="px-3">
            {a.payWith != null ? L(`الدفع مع ${a.payWith || "صاحب العهدة"}`, `Pay with ${a.payWith || "the shift owner"}`) : L("ادفع", "Pay")}
          </Button>
        </div>
      </div>
      <Dialog open={more} onClose={() => setMore(false)} size="sm" title={L("إجراءات الشيك", "Check actions")}>
        <div className="grid grid-cols-2 gap-2 pb-1">
          {[
            { icon: <BadgePercent />, label: L("خصم", "Discount"), key: "D", run: a.onDiscount },
            ...(a.onPromo ? [{ icon: <Ticket />, label: L("عروض وكوبونات ونقاط", "Offers, coupons & points"), key: "C", run: a.onPromo }] : []),
            { icon: <Scissors />, label: L("تقسيم", "Split"), key: "X", run: a.onSplit },
            ...(a.onChannel ? [{ icon: <Shuffle />, label: L("تحويل الطلب", "Change channel"), run: a.onChannel }] : []),
            { icon: <ArrowLeftRight />, label: L("نقل", "Transfer"), key: "T", run: a.onTransfer },
            { icon: <ReceiptText />, label: L("دمج", "Merge"), run: a.onMerge },
            { icon: <Printer />, label: L("شيك مبدئي", "Pre-bill"), run: a.onPrebill },
            ...(resend && !sendable ? [{ icon: <PauseCircle />, label: L("علّق", "Hold"), run: a.onHold }] : []),
            ...(order?.mode === "dine_in" ? [{ icon: <Users />, label: `${L("الأفراد", "Guests")} · ${check?.guests ?? ""}`, run: () => a.onGuests(-1) }] : []),
          ].map((x) => (
            <button key={x.label} type="button" onClick={() => (setMore(false), x.run())} className="flex min-h-16 items-center gap-3 rounded-2xl border border-line bg-surface px-3.5 text-start font-semibold hover:bg-surface-2 [&_svg]:size-5 [&_svg]:text-primary">
              {x.icon}
              <span className="flex-1">{x.label}</span>
              {x.key ? <Kbd>{x.key}</Kbd> : null}
            </button>
          ))}
          <button type="button" onClick={() => (setMore(false), a.onDiscard())} className="col-span-2 flex min-h-14 items-center justify-center gap-2 rounded-2xl border border-danger/30 bg-danger-soft font-semibold text-danger disabled:opacity-40">
            <Trash2 className="size-5" /> {anySent ? L("إلغاء الطلب (دخل المطبخ)", "Cancel order (sent to kitchen)") : L("إلغاء الشيك", "Discard check")}
          </button>
        </div>
      </Dialog>
    </section>
  );
}

function Row({ label, value, lang, tone }: { label: string; value: number; lang: "ar" | "en"; tone?: string }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3", tone)}>
      <dt className="truncate text-muted">{label}</dt>
      <dd className="num" dir="ltr">
        {formatMoney(value, { lang, bare: true })}
      </dd>
    </div>
  );
}

/** سحب الصنف يمين أو شمال يشيله، وتحته علامة سلة حمرا بتبان مع السحب (Saqr 2026-12-10) */
function SwipeRow({ enabled, onSwipe, className, children }: { enabled: boolean; onSwipe: () => void; className?: string; children: React.ReactNode }) {
  const x = useMotionValue(0);
  const show = useTransform(x, [-110, -20, 0, 20, 110], [1, 0.25, 0, 0.25, 1]);
  const scale = useTransform(x, [-110, 0, 110], [1.15, 0.7, 1.15]);
  return (
    <div className="relative overflow-hidden rounded-2xl">
      {enabled ? (
        <motion.div aria-hidden className="absolute inset-0 flex items-center justify-between rounded-2xl bg-danger px-4 text-white" style={{ opacity: show }}>
          <motion.span style={{ scale }} className="flex items-center gap-1.5 text-[13px] font-bold"><Trash2 className="size-5" /> {"شيل"}</motion.span>
          <motion.span style={{ scale }} className="flex items-center gap-1.5 text-[13px] font-bold">{"شيل"} <Trash2 className="size-5" /></motion.span>
        </motion.div>
      ) : null}
      <motion.div
        drag={enabled ? "x" : false}
        style={{ x }}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.6}
        dragSnapToOrigin
        onDragEnd={(_, info) => {
          if (Math.abs(info.offset.x) > 110) onSwipe();
        }}
        className={cn("relative", className)}
      >
        {children}
      </motion.div>
    </div>
  );
}

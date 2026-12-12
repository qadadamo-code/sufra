/**
 * Waiter dictation (spec 3.1–3.4, 3.11): say «ترابيزة ٥، اتنين كشري كبير من غير بصل وواحد بيبسي لـ ٤ أفراد» → a review
 * sheet with table, guests, lines, options and notes → confirm → the POS ticket (openTicket/addLine) and, when the
 * owner allows it, the kitchen. Nothing is sent without the review (forced on by normalizeVoice).
 */
import { useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, ChefHat, Mic, Minus, Plus, Square, Trash2, Wand2 } from "lucide-react";
import { useBranch, useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { OrderItem } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { Badge, Button, Card, CardHeader, EmptyState, Input, Select, Textarea, useToast } from "@/ui";
import { addLine, loadTicket, openTicket, sendToKitchen } from "@/modules/pos/ops";
import { parseDictation, type DictLine, type Dictation } from "../lib/dictation";
import { fromStaffMenu, modifiersOf } from "../lib/menuMatch";
import { orderReadback } from "../lib/tts";
import { listen, speaker, sttSupported, type ListenSession } from "../ui/speech";
import { useVoiceSettings } from "../ui/useVoice";

const SAMPLES = ["ترابيزة ٥، اتنين كشري كبير من غير بصل وواحد بيبسي زيادة تلج لـ ٤ أفراد", "table 3, one grilled kofta and two lemon mint"];

export default function DictationPage() {
  const { L, lang } = useT();
  const { toast } = useToast();
  const db = useDb();
  const { can } = useSession();
  const branch = useBranch();
  const { voice, dialect } = useVoiceSettings();
  const items = useLive("menuItems").data;
  const cats = useLive("menuCategories").data;
  const groups = useLive("modifierGroups").data;
  const mods = useLive("modifiers").data;
  const tables = useLive("tables").data.filter((t) => !branch || t.branchId === branch.id);
  const vmenu = useMemo(() => ({ ...fromStaffMenu(items, cats, groups, mods), aliases: voice.staff.aliases }), [items, cats, groups, mods, voice.staff.aliases]);
  const [heard, setHeard] = useState("");
  const [interim, setInterim] = useState("");
  const [d, setD] = useState<Dictation | null>(null);
  const [tableId, setTableId] = useState("");
  const [guests, setGuests] = useState(2);
  const [busy, setBusy] = useState(false);
  const [on, setOn] = useState(false);
  const session = useRef<ListenSession | null>(null);

  const allowed = can("waiter.use") || can("pos.use");
  if (!voice.staff.dictationEnabled)
    return <EmptyState icon={<Mic />} title={L("الإملاء بالصوت مقفول", "Voice dictation is off")} body={L("شغّله من إعدادات الصوت.", "Turn it on in voice settings.")} />;
  if (!allowed) return <EmptyState icon={<Mic />} title={L("مش متاح لدورك", "Not available for your role")} body={L("محتاج صلاحية الجرسون أو الكاشير.", "Needs the waiter or cashier permission.")} />;

  const parse = (text: string) => {
    setHeard(text);
    const r = parseDictation(text, vmenu);
    setD(r);
    if (r.table) {
      const t = tables.find((x) => x.label.trim() === r.table || x.code.toUpperCase().endsWith(r.table!.padStart(2, "0")));
      setTableId(t?.id ?? "");
    }
    if (r.guests) setGuests(r.guests);
  };

  const mic = () => {
    if (on) return session.current?.stop();
    speaker.stop();
    setOn(true);
    setInterim("");
    session.current = listen({
      dialect,
      provider: voice.sttProvider,
      maxSec: 30,
      silenceMs: 2500,
      onInterim: setInterim,
      onFinal: parse,
      onError: (c) => c !== "no_speech" && toast({ title: c === "not_allowed" ? L("المايك مقفول", "Microphone blocked") : L("مسمعتش كويس", "Didn't catch that"), tone: "warn" }),
      onEnd: () => setOn(false),
    });
    if (!session.current) setOn(false);
  };

  const setLine = (i: number, p: Partial<DictLine>) => setD((x) => (x ? { ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) } : x));
  const removeLine = (i: number) => setD((x) => (x ? { ...x, lines: x.lines.filter((_, j) => j !== i) } : x));
  const total = (d?.lines ?? []).reduce((a, l) => {
    const it = vmenu.items.find((x) => x.id === l.itemId);
    return a + ((it?.price ?? 0) + l.modifierIds.reduce((m, id) => m + (vmenu.modifiers.find((x) => x.id === id)?.price ?? 0), 0)) * l.qty;
  }, 0);

  const commit = async (fire: boolean) => {
    if (!d?.lines.length) return;
    setBusy(true);
    try {
      const table = tables.find((t) => t.id === tableId) ?? null;
      // add to the table's open bill when there is one
      const open = table ? (await db.list("checks", { where: { status: "open" } })).find((c) => c.tableIds.includes(table.id)) : null;
      let checkId: string;
      let orderId: string;
      if (open) {
        const t = await loadTicket(db, open.id);
        const o = t?.orders.filter((x) => x.status !== "void" && x.status !== "closed").at(-1);
        if (!t || !o) throw new Error("no_order");
        checkId = open.id;
        orderId = o.id;
      } else {
        const r = await openTicket(db, { mode: table ? "dine_in" : "takeaway", pickup: false, tableIds: table ? [table.id] : [], guests, customerId: null, deliveryFee: 0, delivery: null, pickupAt: null, source: "waiter" });
        checkId = r.check.id;
        orderId = r.order.id;
      }
      let current: OrderItem[] = (await loadTicket(db, checkId))?.items ?? [];
      for (const l of d.lines) {
        const item = items.find((x) => x.id === l.itemId);
        if (!item) continue;
        await addLine(db, { orderId, checkId, items: current, tableId: table?.id ?? null }, { item, modifiers: mods.filter((m) => l.modifierIds.includes(m.id)), qty: l.qty, notes: l.notes, seat: null, course: 1 }, cats, items);
        current = (await loadTicket(db, checkId))?.items ?? current;
      }
      let sent = 0;
      if (fire && voice.staff.dictationSendToKitchen) {
        const t = await loadTicket(db, checkId);
        if (t) sent = await sendToKitchen(db, t);
      }
      await db.audit("voice.dictation", "orders", orderId, { heard: heard.slice(0, 300), lines: d.lines.length, table: table?.label ?? null, guests, sent, reviewed: true });
      await db.insert("voiceSessions", { branchId: branch?.id ?? null, surface: "waiter", mode: "push_to_talk", turns: 1, intents: { add_item: d.lines.length }, ordersPlaced: 1, durationSec: 0, transcript: null, audioStored: false });
      toast({ title: sent ? L(`اتبعت للمطبخ (${sent} صنف)`, `Sent to the kitchen (${sent} items)`) : L("اتضاف على الحساب", "Added to the bill"), tone: "success" });
      setD(null);
      setHeard("");
    } catch {
      toast({ title: L("ماتحفظش — جرّب تاني", "Not saved — try again"), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <Card>
        <CardHeader icon={<Mic />} title={L("قول الطلب", "Say the order")} subtitle={L("الترابيزة وعدد الأفراد والأصناف والإضافات في جملة واحدة", "Table, guests, dishes and options in one sentence")} />
        <div className="grid place-items-center gap-3 p-4">
          <button
            type="button"
            onClick={mic}
            disabled={!sttSupported()}
            aria-pressed={on}
            aria-label={on ? L("وقّف", "Stop") : L("ابدأ الإملاء", "Start dictation")}
            className={cn("grid size-24 place-items-center rounded-full text-white shadow-sf-md disabled:opacity-50", on ? "bg-danger motion-safe:animate-pulse" : "bg-primary")}
          >
            {on ? <Square className="size-8 fill-current" /> : <Mic className="size-10" />}
          </button>
          <p className="min-h-5 text-center text-[14px] text-muted" aria-live="polite">
            {on ? interim || L("بسمعك…", "Listening…") : sttSupported() ? L("دوس واتكلم، أو اكتب تحت", "Tap and speak, or type below") : L("المتصفح مش بيسمع — اكتب الطلب", "This browser can't listen — type the order")}
          </p>
        </div>
        <form
          className="grid gap-2 px-4 pb-4"
          onSubmit={(e) => {
            e.preventDefault();
            parse(heard);
          }}
        >
          <Textarea value={heard} onChange={(e) => setHeard(e.target.value)} rows={3} aria-label={L("نص الطلب", "Order text")} placeholder={SAMPLES[0]} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" icon={<Wand2 />} disabled={!heard.trim()}>
              {L("حلّل", "Parse")}
            </Button>
            {SAMPLES.map((s) => (
              <Button key={s} type="button" size="sm" variant="ghost" onClick={() => parse(s)}>
                {L("مثال", "Example")}: {s.slice(0, 22)}…
              </Button>
            ))}
          </div>
        </form>
      </Card>

      <Card>
        <CardHeader icon={<Check />} title={L("راجع قبل الإرسال", "Review before sending")} subtitle={L("مفيش حاجة بتتبعت من غير مراجعتك", "Nothing is sent without your review")} />
        {!d ? (
          <EmptyState compact icon={<Mic />} title={L("لسه مفيش طلب", "No order yet")} body={L("قول الطلب أو جرّب مثال.", "Say an order or try an example.")} />
        ) : (
          <div className="grid gap-3 p-4">
            <div className="grid grid-cols-2 gap-2">
              <Select label={L("الترابيزة", "Table")} value={tableId} onChange={(e) => setTableId(e.target.value)} options={[{ value: "", label: L("تيك أواي (من غير ترابيزة)", "Takeaway (no table)") }, ...tables.map((t) => ({ value: t.id, label: t.label }))]} />
              <Input label={L("عدد الأفراد", "Guests")} type="number" min={1} max={60} value={guests} onChange={(e) => setGuests(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} />
            </div>
            {d.table && !tableId ? (
              <p className="flex items-center gap-1.5 text-[13px] text-warn">
                <AlertTriangle className="size-4" /> {L(`مفيش ترابيزة باسم «${d.table}» في الفرع ده`, `No table called “${d.table}” in this branch`)}
              </p>
            ) : null}
            <ul className="grid gap-2">
              {d.lines.map((l, i) => {
                const it = vmenu.items.find((x) => x.id === l.itemId);
                const opts = it ? modifiersOf(vmenu, it) : [];
                return (
                  <li key={i} className={cn("grid gap-2 rounded-2xl border p-3", l.confidence < 0.75 ? "border-warn bg-warn-soft/40" : "border-line")}>
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="ghost" aria-label={L("أقل", "Less")} icon={<Minus />} onClick={() => (l.qty > 1 ? setLine(i, { qty: l.qty - 1 }) : removeLine(i))} />
                        <span className="num w-6 text-center font-bold">{l.qty}</span>
                        <Button size="sm" variant="ghost" aria-label={L("أكتر", "More")} icon={<Plus />} onClick={() => setLine(i, { qty: Math.min(50, l.qty + 1) })} />
                      </div>
                      <p className="min-w-0 flex-1 font-bold">{it ? L(it.name.ar, it.name.en) : "—"}</p>
                      {!it?.available ? <Badge tone="danger">{L("خلصان", "86'd")}</Badge> : null}
                      {l.confidence < 0.75 ? <Badge tone="warn">{L("اتأكد", "Check")}</Badge> : null}
                      <Button size="sm" variant="ghost" aria-label={L("شيل", "Remove")} icon={<Trash2 />} onClick={() => removeLine(i)} />
                    </div>
                    {opts.length ? (
                      <div className="flex flex-wrap gap-1.5">
                        {opts.map((m) => {
                          const sel = l.modifierIds.includes(m.id);
                          return (
                            <button key={m.id} type="button" aria-pressed={sel} onClick={() => setLine(i, { modifierIds: sel ? l.modifierIds.filter((x) => x !== m.id) : [...l.modifierIds, m.id] })} className={cn("h-8 rounded-full border px-3 text-[12.5px] font-semibold", sel ? "border-primary bg-primary-soft text-primary" : "border-line")}>
                              {L(m.name.ar, m.name.en)}
                              {m.price ? ` +${m.price}` : ""}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                    <Input size="sm" aria-label={L("ملاحظة", "Note")} placeholder={L("ملاحظة للمطبخ", "Kitchen note")} value={l.notes} onChange={(e) => setLine(i, { notes: e.target.value.slice(0, 140) })} />
                    <p className="text-[11.5px] text-faint">«{l.heard}»</p>
                  </li>
                );
              })}
            </ul>
            {d.unknown.length ? (
              <p className="rounded-xl bg-warn-soft p-2 text-[13px]">
                {L("مفهمتش:", "Didn't match:")} {d.unknown.map((u) => `«${u}»`).join("، ")}
              </p>
            ) : null}
            <div className="flex items-center justify-between">
              <span className="text-muted">{L("الإجمالي التقريبي", "Approx. total")}</span>
              <span className="num font-bold">{formatMoney(Math.round(total * 100_000), { lang })}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => void speaker.speak({ key: "dictation-readback", text: orderReadback(d.lines, vmenu, dialect), dialect, rate: voice.rate, provider: "browser" })}>
                {L("اقرالي الطلب", "Read it back")}
              </Button>
              <Button size="sm" variant="soft" loading={busy} disabled={!d.lines.length} onClick={() => void commit(false)}>
                {L("ضيف على الحساب بس", "Add to bill only")}
              </Button>
              {voice.staff.dictationSendToKitchen ? (
                <Button size="sm" icon={<ChefHat />} loading={busy} disabled={!d.lines.length} onClick={() => void commit(true)}>
                  {L("أكّد وابعت للمطبخ", "Confirm & send to kitchen")}
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

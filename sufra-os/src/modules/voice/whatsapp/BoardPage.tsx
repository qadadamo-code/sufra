/**
 * /messages/board — the unified WhatsApp inbox across branches (spec 4.1–4.9, 4.13): SLA timers, tags, assignment
 * (auto by routing mode), internal notes, quick replies, WhatsApp orders → POS and bookings → reservations.
 * Sending goes through the messaging team's MessagingService (consent, 24h window, log) — never around it.
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, CalendarPlus, CheckCircle2, Flag, Inbox, MessageSquarePlus, RotateCcw, Send, ShoppingBag, StickyNote, Tag, UserPlus, Zap } from "lucide-react";
import { useSession } from "@/auth/session";
import { useLive } from "@/data/hooks";
import type { Message, OrderItem } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { Badge, Button, Card, CardHeader, EmptyState, Input, KpiStrip, Select, Textarea, useToast } from "@/ui";
import { addLine, loadTicket, openTicket, sendToKitchen } from "@/modules/pos/ops";
import { useMessagingService } from "@/modules/messaging/useMessaging";
import { conversationSentiment } from "../lib/analytics";
import { fromStaffMenu } from "../lib/menuMatch";
import { autoTagsFor, boardSort, filterBoard, fillReply, fmtLeft, mergeTags, pickAssignee, slaState, TAG_LABEL, visibleTo, type BoardFilter, type Conv } from "../lib/waInbox";
import { parseWaBooking, parseWaOrder, waExternalRef } from "../lib/waOrders";
import { useVoiceSettings } from "../ui/useVoice";

const SLA_TONE = { ok: "ok", warn: "warn", breach: "danger", met: "neutral", none: "neutral" } as const;
const INBOX_ROLES = new Set(["owner", "admin", "manager", "cashier"]);

export default function BoardPage() {
  const { L, lang } = useT();
  const { toast } = useToast();
  const { can, staff, role, branchId } = useSession();
  const { conv: cs, voice } = useVoiceSettings();
  const { svc, db } = useMessagingService();
  const [params, setParams] = useSearchParams();
  const convs = useLive("conversations").data as Conv[];
  const messages = useLive("messages").data;
  const notes = useLive("conversationNotes").data;
  const branches = useLive("branches").data;
  const members = useLive("memberships").data.filter((m) => m.active && INBOX_ROLES.has(m.role));
  const items = useLive("menuItems").data;
  const cats = useLive("menuCategories").data;
  const groups = useLive("modifierGroups").data;
  const mods = useLive("modifiers").data;
  const vmenu = useMemo(() => ({ ...fromStaffMenu(items, cats, groups, mods), aliases: voice.staff.aliases }), [items, cats, groups, mods, voice.staff.aliases]);
  const [now, setNow] = useState(() => new Date());
  const [f, setF] = useState<BoardFilter>({ branchId: "all", tag: "all", assignee: "all", sla: "all", q: "" });
  const selected = params.get("c");
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const sla = (c: Conv) => slaState(c, messages, now, cs.sla);
  const mine = convs.filter((c) => visibleTo(c, role, branchId));
  const open = mine.filter((c) => c.status === "open");
  const rows = filterBoard(mine, f, staff?.id ?? null, sla)
    .map((c) => ({ c, s: sla(c) }))
    .sort(boardSort);
  const breach = open.filter((c) => sla(c).state === "breach").length;
  const unassigned = open.filter((c) => !c.assignedTo).length;
  const cur = mine.find((c) => c.id === selected) ?? null;
  const branchName = (id: string | null | undefined) => (id ? (branches.find((b) => b.id === id)?.name[lang] ?? "—") : L("الرقم الرئيسي", "Central number"));
  const memberName = (id: string | null) => members.find((m) => m.id === id)?.name ?? L("مش متوزعة", "Unassigned");
  const tags = [...new Set(mine.flatMap((c) => c.tags))].sort();

  const autoAssign = async () => {
    const agents = members.map((m) => ({ id: m.id, name: m.name, onShift: true, branchId: m.branchIds.length === 1 ? m.branchIds[0] : null }));
    let n = 0;
    let last: string | null = null;
    const working = [...open];
    for (const c of open.filter((x) => !x.assignedTo)) {
      const who = pickAssignee(c, agents, working, cs.routing, cs.maxOpenPerAgent, last);
      if (!who) continue;
      await db.update("conversations", c.id, { assignedTo: who });
      working.splice(working.findIndex((x) => x.id === c.id), 1, { ...c, assignedTo: who });
      last = who;
      n++;
    }
    await db.audit("conversations.auto_assign", "conversations", null, { assigned: n, mode: cs.routing });
    toast({ title: n ? L(`اتوزعت ${n} محادثة`, `${n} conversations assigned`) : cs.routing === "manual" ? L("التوزيع يدوي في الإعدادات", "Routing is manual in settings") : L("مفيش حد متاح", "Nobody available"), tone: n ? "success" : "warn" });
  };

  const autoTag = async () => {
    let n = 0;
    for (const c of open) {
      const inbound = messages.filter((m) => m.conversationId === c.id && m.direction === "in");
      const t = mergeTags(c.tags, inbound.flatMap((m) => autoTagsFor(m.body)));
      const sentiment = cs.analytics.sentimentEnabled ? conversationSentiment(inbound.map((m) => m.body)) : c.sentiment ?? null;
      if (t.join() !== c.tags.join() || sentiment !== (c.sentiment ?? null)) {
        await db.update("conversations", c.id, { tags: t, sentiment, ...(t.includes("complaint") ? { priority: "high" } : {}) });
        n++;
      }
    }
    toast({ title: L(`اتحدّث ${n}`, `${n} updated`), tone: "success" });
  };

  if (!can("messages.use")) return <EmptyState icon={<Inbox />} title={L("مش متاح لدورك", "Not available for your role")} />;

  return (
    <div className="grid gap-4">
      <KpiStrip
        items={[
          { key: "open", label: L("مفتوحة", "Open"), value: open.length, icon: <Inbox /> },
          { key: "breach", label: L("عدّت وقت الرد", "SLA breached"), value: breach, tone: breach ? "danger" : "ok", icon: <AlertTriangle />, onClick: () => setF({ ...f, sla: f.sla === "breach" ? "all" : "breach" }), active: f.sla === "breach" },
          { key: "un", label: L("مش متوزعة", "Unassigned"), value: unassigned, tone: unassigned ? "warn" : "neutral", icon: <UserPlus />, onClick: () => setF({ ...f, assignee: f.assignee === "unassigned" ? "all" : "unassigned" }), active: f.assignee === "unassigned" },
          { key: "target", label: L("هدف أول رد", "First-reply target"), value: L(`${cs.sla.firstResponseMin} د`, `${cs.sla.firstResponseMin} min`), hint: cs.sla.businessHoursOnly ? L(`في ساعات العمل ${cs.sla.hours.from}–${cs.sla.hours.to}`, `Business hours ${cs.sla.hours.from}–${cs.sla.hours.to}`) : L("على مدار الساعة", "Around the clock") },
        ]}
      />
      <div className="flex flex-wrap items-end gap-2">
        <Input size="sm" wrapClassName="min-w-48 flex-1" aria-label={L("بحث", "Search")} placeholder={L("اسم أو رقم أو كلام", "Name, number or text")} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <Select size="sm" aria-label={L("الفرع", "Branch")} value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })} options={[{ value: "all", label: L("كل الفروع", "All branches") }, { value: "central", label: L("الرقم الرئيسي", "Central number") }, ...branches.map((b) => ({ value: b.id, label: b.name[lang] }))]} />
        <Select size="sm" aria-label={L("التصنيف", "Tag")} value={f.tag} onChange={(e) => setF({ ...f, tag: e.target.value })} options={[{ value: "all", label: L("كل التصنيفات", "All tags") }, ...tags.map((t) => ({ value: t, label: TAG_LABEL[t] ? L(TAG_LABEL[t].ar, TAG_LABEL[t].en) : t }))]} />
        <Select size="sm" aria-label={L("المسؤول", "Assignee")} value={f.assignee} onChange={(e) => setF({ ...f, assignee: e.target.value })} options={[{ value: "all", label: L("الكل", "Everyone") }, { value: "me", label: L("بتوعي", "Mine") }, { value: "unassigned", label: L("مش متوزعة", "Unassigned") }, ...members.map((m) => ({ value: m.id, label: m.name }))]} />
        <Select size="sm" aria-label="SLA" value={f.sla} onChange={(e) => setF({ ...f, sla: e.target.value as BoardFilter["sla"] })} options={[{ value: "all", label: L("كل الحالات", "Any SLA") }, { value: "breach", label: L("عدّت الوقت", "Breached") }, { value: "warn", label: L("قربت", "Due soon") }, { value: "ok", label: L("في الوقت", "On time") }, { value: "met", label: L("اتردّ عليها", "Answered") }]} />
        <Button size="sm" variant="outline" icon={<UserPlus />} onClick={() => void autoAssign()}>
          {L("وزّع أوتوماتيك", "Auto-assign")}
        </Button>
        {cs.autoTags ? (
          <Button size="sm" variant="ghost" icon={<Tag />} onClick={() => void autoTag()}>
            {L("صنّف", "Auto-tag")}
          </Button>
        ) : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card className={cn(cur && "max-lg:hidden")}>
          {rows.length ? (
            <ul className="divide-y divide-line">
              {rows.map(({ c, s }) => (
                <li key={c.id}>
                  <button type="button" onClick={() => setParams({ c: c.id })} className={cn("grid w-full gap-1 p-3 text-start hover:bg-surface-2", c.id === selected && "bg-primary-soft/50")} aria-current={c.id === selected}>
                    <span className="flex items-center gap-2">
                      {c.priority === "high" ? <Flag className="size-4 text-danger" aria-label={L("مهم", "High priority")} /> : null}
                      <span className="min-w-0 flex-1 truncate font-bold">{c.name || c.phone}</span>
                      {c.unread ? <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-brass px-1.5 text-[11px] font-bold text-brass-ink">{c.unread}</span> : null}
                      {s.state !== "none" ? <Badge size="sm" tone={SLA_TONE[s.state]}>{s.state === "met" ? L("اتردّ", "Answered") : fmtLeft(s.leftSec, lang)}</Badge> : null}
                    </span>
                    <span className="truncate text-[13px] text-muted">{c.lastPreview}</span>
                    <span className="flex flex-wrap items-center gap-1 text-[11.5px] text-faint">
                      <span>{branchName(c.branchId)}</span>·<span>{memberName(c.assignedTo)}</span>
                      {c.sentiment === "negative" ? <Badge size="sm" tone="danger">{L("زعلان", "Upset")}</Badge> : null}
                      {c.tags.slice(0, 3).map((t) => (
                        <Badge key={t} size="sm" tone={TAG_LABEL[t]?.tone ?? "neutral"}>
                          {TAG_LABEL[t] ? L(TAG_LABEL[t].ar, TAG_LABEL[t].en) : t}
                        </Badge>
                      ))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState compact icon={<Inbox />} title={L("مفيش محادثات بالفلاتر دي", "No conversations match")} />
          )}
        </Card>
        {cur ? (
          <ConversationPane key={cur.id} c={cur} messages={messages.filter((m) => m.conversationId === cur.id)} notes={notes.filter((n) => n.conversationId === cur.id)} members={members} branchName={branchName} vmenu={vmenu} onClose={() => setParams({})} svc={svc} />
        ) : (
          <Card className="max-lg:hidden">
            <EmptyState icon={<MessageSquarePlus />} title={L("اختار محادثة", "Pick a conversation")} body={L("المحادثات اللي عدّت وقت الرد فوق.", "Breached conversations are on top.")} />
          </Card>
        )}
      </div>
    </div>
  );
}

function ConversationPane({ c, messages, notes, members, branchName, vmenu, onClose, svc }: {
  c: Conv;
  messages: Message[];
  notes: import("@/data/voiceTypes").ConversationNote[];
  members: { id: string; name: string }[];
  branchName: (id: string | null | undefined) => string;
  vmenu: ReturnType<typeof fromStaffMenu>;
  onClose: () => void;
  svc: ReturnType<typeof useMessagingService>["svc"];
}) {
  const { L, lang } = useT();
  const { toast } = useToast();
  const { can, staff, restaurant } = useSession();
  const { conv: cs } = useVoiceSettings();
  const { db } = useMessagingService();
  const items = useLive("menuItems").data;
  const cats = useLive("menuCategories").data;
  const modRows = useLive("modifiers").data;
  const branchRows = useLive("branches").data;
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");
  const [tag, setTag] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const thread = [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const lastIn = [...thread].reverse().find((m) => m.direction === "in");
  const draft = lastIn && cs.waOrders.enabled ? parseWaOrder(lastIn.body, vmenu) : null;
  const booking = lastIn && cs.waBookings.enabled ? parseWaBooking(lastIn.body, new Date()) : null;
  const vars = { name: c.name || L("حضرتك", "there"), menu: restaurant?.slug ? `${location.origin}/r/${restaurant.slug}` : "", restaurant: restaurant?.name[lang] ?? "" };
  const money = (major: number) => formatMoney(Math.round(major * 100_000), { lang });

  const send = async (text: string) => {
    if (!text.trim()) return;
    setBusy("send");
    try {
      const m = await svc((url) => window.open(url, "_blank", "noopener,noreferrer")).send({ conversationId: c.id, text: text.trim(), lang, sentBy: staff?.id ?? null });
      if (!c.firstResponseAt) await db.update("conversations", c.id, { firstResponseAt: new Date().toISOString() });
      setReply("");
      if (m.status === "skipped" || m.status === "failed") toast({ title: L("ماتبعتتش", "Not sent"), description: m.error ?? undefined, tone: "warn" });
    } finally {
      setBusy(null);
    }
  };

  const addNote = async () => {
    if (!note.trim()) return;
    const mentions = members.filter((m) => note.includes(`@${m.name}`)).map((m) => m.id);
    const row = await db.insert("conversationNotes", { conversationId: c.id, body: note.trim().slice(0, 2000), authorId: staff?.id ?? null, mentions, pinned: false });
    await db.audit("conversation.note", "conversationNotes", row.id, { conversationId: c.id });
    setNote("");
  };

  const setStatus = async (status: "open" | "closed") => {
    await db.update("conversations", c.id, { status, ...(status === "closed" ? { unread: 0, resolvedAt: new Date().toISOString() } : { resolvedAt: null }) });
    await db.audit(`conversation.${status === "closed" ? "resolve" : "reopen"}`, "conversations", c.id, {});
  };

  const makeOrder = async () => {
    if (!draft?.lines.length) return;
    setBusy("order");
    try {
      const at = new Date();
      const mode = draft.mode ?? "takeaway";
      const { check, order } = await openTicket(db, {
        mode,
        pickup: mode === "takeaway",
        tableIds: [],
        guests: 1,
        customerId: c.customerId,
        deliveryFee: 0,
        delivery: mode === "delivery" ? { address: draft.address ?? "", area: "", notes: L("طلب واتساب", "WhatsApp order"), lat: null, lng: null } : null,
        pickupAt: null,
        source: "online",
        externalRef: waExternalRef(c.id, at),
      });
      let cur: OrderItem[] = [];
      for (const l of draft.lines) {
        const item = items.find((i) => i.id === l.itemId);
        if (!item) continue;
        await addLine(db, { orderId: order.id, checkId: check.id, items: cur, tableId: null }, { item, modifiers: modRows.filter((m) => l.modifierIds.includes(m.id)), qty: l.qty, notes: l.notes, seat: null, course: 1 }, cats, items);
        cur = (await loadTicket(db, check.id))?.items ?? cur;
      }
      if (cs.waOrders.sendToKitchen) {
        const t = await loadTicket(db, check.id);
        if (t) await sendToKitchen(db, t);
      }
      await db.update("conversations", c.id, { tags: mergeTags(c.tags, ["order"]) });
      await db.audit("whatsapp.order", "orders", order.id, { conversationId: c.id, lines: draft.lines.length, mode });
      toast({ title: L(`طلب #${order.number} اتعمل على الكاشير`, `Order #${order.number} created in the POS`), tone: "success" });
    } catch {
      toast({ title: L("ماتعملش — جرّب تاني", "Not created — try again"), tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const makeBooking = async () => {
    if (!booking?.party || !booking.startsAt) return;
    const bid = c.branchId ?? db.branchId;
    if (!bid) return toast({ title: L("اختار فرع للمحادثة الأول", "Set a branch for this conversation first"), tone: "warn" });
    setBusy("book");
    try {
      const row = await db.insert("reservations", { branchId: bid, customerId: c.customerId, name: c.name || c.phone, phone: c.phone, party: booking.party, startsAt: booking.startsAt, durationMin: 90, tableIds: [], status: "pending", note: L("من واتساب", "From WhatsApp"), tags: [], source: "online" } as never);
      await db.update("conversations", c.id, { tags: mergeTags(c.tags, ["booking"]) });
      await db.audit("whatsapp.booking", "reservations", row.id, { conversationId: c.id, party: booking.party });
      toast({ title: L("الحجز اتسجل (مستني تأكيد)", "Booking saved (pending)"), tone: "success" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="grid content-start">
      <CardHeader
        title={c.name || c.phone}
        subtitle={<span dir="ltr" className="num">{c.phone}</span>}
        action={
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" className="lg:hidden" onClick={onClose}>
              {L("رجوع", "Back")}
            </Button>
            {c.status === "open" ? (
              <Button size="sm" variant="soft" icon={<CheckCircle2 />} onClick={() => void setStatus("closed")}>
                {L("اتحلّت", "Resolve")}
              </Button>
            ) : (
              <Button size="sm" variant="outline" icon={<RotateCcw />} onClick={() => void setStatus("open")}>
                {L("افتح تاني", "Reopen")}
              </Button>
            )}
          </div>
        }
      />
      <div className="grid gap-3 p-4">
        <div className="grid gap-2 sm:grid-cols-3">
          <Select size="sm" label={L("المسؤول", "Assignee")} value={c.assignedTo ?? ""} onChange={(e) => void db.update("conversations", c.id, { assignedTo: e.target.value || null })} options={[{ value: "", label: L("مش متوزعة", "Unassigned") }, ...members.map((m) => ({ value: m.id, label: m.name }))]} />
          <Select size="sm" label={L("الفرع", "Branch")} value={c.branchId ?? ""} disabled={!can("settings.view")} onChange={(e) => void db.update("conversations", c.id, { branchId: e.target.value || null })} options={[{ value: "", label: branchName(null) }, ...branchRows.map((b) => ({ value: b.id, label: b.name[lang] }))]} />
          <Select size="sm" label={L("الأولوية", "Priority")} value={c.priority ?? "normal"} onChange={(e) => void db.update("conversations", c.id, { priority: e.target.value as "normal" | "high" })} options={[{ value: "normal", label: L("عادي", "Normal") }, { value: "high", label: L("مهم", "High") }]} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {c.tags.map((t) => (
            <button key={t} type="button" onClick={() => void db.update("conversations", c.id, { tags: c.tags.filter((x) => x !== t) })} className="rounded-full" aria-label={L(`شيل ${t}`, `Remove ${t}`)}>
              <Badge tone={TAG_LABEL[t]?.tone ?? "neutral"}>{TAG_LABEL[t] ? L(TAG_LABEL[t].ar, TAG_LABEL[t].en) : t} ×</Badge>
            </button>
          ))}
          <form
            className="flex gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (tag.trim()) void db.update("conversations", c.id, { tags: mergeTags(c.tags, [tag]) });
              setTag("");
            }}
          >
            <Input size="sm" aria-label={L("تصنيف جديد", "New tag")} placeholder={L("+ تصنيف", "+ tag")} value={tag} onChange={(e) => setTag(e.target.value.slice(0, 24))} wrapClassName="w-28" />
          </form>
        </div>

        <ol className="grid max-h-[380px] gap-2 overflow-y-auto rounded-2xl bg-surface-2 p-3" aria-label={L("الرسايل", "Messages")}>
          {thread.map((m) => (
            <li key={m.id} className={cn("max-w-[85%] rounded-2xl px-3 py-2 text-[14px]", m.direction === "in" ? "justify-self-start bg-surface" : "justify-self-end bg-primary text-primary-ink")}>
              <p className="whitespace-pre-wrap">{m.body}</p>
              <p className={cn("num mt-0.5 text-[10.5px]", m.direction === "in" ? "text-faint" : "text-primary-ink/70")}>
                {new Date(m.createdAt).toLocaleTimeString(lang === "ar" ? "ar-EG" : "en-GB", { hour: "2-digit", minute: "2-digit" })}
                {m.direction === "out" ? ` · ${m.sentBy ? L("موظف", "staff") : L("أوتوماتيك", "auto")}` : ""}
              </p>
            </li>
          ))}
        </ol>

        {draft && draft.lines.length ? (
          <div className="rounded-2xl border border-primary/40 bg-primary-soft/40 p-3">
            <p className="flex items-center gap-2 font-bold">
              <ShoppingBag className="size-4" /> {L("طلب واتساب مفهوم", "WhatsApp order detected")}
            </p>
            <ul className="mt-1 text-[14px]">
              {draft.lines.map((l, i) => {
                const it = vmenu.items.find((x) => x.id === l.itemId);
                return (
                  <li key={i}>
                    {l.qty}× {it ? L(it.name.ar, it.name.en) : "—"} {l.notes ? <span className="text-muted">({l.notes})</span> : null} <span className="num text-muted">{it ? money(it.price * l.qty) : ""}</span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-1 text-[12.5px] text-muted">
              {draft.mode === "delivery" ? L(`توصيل${draft.address ? ` — ${draft.address}` : " — العنوان ناقص"}`, `Delivery${draft.address ? ` — ${draft.address}` : " — address missing"}`) : draft.mode === "takeaway" ? L("تيك أواي", "Takeaway") : L("مش واضح توصيل ولا تيك أواي", "Delivery or takeaway unclear")}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setReply(draft.reply)}>
                {L("ابعت ملخص للعميل", "Send summary to customer")}
              </Button>
              {can("pos.use") ? (
                <Button size="sm" icon={<ShoppingBag />} loading={busy === "order"} disabled={draft.missing.includes("items") || (draft.mode === "delivery" && !draft.address)} onClick={() => void makeOrder()}>
                  {L("اعمل الطلب على الكاشير", "Create the POS order")}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
        {booking ? (
          <div className="rounded-2xl border border-info/40 bg-info-soft p-3">
            <p className="flex items-center gap-2 font-bold">
              <CalendarPlus className="size-4" /> {L("طلب حجز", "Booking request")}
            </p>
            <p className="text-[14px]">
              {booking.party ? L(`${booking.party} أفراد`, `${booking.party} guests`) : L("العدد ناقص", "Party size missing")} · {booking.label ?? L("الميعاد ناقص", "Time missing")}
            </p>
            {can("reservations.manage") ? (
              <Button className="mt-2" size="sm" icon={<CalendarPlus />} loading={busy === "book"} disabled={!!booking.missing.length} onClick={() => void makeBooking()}>
                {L("سجّل الحجز", "Create booking")}
              </Button>
            ) : null}
          </div>
        ) : null}

        {cs.quickReplies.length ? (
          <div className="flex flex-wrap gap-1.5" aria-label={L("ردود سريعة", "Quick replies")}>
            <Zap className="size-4 text-brass" aria-hidden />
            {cs.quickReplies
              .filter((q) => q.lang === lang || cs.quickReplies.every((x) => x.lang !== lang))
              .map((q) => (
                <button key={q.id} type="button" onClick={() => setReply(fillReply(q.body, vars))} className="h-8 rounded-full border border-line px-3 text-[12.5px] font-semibold hover:border-line-strong">
                  {q.title}
                </button>
              ))}
          </div>
        ) : null}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send(reply);
          }}
        >
          <Textarea rows={2} value={reply} onChange={(e) => setReply(e.target.value.slice(0, 4096))} aria-label={L("الرد", "Reply")} placeholder={L("اكتب ردك…", "Write a reply…")} />
          <Button type="submit" icon={<Send />} loading={busy === "send"} disabled={!reply.trim()} aria-label={L("ابعت", "Send")} />
        </form>

        <div className="grid gap-2 rounded-2xl border border-dashed border-warn/60 bg-warn-soft/30 p-3">
          <p className="flex items-center gap-2 text-[13px] font-bold">
            <StickyNote className="size-4" /> {L("ملاحظات داخلية (العميل مش بيشوفها)", "Internal notes (the customer never sees them)")}
          </p>
          {notes
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
            .map((n) => (
              <p key={n.id} className="text-[13.5px]">
                <span className="font-semibold">{members.find((m) => m.id === n.authorId)?.name ?? "—"}:</span> {n.body}
              </p>
            ))}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void addNote();
            }}
          >
            <Input size="sm" wrapClassName="flex-1" aria-label={L("ملاحظة", "Note")} placeholder={L("اكتب ملاحظة… @اسم للإشارة", "Add a note… @name to mention")} value={note} onChange={(e) => setNote(e.target.value)} />
            <Button type="submit" size="sm" variant="outline" disabled={!note.trim()}>
              {L("أضف", "Add")}
            </Button>
          </form>
        </div>
        <p className="text-[12px] text-faint">
          <Link to={`/messages/c/${c.id}`} className="underline">
            {L("افتحها في الوارد العادي", "Open in the classic inbox")}
          </Link>
        </p>
      </div>
    </Card>
  );
}

/** شاشات الصالة للموظفين (Saqr 2026-11-29): shared data, alerts, and the call dialogs of the waiter / host / services screens. */
import { useEffect, useMemo, useRef, useState } from "react";
import { BellRing, Megaphone, Smartphone } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive, useRepo } from "@/data/hooks";
import type { HallCall, Order } from "@/data/types";
import { startOfDay } from "@/lib/time";
import { cn } from "@/lib/cn";
import { listsOf } from "@/modules/cc/lib";
import { Button, Dialog, Input, Segmented, useToast } from "@/ui";
import { keepAwake, notify, notifyState, ring, unlockAudio, buzz } from "./alert";
import { hallOf, pickupStage } from "./setup";
import { notifyStaff, pushSupported, staffSubscribed, subscribeStaff, type StaffKind } from "./staffPush";

/** today's hall on the branch: setup, tables, live dine-in orders with their lines, and the calls */
export function useHall() {
  const { branchId, restaurant, staff } = useSession();
  const lists = listsOf(useLive("mfgSettings").data[0]);
  const hall = hallOf(lists, branchId);
  const since = useMemo(() => startOfDay().toISOString(), []);
  const bq = branchId ? { branchId } : {};
  const tables = useLive("tables", { where: { ...bq } }).data.slice().sort((a, b) => a.label.localeCompare(b.label, "ar", { numeric: true }));
  const ordersAll = useLive("orders", { where: { mode: "dine_in", ...bq }, gte: { openedAt: since } }).data;
  const orders = ordersAll.filter((o) => o.status !== "void");
  const items = useLive("orderItems", { where: { orderId: orders.length ? orders.map((o) => o.id) : ["-"] } }, { enabled: orders.length > 0 }).data;
  const calls = useLive("hallCalls", { where: { ...bq }, gte: { createdAt: since } }).data;
  const members = useLive("memberships").data;
  const tableLabel = useMemo(() => new Map(tables.map((t) => [t.id, t.label])), [tables]);
  const memberName = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members]);
  const itemsOf = (orderId: string) => items.filter((i) => i.orderId === orderId);
  const stageOf = (o: Order) => pickupStage(itemsOf(o.id));
  /** orders not handed over yet that reached the kitchen */
  const live = orders.filter((o) => {
    const its = itemsOf(o.id);
    return its.some((i) => i.status !== "new" && i.status !== "void") && pickupStage(its) !== "picked";
  });
  const dueOf = (orderId: string) => itemsOf(orderId).filter((i) => i.status === "sent" || i.status === "preparing").map((i) => i.dueAt).filter((x): x is string => !!x).sort().pop() ?? null;
  return { hall, lists, tables, orders, live, items, calls, tableLabel, memberName, itemsOf, stageOf, dueOf, branchId, restaurantId: restaurant?.id ?? null, staff };
}

export const minsLeft = (due: string | null) => (due ? Math.max(0, Math.round((Date.parse(due) - Date.now()) / 60_000)) : null);
export const age = (iso: string) => {
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
  return m < 1 ? "دلوقتي" : m < 60 ? `من ${m} د` : `من ${Math.floor(m / 60)} س`;
};
export const placeOf = (c: Pick<HallCall, "tableId" | "place">, tableLabel: Map<string, string>) => (c.tableId ? `ترابيزة ${tableLabel.get(c.tableId) ?? "?"}` : c.place || "—");

/** rings and notifies once for every new open call of `kind` (after the screen is armed by a tap) */
export function useCallAlarm(calls: HallCall[], kind: HallCall["kind"], label: (c: HallCall) => string) {
  const seen = useRef<Set<string> | null>(null);
  const open = calls.filter((c) => c.kind === kind && c.status === "open");
  useEffect(() => {
    const ids = new Set(open.map((c) => c.id));
    if (seen.current) {
      const fresh = open.filter((c) => !seen.current!.has(c.id));
      if (fresh.length) {
        ring("bell", 3);
        buzz();
        for (const c of fresh) void notify(kind === "waiter" ? "نداء من الباس" : "نداء خدمة", label(c), `call-${c.id}`);
      }
    }
    seen.current = ids;
  }, [open.map((c) => c.id).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  // still waiting: ring again every 30s
  useEffect(() => {
    if (!open.length) return;
    const t = setInterval(() => ring("chime", 1), 30_000);
    return () => clearInterval(t);
  }, [open.length]);
}

/** «فعّل التنبيه»: opens the sound, keeps the screen on, and subscribes the phone to push for this screen */
export function AlertToggle({ kind }: { kind: StaffKind }) {
  const repo = useRepo();
  const { restaurant, branchId, staff } = useSession();
  const { toast } = useToast();
  const [on, setOn] = useState(false);
  const [pushed, setPushed] = useState(false);
  useEffect(() => void staffSubscribed(repo, kind).then(setPushed), [repo, kind]);
  useEffect(() => (on ? keepAwake() : undefined), [on]);
  const arm = async () => {
    unlockAudio();
    ring("chime", 1);
    setOn(true);
    if (restaurant && pushSupported()) {
      const ok = await subscribeStaff(repo, restaurant.id, branchId, staff?.id ?? null, kind);
      setPushed(ok);
      toast({ title: ok ? "التنبيهات شغالة على الموبايل ده، حتى وهو مقفول" : notifyState() === "denied" ? "الإشعارات مقفولة من إعدادات المتصفح" : "التنبيه شغال والشاشة مفتوحة", tone: ok ? "success" : "warn" });
    }
  };
  return (
    <Button variant={on || pushed ? "brass" : "outline"} icon={pushed ? <Smartphone /> : <BellRing />} onClick={() => void arm()}>
      {on ? (pushed ? "التنبيه شغال (والموبايل مقفول)" : "التنبيه شغال") : pushed ? "شغّل الصوت" : "فعّل التنبيه"}
    </Button>
  );
}

/** الويتر ← الخدمات: a call for a table or a facility */
export function CallServiceDialog({ open, onClose, tableId: initial }: { open: boolean; onClose: () => void; tableId?: string | null }) {
  const db = useDb();
  const repo = useRepo();
  const h = useHall();
  const { toast } = useToast();
  const [where, setWhere] = useState<"table" | "place">("table");
  const [tableId, setTableId] = useState<string | null>(initial ?? null);
  const [place, setPlace] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!open) return;
    setTableId(initial ?? null);
    setWhere(initial || !h.hall.facilities.length ? "table" : "table");
    setPlace("");
    setNote("");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async () => {
    const row = await db.insert("hallCalls", { branchId: h.branchId, kind: "service", orderId: null, tableId: where === "table" ? tableId : null, place: where === "place" ? place : "", note: note.trim(), status: "open", createdBy: h.staff?.id ?? null, ackBy: null, ackAt: null, doneBy: null, doneAt: null } as never);
    onClose();
    toast({ title: "النداء اتبعت للخدمات", tone: "success" });
    if (h.restaurantId) void notifyStaff(repo, h.restaurantId, h.branchId, "service", { title: "نداء خدمة 🔔", body: `${placeOf(row as HallCall, h.tableLabel)}${note.trim() ? ` · ${note.trim()}` : ""}`, url: `${location.origin}${import.meta.env.BASE_URL}services`, tag: `call-${(row as HallCall).id}` });
  };
  const ok = where === "table" ? !!tableId : !!place;
  return (
    <Dialog open={open} onClose={onClose} title="نادي الخدمات" footer={<Button size="lg" variant="brass" icon={<Megaphone />} disabled={!ok} onClick={() => void send()}>ابعت النداء</Button>}>
      <div className="grid gap-3">
        <Segmented label="المكان" value={where} onChange={setWhere} options={[{ value: "table", label: "ترابيزة" }, { value: "place", label: "مرفق" }]} />
        {where === "table" ? (
          <TableGrid value={tableId} onPick={setTableId} />
        ) : (
          <div className="flex flex-wrap gap-2">
            {h.hall.facilities.map((f) => (
              <button key={f} type="button" onClick={() => setPlace(f)} className={cn("h-11 rounded-xl border px-4 text-[14px] font-semibold", place === f ? "border-primary bg-primary-soft text-primary" : "border-line hover:bg-surface-2")}>{f}</button>
            ))}
            {!h.hall.facilities.length ? <p className="text-[13px] text-muted">مفيش مرافق متعرفة. ضيفها من اعدادات التشغيل ← الصالة.</p> : null}
          </div>
        )}
        <Input label="ملاحظة (اختياري)" value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} placeholder="تنظيف، مناديل، مية…" />
      </div>
    </Dialog>
  );
}

/** the branch's tables as big buttons (busy ones marked) */
export function TableGrid({ value, onPick, busy }: { value: string | null; onPick: (id: string) => void; busy?: Set<string> }) {
  const h = useHall();
  if (!h.tables.length) return <p className="text-[13px] text-muted">مفيش ترابيزات. اعملها من اعدادات التشغيل ← الصالة ← شكل الصالة.</p>;
  return (
    <div className="grid max-h-[50dvh] grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2 overflow-y-auto">
      {h.tables.map((t) => (
        <button key={t.id} type="button" onClick={() => onPick(t.id)} aria-pressed={value === t.id}
          className={cn("relative grid h-16 place-items-center rounded-xl border text-[18px] font-black num", value === t.id ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface hover:bg-surface-2")}>
          {t.label}
          {busy?.has(t.id) ? <span className="absolute end-1.5 top-1.5 size-2 rounded-full bg-warn" /> : null}
        </button>
      ))}
    </div>
  );
}

/** الباس ← الويتر: a call that the order is ready (from the kitchen pass) */
export function useCallWaiter() {
  const db = useDb();
  const repo = useRepo();
  const { branchId, restaurant, staff } = useSession();
  const tables = useLive("tables").data;
  return async (o: Pick<Order, "id" | "number" | "tableIds" | "branchId">) => {
    const tableId = o.tableIds?.[0] ?? null;
    const row = await db.insert("hallCalls", { branchId: o.branchId ?? branchId, kind: "waiter", orderId: o.id, tableId, place: "", note: "", status: "open", createdBy: staff?.id ?? null, ackBy: null, ackAt: null, doneBy: null, doneAt: null } as never);
    const label = tableId ? `ترابيزة ${tables.find((t) => t.id === tableId)?.label ?? "?"}` : "لسه من غير مكان";
    if (restaurant) void notifyStaff(repo, restaurant.id, o.branchId ?? branchId, "waiter", { title: `طلب #${o.number} جاهز 🔔`, body: `${label} · استلمه من الباس`, url: `${location.origin}${import.meta.env.BASE_URL}waiter`, tag: `call-${(row as HallCall).id}` });
    return row as HallCall;
  };
}

/** hand the order over: every ready line becomes served */
export async function handOver(db: ReturnType<typeof useDb>, items: { id: string; status: string }[]) {
  const at = new Date().toISOString();
  await Promise.all(items.filter((i) => i.status === "ready").map((i) => db.update("orderItems", i.id, { status: "served", servedAt: at } as never)));
}

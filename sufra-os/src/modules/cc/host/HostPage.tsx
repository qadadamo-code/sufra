/** شاشة الهوست (Saqr 2026-11-29، الخدمة الكاملة): الترابيزات وحالتها على شكل الصالة، حجوزات النهارده، والنداءات المفتوحة. */
import { lazy, Suspense, useMemo } from "react";
import { BellRing, CalendarClock, ConciergeBell, Users } from "lucide-react";
import { useLive } from "@/data/hooks";
import { startOfDay } from "@/lib/time";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Card, CardHeader, Spinner } from "@/ui";
import { AlertToggle, age, placeOf, useHall } from "@/modules/cc/hall/staffUi";

const FloorPage = lazy(() => import("@/modules/floor/FloorPage"));

const RES: Record<string, string> = { pending: "مستني تأكيد", confirmed: "مأكد", waiting: "في الانتظار", seated: "قعد" };

export default function HostPage() {
  const h = useHall();
  const from = useMemo(() => startOfDay().toISOString(), []);
  const to = useMemo(() => new Date(startOfDay().getTime() + 86_400_000).toISOString(), []);
  const res = useLive("reservations", { where: { ...(h.branchId ? { branchId: h.branchId } : {}), status: ["pending", "confirmed", "waiting", "seated"] }, gte: { startsAt: from }, lte: { startsAt: to } }).data
    .slice()
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const open = h.calls.filter((c) => c.status === "open" || c.status === "ack").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const busy = new Set(h.live.flatMap((o) => o.tableIds ?? []));
  const free = h.tables.filter((t) => t.active !== false && !busy.has(t.id) && (t.status === "free" || !t.status)).length;

  return (
    <div className="grid gap-5">
      <PageHeader icon={<ConciergeBell />} title="شاشة الهوست" subtitle={`${free} ترابيزة فاضية من ${h.tables.length}`} actions={<AlertToggle kind="host" />} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">
          <Suspense fallback={<Spinner />}>
            <FloorPage embedded initialMode="live" />
          </Suspense>
        </div>
        <div className="grid content-start gap-4">
          <Card>
            <CardHeader icon={<CalendarClock />} title="حجوزات النهارده" subtitle={`${res.length} حجز`} />
            <ul className="grid gap-1.5 p-3 pt-0">
              {res.map((r) => (
                <li key={r.id} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[14px]">
                  <span className="font-mono font-bold" dir="ltr">{new Date(r.startsAt).toLocaleTimeString("ar-EG-u-nu-latn", { hour: "numeric", minute: "2-digit" })}</span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{r.name || "—"}</span>
                  <span className="flex items-center gap-1 text-muted"><Users className="size-3.5" />{r.party}</span>
                  <Badge size="sm" tone={r.status === "confirmed" ? "ok" : r.status === "seated" ? "info" : "warn"}>{RES[r.status] ?? r.status}</Badge>
                </li>
              ))}
              {!res.length ? <li className="py-3 text-center text-[13px] text-muted">مفيش حجوزات النهارده</li> : null}
            </ul>
          </Card>
          <Card>
            <CardHeader icon={<BellRing />} title="النداءات المفتوحة" subtitle={`${open.length}`} />
            <ul className="grid gap-1.5 p-3 pt-0">
              {open.map((c) => (
                <li key={c.id} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[14px]">
                  <Badge size="sm" tone={c.kind === "waiter" ? "brass" : "info"}>{c.kind === "waiter" ? "الباس ← الويتر" : "خدمات"}</Badge>
                  <span className="min-w-0 flex-1 truncate">{placeOf(c, h.tableLabel)}{c.note ? ` · ${c.note}` : ""}</span>
                  <span className="text-[12px] text-muted">{c.status === "ack" ? "اتشاف" : age(c.createdAt)}</span>
                </li>
              ))}
              {!open.length ? <li className="py-3 text-center text-[13px] text-muted">مفيش نداءات</li> : null}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

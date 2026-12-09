/** مهامي (Saqr 2026-12-02): مهام الموظف النهارده، و«تم» بتطلب صورة النتيجة قبل ما تتسجل. */
import { useMemo, useRef, useState } from "react";
import { Camera, Check, ClipboardCheck } from "lucide-react";
import { useDb, useLive, useRepo } from "@/data/hooks";
import type { StaffTask } from "@/data/types";
import { cn } from "@/lib/cn";
import { startOfDay } from "@/lib/time";
import { useNow } from "@/lib/service-calls";
import { Button, Card, CardHeader, useToast } from "@/ui";
import { isMine, modeOf, needsPhoto, slotsOn, taskNow } from "./logic";
import { uploadTaskPhoto } from "./photo";

const clockOf = (d: Date | string) => new Date(d).toLocaleTimeString("ar-EG-u-nu-latn", { hour: "numeric", minute: "2-digit" });

export function whenOf(t: StaffTask) {
  const m = modeOf(t);
  if (m === "at") return `الساعة ${(t.at ?? []).join("، ") || "—"}`;
  const span = t.from || t.to ? ` من ${t.from || "00:00"} لحد ${t.to || "24:00"}` : "";
  return m === "shift" ? `مرة خلال الدوام${span}` : `كل ${t.everyMin} د${span}`;
}

type Props = { tasks: StaffTask[]; memberId: string | null; branchId: string | null; restaurantId: string | null; /** شاشة الخدمات: يظهر كل المهام المتاحة دلوقتي */ all?: boolean; empty?: string };

export function MyTasks({ tasks, memberId, branchId, restaurantId, all, empty }: Props) {
  const db = useDb();
  const repo = useRepo();
  const { toast } = useToast();
  const now = useNow(30_000);
  const since = useMemo(() => startOfDay().toISOString(), []);
  const log = useLive("staffTaskLog", { where: { ...(branchId ? { branchId } : {}) }, gte: { doneAt: since } }).data;
  const file = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<StaffTask | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const rows = tasks
    .filter((t) => t.title && (all || isMine(t, memberId)) && slotsOn(t, new Date(now)).length)
    .map((t) => ({ t, s: taskNow(t, log, t.memberIds?.length ? memberId : null, new Date(now)) }))
    .filter((x) => !x.s.finished || x.s.done > 0)
    .sort((a, b) => Number(a.s.finished) - Number(b.s.finished) || Number(b.s.late) - Number(a.s.late) || (a.s.next?.getTime() ?? 0) - (b.s.next?.getTime() ?? 0));

  const record = async (t: StaffTask, photo: string) => {
    const s = taskNow(t, log, memberId, new Date());
    await db.insert("staffTaskLog", { branchId, taskId: t.id, title: t.title, place: t.place ?? "", dueAt: s.next?.toISOString() ?? null, doneBy: memberId, doneAt: new Date().toISOString(), photo } as never);
    toast({ title: `تم: ${t.title}`, tone: "success" });
  };
  const start = (t: StaffTask) => {
    if (!needsPhoto(t)) return void record(t, "");
    setPending(t);
    file.current?.click();
  };
  const picked = async (f: File | undefined) => {
    const t = pending;
    setPending(null);
    if (file.current) file.current.value = "";
    if (!t || !f) return;
    if (!restaurantId) return toast({ title: "سجل دخول الأول", tone: "warn" });
    setBusy(t.id);
    try {
      const r = await uploadTaskPhoto(repo, restaurantId, f);
      if ("error" in r) return toast({ title: r.error, tone: "error" });
      await record(t, r.photo);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader icon={<ClipboardCheck />} title="مهامي" subtitle={tasks.length ? "صوّر النتيجة لما تخلص وبعدين «تم»" : "ضيفها من اعدادات التشغيل ← مهام الموظفين"} />
      <input ref={file} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void picked(e.target.files?.[0])} />
      <ul className="grid gap-2 p-3 pt-0">
        {rows.map(({ t, s }) => (
          <li key={t.id} className={cn("flex items-center gap-3 rounded-2xl border p-3", s.finished ? "border-line opacity-60" : s.late ? "border-warn bg-warn-soft" : "border-line")}>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-bold">{t.title}</p>
              <p className="text-[12px] text-muted">
                {t.place ? `${t.place} · ` : ""}{whenOf(t)} · {s.finished ? "خلصت النهارده" : s.late ? "عليها الدور" : s.next ? `الجاية ${clockOf(s.next)}` : ""}
                {s.slots > 1 ? ` · ${s.done} من ${s.slots}` : ""}
              </p>
            </div>
            {s.finished ? <Check className="size-5 text-ok" /> : (
              <Button variant={s.late ? "brass" : "outline"} loading={busy === t.id} icon={needsPhoto(t) ? <Camera /> : <Check />} onClick={() => start(t)}>تم</Button>
            )}
          </li>
        ))}
        {!rows.length ? <li className="py-5 text-center text-muted">{empty ?? "مفيش مهام عليك النهارده"}</li> : null}
      </ul>
    </Card>
  );
}

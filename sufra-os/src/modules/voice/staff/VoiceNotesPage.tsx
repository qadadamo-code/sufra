/**
 * Manager voice notes on staff tasks (spec 3.8–3.9): the manager speaks, the note is saved as text (audio is never
 * kept by this screen), attached to a hall task or free-standing; staff of the branch hear it with «اسمع» and mark it done.
 */
import { useMemo, useRef, useState } from "react";
import { CheckCircle2, Mic, NotebookPen, Square, Trash2 } from "lucide-react";
import { useBranch, useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { Badge, Button, Card, CardHeader, EmptyState, Segmented, Select, Textarea, useToast } from "@/ui";
import { hallOf } from "@/modules/cc/hall/setup";
import { listsOf } from "@/modules/cc/lib";
import { SpeakButton } from "../ui/SpeakButton";
import { listen, sttSupported, type ListenSession } from "../ui/speech";
import { useVoiceSettings } from "../ui/useVoice";

export default function VoiceNotesPage() {
  const { L, lang } = useT();
  const { toast } = useToast();
  const db = useDb();
  const { can, staff, branchId } = useSession();
  const branch = useBranch();
  const { voice, dialect } = useVoiceSettings();
  const mfg = useLive("mfgSettings").data[0];
  const tasks = useMemo(() => hallOf(listsOf(mfg), branchId).tasks, [mfg, branchId]);
  const notes = useLive("voiceNotes").data.filter((n) => !branch || !n.branchId || n.branchId === branch.id);
  const [filter, setFilter] = useState<"open" | "done">("open");
  const [text, setText] = useState("");
  const [taskId, setTaskId] = useState("");
  const [on, setOn] = useState(false);
  const [started, setStarted] = useState(0);
  const [busy, setBusy] = useState(false);
  const session = useRef<ListenSession | null>(null);
  const write = can("staff.manage") && voice.staff.notesEnabled;

  const record = () => {
    if (on) return session.current?.stop();
    setOn(true);
    setStarted(Date.now());
    session.current = listen({
      dialect,
      provider: voice.sttProvider,
      maxSec: voice.staff.notesMaxSec,
      silenceMs: 3000,
      continuous: true,
      onFinal: (t) => setText((x) => `${x} ${t}`.trim().slice(0, 4000)),
      onError: (c) => c !== "no_speech" && toast({ title: L("مسمعتش كويس", "Didn't catch that"), tone: "warn" }),
      onEnd: () => setOn(false),
    });
    if (!session.current) setOn(false);
  };

  const save = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      const task = tasks.find((t) => t.id === taskId);
      const row = await db.insert("voiceNotes", {
        branchId: branch?.id ?? null,
        taskId: task?.id ?? null,
        taskTitle: task?.title ?? "",
        transcript: text.trim(),
        durationSec: started ? Math.min(voice.staff.notesMaxSec, Math.round((Date.now() - started) / 1000)) : 0,
        audioPath: null,
        authorId: staff?.id ?? null,
        lang,
        status: "open",
        doneBy: null,
        doneAt: null,
      });
      await db.audit("voice.note", "voiceNotes", row.id, { task: task?.title ?? null, chars: text.trim().length });
      setText("");
      setTaskId("");
      setStarted(0);
      toast({ title: L("الملاحظة اتسجلت", "Note saved"), tone: "success" });
    } finally {
      setBusy(false);
    }
  };

  const done = async (id: string) => {
    await db.update("voiceNotes", id, { status: "done", doneBy: staff?.id ?? null, doneAt: new Date().toISOString() });
    await db.audit("voice.note.done", "voiceNotes", id, {});
  };

  const shown = notes.filter((n) => n.status === filter).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      {write ? (
        <Card>
          <CardHeader icon={<NotebookPen />} title={L("ملاحظة صوتية جديدة", "New voice note")} subtitle={L(`لحد ${voice.staff.notesMaxSec} ثانية — بنحفظ الكلام مكتوب بس`, `Up to ${voice.staff.notesMaxSec} s — saved as text only`)} />
          <div className="grid gap-3 p-4">
            <Select label={L("على مهمة", "On a task")} value={taskId} onChange={(e) => setTaskId(e.target.value)} options={[{ value: "", label: L("ملاحظة عامة للفرع", "General note for the branch") }, ...tasks.map((t) => ({ value: t.id, label: `${t.title}${t.place ? ` · ${t.place}` : ""}` }))]} />
            <div className="flex items-start gap-3">
              <button type="button" onClick={record} disabled={!sttSupported()} aria-pressed={on} aria-label={on ? L("وقّف التسجيل", "Stop") : L("سجّل", "Record")} className={cn("grid size-16 shrink-0 place-items-center rounded-full text-white disabled:opacity-50", on ? "bg-danger motion-safe:animate-pulse" : "bg-primary")}>
                {on ? <Square className="size-6 fill-current" /> : <Mic className="size-7" />}
              </button>
              <Textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 4000))} rows={4} aria-label={L("نص الملاحظة", "Note text")} placeholder={L("مثال: الشواية محتاجة تتنضف قبل الضهر", "e.g. Clean the grill before noon")} />
            </div>
            <Button loading={busy} disabled={!text.trim()} onClick={() => void save()}>
              {L("احفظ وابعت للفرع", "Save & send to the branch")}
            </Button>
          </div>
        </Card>
      ) : null}
      <Card className={write ? undefined : "lg:col-span-2"}>
        <CardHeader
          icon={<Mic />}
          title={L("ملاحظات المدير", "Manager notes")}
          action={<Segmented size="sm" label={L("الحالة", "Status")} value={filter} onChange={setFilter} options={[{ value: "open", label: L("مفتوحة", "Open") }, { value: "done", label: L("خلصت", "Done") }]} />}
        />
        {shown.length ? (
          <ul className="grid gap-2 p-4">
            {shown.map((n) => (
              <li key={n.id} className="grid gap-2 rounded-2xl border border-line p-3">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    {n.taskTitle ? <Badge tone="info">{n.taskTitle}</Badge> : null}
                    <p className="mt-1 text-[15px]">{n.transcript}</p>
                    <p className="num mt-1 text-[12px] text-muted">{new Date(n.createdAt).toLocaleString(lang === "ar" ? "ar-EG" : "en-GB", { dateStyle: "medium", timeStyle: "short" })}</p>
                  </div>
                  <SpeakButton speakKey={`note:${n.id}`} text={() => n.transcript} dialect={n.lang === "en" ? "en" : dialect} settings={voice} variant="soft" />
                </div>
                <div className="flex gap-2">
                  {n.status === "open" ? (
                    <Button size="sm" variant="soft" icon={<CheckCircle2 />} onClick={() => void done(n.id)}>
                      {L("تمّت", "Done")}
                    </Button>
                  ) : null}
                  {can("staff.manage") ? (
                    <Button size="sm" variant="ghost" icon={<Trash2 />} aria-label={L("امسح", "Delete")} onClick={() => void db.remove("voiceNotes", n.id)} />
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState compact icon={<NotebookPen />} title={filter === "open" ? L("مفيش ملاحظات مفتوحة", "No open notes") : L("مفيش ملاحظات خلصت", "No finished notes")} />
        )}
      </Card>
    </div>
  );
}

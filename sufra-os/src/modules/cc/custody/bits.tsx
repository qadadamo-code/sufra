/** What the custody screens share: their data, the signature pad, receipt photos, the member PIN check and small pickers. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Camera, Eraser, KeyRound, PenLine, X } from "lucide-react";
import { useSession } from "@/auth/session";
import { useLive, useRepo } from "@/data/hooks";
import type { CcDoc } from "@/data/ccDocTypes";
import { cn } from "@/lib/cn";
import { Badge, Button, Input, Select, type Tone } from "@/ui";
import { listsOf } from "../lib";
import { memberCan } from "../perms";
import { useFinance } from "../finance/useFinance";
import { moneyAccounts } from "../finance/treasury";
import { shrink } from "../tasks/photo";
import { custodyLedger, rulesOf } from "./model";
import type { CustodyActor } from "./ops";

export const todayCairo = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());

/** everything the custody screens read */
export function useCustody() {
  const { staff, branchId } = useSession();
  const docs = useLive("ccDocs").data;
  const members = useLive("memberships").data;
  const settings = useLive("mfgSettings").data[0];
  const hr = useLive("hrDocs").data;
  const fin = useFinance();
  return useMemo(() => {
    const lists = settings ? listsOf(settings) : null;
    const can = (p: Parameters<typeof memberCan>[2]) => memberCan(staff, lists, p) || staff?.role === "accountant";
    const rulesDoc = docs.find((d) => d.kind === "custody-rules") ?? null;
    const rules = rulesOf(rulesDoc);
    const ledger = custodyLedger(fin.accounts, fin.entries);
    const memberById = new Map(members.map((m) => [m.id, m]));
    const byId = new Map(docs.map((d) => [d.id, d]));
    const of = (kind: CcDoc["kind"]) => docs.filter((d) => d.kind === kind).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.createdAt.localeCompare(a.createdAt));
    const money = moneyAccounts(fin.accounts);
    // نهاية الخدمة في الموارد البشرية: the member of every end-of-service file
    const exitIds = new Set(hr.filter((d) => d.kind === "exit" && d.memberId).map((d) => d.memberId as string));
    const actor: CustodyActor = { id: staff?.id ?? null, name: staff?.name ?? "", canApprove: can("custody.approve") };
    return {
      staff, branchId, docs, of, byId, rules, rulesDoc, ledger, members: members.filter((m) => m.active), allMembers: members, memberById, fin, money, exitIds, actor,
      canIssue: can("custody.issue"), canApprove: can("custody.approve"), canAssets: can("custody.assets"), canPetty: can("petty.manage") || can("custody.approve"),
      memberName: (id: string | null | undefined) => memberById.get(id ?? "")?.name ?? "—",
      expenseAccounts: fin.ix.ordered().filter((a) => a.postable && a.active && (a.type === "expense" || a.type === "cogs") && a.allowManual),
    };
  }, [staff, branchId, docs, members, settings, hr, fin]);
}
export type CustodyCtx = ReturnType<typeof useCustody>;

export const STATUS: Record<string, { label: string; tone: Tone }> = {
  requested: { label: "مستني اعتماد", tone: "warn" },
  issued: { label: "مفتوحة", tone: "info" },
  settled: { label: "اتسوّت", tone: "ok" },
  rejected: { label: "مرفوضة", tone: "danger" },
  cancelled: { label: "ملغية", tone: "neutral" },
  pending: { label: "مستني اعتماد", tone: "warn" },
  posted: { label: "اتقيدت", tone: "ok" },
  out: { label: "مع الموظف", tone: "info" },
  returned: { label: "اترجعت", tone: "ok" },
  lost: { label: "مفقودة", tone: "danger" },
  damaged: { label: "رجعت تالفة", tone: "warn" },
  active: { label: "شغال", tone: "ok" },
};
export const StatusBadge = ({ s }: { s: string }) => <Badge size="sm" tone={STATUS[s]?.tone ?? "neutral"}>{STATUS[s]?.label ?? s}</Badge>;

export function MemberSelect({ ctx, value, onChange, label = "الموظف", className }: { ctx: CustodyCtx; value: string; onChange: (id: string) => void; label?: string; className?: string }) {
  return <Select label={label} className={className} value={value} onChange={(e) => onChange(e.target.value)} options={[{ value: "", label: "اختر الموظف" }, ...ctx.members.map((m) => ({ value: m.id, label: m.name }))]} />;
}
export function MoneySelect({ ctx, value, onChange, label = "الخزينة", className }: { ctx: CustodyCtx; value: string; onChange: (id: string) => void; label?: string; className?: string }) {
  return <Select label={label} className={className} value={value} onChange={(e) => onChange(e.target.value)} options={[{ value: "", label: "اختر الخزينة" }, ...ctx.money.map((a) => ({ value: a.id, label: `${a.code} · ${a.name.ar}` }))]} />;
}

/** صور الفواتير: from the camera or the gallery, shrunk on the device */
export function PhotoField({ photos, onChange, label = "صور الفواتير", max = 6 }: { photos: string[]; onChange: (p: string[]) => void; label?: string; max?: number }) {
  const input = useRef<HTMLInputElement>(null);
  const add = async (files: FileList | null) => {
    if (!files) return;
    const out: string[] = [];
    for (const f of [...files].slice(0, max - photos.length)) {
      if (!f.type.startsWith("image/")) continue;
      const b = await shrink(f, 1000, 0.62);
      out.push(await new Promise<string>((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(b); }));
    }
    onChange([...photos, ...out]);
  };
  return (
    <div className="grid gap-1.5">
      <span className="text-[13px] font-semibold text-ink-2">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        {photos.map((p, i) => (
          <div key={i} className="relative size-16 overflow-hidden rounded-lg border border-line">
            <img src={p} alt={`${label} ${i + 1}`} className="size-full object-cover" />
            <button type="button" aria-label="شيل الصورة" className="absolute end-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-black/60 text-white" onClick={() => onChange(photos.filter((_, j) => j !== i))}><X className="size-3" /></button>
          </div>
        ))}
        {photos.length < max ? <Button type="button" size="sm" variant="outline" icon={<Camera className="size-4" />} onClick={() => input.current?.click()}>صوّر / ارفع</Button> : null}
        <input ref={input} type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
      </div>
    </div>
  );
}

/** لوحة التوقيع: the member signs with a finger or the mouse; the picture is kept with the document */
export function SignaturePad({ value, onChange, label = "توقيع المستلم" }: { value: string | null; onChange: (v: string | null) => void; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const r = c.getBoundingClientRect();
    c.width = Math.max(1, Math.round(r.width * 2));
    c.height = Math.max(1, Math.round(r.height * 2));
    const g = c.getContext("2d");
    if (!g) return;
    g.lineWidth = 4.5; g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = "#111";
    if (value) { const img = new Image(); img.onload = () => g.drawImage(img, 0, 0, c.width, c.height); img.src = value; }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const at = (e: React.PointerEvent<HTMLCanvasElement>) => { const r = e.currentTarget.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * e.currentTarget.width, y: ((e.clientY - r.top) / r.height) * e.currentTarget.height }; };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => { const g = e.currentTarget.getContext("2d"); if (!g) return; e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; const p = at(e); g.beginPath(); g.moveTo(p.x, p.y); };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => { if (!drawing.current) return; const g = e.currentTarget.getContext("2d"); if (!g) return; const p = at(e); g.lineTo(p.x, p.y); g.stroke(); dirty.current = true; };
  const up = () => { if (!drawing.current) return; drawing.current = false; if (dirty.current && ref.current) onChange(ref.current.toDataURL("image/png")); };
  const clear = () => { const c = ref.current; c?.getContext("2d")?.clearRect(0, 0, c.width, c.height); dirty.current = false; onChange(null); };
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-2"><PenLine className="size-4" />{label}</span>
        <Button type="button" size="sm" variant="ghost" icon={<Eraser className="size-4" />} onClick={clear}>امسح</Button>
      </div>
      <canvas ref={ref} aria-label={label} className={cn("h-32 w-full touch-none rounded-xl border-2 border-dashed bg-white", value ? "border-ok" : "border-line")} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} />
    </div>
  );
}

/** تأكيد بالرقم السري: the member types their own PIN on this device */
export function PinConfirm({ memberId, confirmed, onConfirmed }: { memberId: string; confirmed: boolean; onConfirmed: (ok: boolean) => void }) {
  const repo = useRepo();
  const { restaurant } = useSession();
  const [pin, setPin] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const check = async () => {
    if (!restaurant || !memberId) return;
    const m = await repo.auth.verifyPin(restaurant.id, memberId, pin).catch(() => null);
    setErr(m ? null : "الرقم السري غلط");
    onConfirmed(!!m);
    setPin("");
  };
  if (confirmed) return <Badge tone="ok" icon={<KeyRound className="size-3.5" />}>الموظف أكد برقمه السري</Badge>;
  return (
    <div className="flex items-end gap-2">
      <Input label="أو الرقم السري للموظف" type="password" inputMode="numeric" dir="ltr" className="num" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} error={err} wrapClassName="flex-1" />
      <Button type="button" variant="outline" disabled={!memberId || pin.length < 4} onClick={() => void check()} className="mb-0.5">تأكيد</Button>
    </div>
  );
}

export function Section({ title, action, children }: { title: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-[15.5px] font-bold">{title}</h2>{action}</div>
      {children}
    </section>
  );
}
export const fmtDay = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : "—");
/** custody figures are the employee's own money, not costs: always shown (the price permission does not hide them) */
export const fmt = (u: number, zero = "0.00") => (u === 0 ? zero : new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(u / 100_000));

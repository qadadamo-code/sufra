/** Small shared pieces of the branches / HQ / hall screens. */
import type { ReactNode } from "react";
import { Card, CardHeader, Input, Select } from "@/ui";
import { UNITS_PER_MAJOR, major, type Units } from "@/lib/money";
import type { Localized } from "@/data/types";
import { cn } from "@/lib/cn";

export function Panel({ title, subtitle, icon, action, children, className }: { title: ReactNode; subtitle?: ReactNode; icon?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={cn("min-w-0", className)}>
      <CardHeader title={title} subtitle={subtitle} icon={icon} action={action} />
      <div className="px-5 pb-5">{children}</div>
    </Card>
  );
}

/** a money field typed in pounds, stored in Units */
export function MoneyField({ label, value, onChange, disabled, hint }: { label: ReactNode; value: Units; onChange: (u: Units) => void; disabled?: boolean; hint?: ReactNode }) {
  return <Input label={label} hint={hint} type="number" inputMode="decimal" min={0} step="0.5" className="num" value={String(Math.round((value / UNITS_PER_MAJOR) * 100) / 100)} disabled={disabled} onChange={(e) => onChange(major(e.target.value || "0"))} />;
}

/** a whole-number field */
export function NumField({ label, value, onChange, min = 0, max, step = 1, disabled, hint }: { label: ReactNode; value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number; disabled?: boolean; hint?: ReactNode }) {
  return <Input label={label} hint={hint} type="number" inputMode="numeric" min={min} max={max} step={step} className="num" value={String(value)} disabled={disabled} onChange={(e) => onChange(Number(e.target.value || 0))} />;
}

/** a percentage field typed in % and stored in basis points */
export function PctField({ label, bp, onChange, disabled, hint }: { label: ReactNode; bp: number; onChange: (bp: number) => void; disabled?: boolean; hint?: ReactNode }) {
  return <Input label={label} hint={hint} type="number" inputMode="decimal" step="0.5" className="num" value={String(bp / 100)} disabled={disabled} onChange={(e) => onChange(Math.round(Number(e.target.value || 0) * 100))} end={<span className="px-2 text-muted">%</span>} />;
}

export function BranchSelect({ label, value, onChange, branches, all, loc }: { label: string; value: string; onChange: (id: string) => void; branches: { id: string; name: Localized }[]; all?: string; loc: (l: Localized) => string }) {
  const options = [...(all ? [{ value: "", label: all }] : []), ...branches.map((b) => ({ value: b.id, label: loc(b.name) }))];
  return <Select size="sm" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} options={options} />;
}

export function KV({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line py-1.5 text-[13.5px] last:border-0">
      <span className="text-muted">{k}</span>
      <span className="min-w-0 truncate text-end font-semibold">{v}</span>
    </div>
  );
}

/** a tiny horizontal bar (0–100) */
export function Meter({ value, tone = "primary" }: { value: number; tone?: "primary" | "ok" | "warn" | "danger" }) {
  const bg = { primary: "bg-primary", ok: "bg-ok", warn: "bg-warn", danger: "bg-danger" }[tone];
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-surface-2" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
      <span className={cn("block h-full rounded-full", bg)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </span>
  );
}

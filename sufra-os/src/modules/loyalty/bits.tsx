/** Small shared pieces for the Loyalty & Growth screens (Sufra tokens only). */
import { useMemo, type ReactNode } from "react";
import { Crown } from "lucide-react";
import type { TierDef } from "@/data/loyaltyTypes";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { qrMatrix } from "@/lib/receipt/qr";
import { Badge } from "@/ui";
import { useGrowth } from "./store";
import { memberRows } from "./derive";

export function TierChip({ tier, size = "md" }: { tier: Pick<TierDef, "name" | "color">; size?: "sm" | "md" }) {
  const { loc } = useT();
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border font-bold", size === "sm" ? "h-6 px-2 text-[11.5px]" : "h-7 px-2.5 text-[12.5px]")} style={{ color: tier.color, borderColor: `color-mix(in srgb, ${tier.color} 40%, transparent)`, background: `color-mix(in srgb, ${tier.color} 12%, transparent)` }}>
      <Crown className="size-3.5" aria-hidden />
      {loc(tier.name)}
    </span>
  );
}

export function Qr({ text, size = 168, label }: { text: string; size?: number; label: string }) {
  const m = useMemo(() => qrMatrix(text, "M"), [text]);
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`-2 -2 ${m.size + 4} ${m.size + 4}`} shapeRendering="crispEdges" className="rounded-xl bg-white p-1">
      <rect x={-2} y={-2} width={m.size + 4} height={m.size + 4} fill="#fff" />
      <path d={m.path} fill="#111" />
    </svg>
  );
}

export function Ring({ pct, color, size = 64, children }: { pct: number; color: string; size?: number; children?: ReactNode }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative inline-grid place-items-center" style={{ width: size, height: size }}>
      <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden className="-rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" stroke="var(--sf-line)" strokeWidth="6" />
        <circle cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0, Math.min(100, pct)) / 100)} className="transition-[stroke-dashoffset] duration-700" />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-[12px] font-bold num">{children}</span>
    </span>
  );
}

/** "needs owner setup: <ENV>" chip for features gated on keys. */
export function SetupChip({ env }: { env: string | null }) {
  const { L } = useT();
  if (!env) return <Badge tone="ok" size="sm" dot>{L("جاهز", "Ready")}</Badge>;
  return (
    <Badge tone="warn" size="sm" dot>
      {L("محتاج إعداد من المالك:", "needs owner setup:")} <code className="font-mono text-[11px]">{env}</code>
    </Badge>
  );
}

export function ReadOnlyNote({ show }: { show: boolean }) {
  const { L } = useT();
  if (!show) return null;
  return <p className="rounded-xl bg-surface-2 px-3 py-2 text-[13px] text-muted">{L("عرض فقط — التعديل لصلاحية «إدارة التسويق».", "View only — editing needs the “manage marketing” permission.")}</p>;
}

/** Derived member rows, recomputed when the store changes. */
export function useMemberRows() {
  const state = useGrowth();
  return useMemo(() => memberRows(state, new Date()), [state]);
}

export const churnTone = (band: "low" | "medium" | "high") => (band === "high" ? "danger" : band === "medium" ? "warn" : "ok") as "danger" | "warn" | "ok";

export function Kv({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line py-2 text-[14px] last:border-0">
      <span className="text-muted">{k}</span>
      <span className="num font-semibold">{v}</span>
    </div>
  );
}

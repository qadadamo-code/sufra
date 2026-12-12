/** Shared pieces for the Partners & Trust screens (control room, wizard, portals). Sufra tokens only. */
import type { ReactNode } from "react";
import { Award, BadgeCheck, Crown, Gem, ShieldAlert, ShieldCheck, ShieldX, Sprout, Store, Truck, Bike, Package, Building2, UserRound } from "lucide-react";
import type { EscrowState, PartnerKind, PartnerStatus, PartnerTier, RiskFlag } from "@/data/partnerTypes";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney, type Units } from "@/lib/money";
import { Badge, type Tone } from "@/ui";
import { KIND_LABEL, STATUS_LABEL, TIER_LABEL } from "./policy";
import { ESCROW_LABEL } from "./escrow";
import { hoursLeft } from "./disputes";

export const STATUS_TONE: Record<PartnerStatus, Tone> = {
  draft: "neutral",
  submitted: "info",
  under_review: "info",
  info_requested: "warn",
  rejected: "danger",
  withdrawn: "neutral",
  active: "ok",
  suspended: "danger",
  banned: "danger",
};
export const TIER_TONE: Record<PartnerTier, Tone> = { probation: "neutral", approved: "primary", gold: "brass", trial: "neutral", verified: "primary", partner: "ok", chain: "brass" };
const TIER_ICON: Record<PartnerTier, ReactNode> = { probation: <Sprout />, approved: <BadgeCheck />, gold: <Crown />, trial: <Sprout />, verified: <BadgeCheck />, partner: <Award />, chain: <Gem /> };
export const KIND_ICON: Record<PartnerKind, ReactNode> = { supplier: <Package />, shipping_company: <Truck />, delivery_company: <Building2 />, driver: <Bike />, restaurant: <Store /> };

export function TierBadge({ tier, size }: { tier: PartnerTier | null; size?: "sm" | "md" }) {
  const { loc } = useT();
  if (!tier) return null;
  return (
    <Badge tone={TIER_TONE[tier]} icon={TIER_ICON[tier]} size={size}>
      {loc(TIER_LABEL[tier])}
    </Badge>
  );
}

export function StatusBadge({ status, size }: { status: PartnerStatus; size?: "sm" | "md" }) {
  const { loc } = useT();
  const icon = status === "active" ? <ShieldCheck /> : status === "suspended" ? <ShieldAlert /> : status === "banned" || status === "rejected" ? <ShieldX /> : undefined;
  return (
    <Badge tone={STATUS_TONE[status]} icon={icon} dot={!icon} size={size}>
      {loc(STATUS_LABEL[status])}
    </Badge>
  );
}

export function KindBadge({ kind, size }: { kind: PartnerKind; size?: "sm" | "md" }) {
  const { loc } = useT();
  return (
    <Badge tone="neutral" icon={KIND_ICON[kind]} size={size}>
      {loc(KIND_LABEL[kind])}
    </Badge>
  );
}

export const ESCROW_TONE: Record<EscrowState, Tone> = { pending_funding: "neutral", held: "info", release_scheduled: "primary", released: "ok", frozen: "warn", refunded: "neutral", split: "brass", cancelled: "neutral" };
export function EscrowBadge({ state }: { state: EscrowState }) {
  const { loc } = useT();
  return (
    <Badge tone={ESCROW_TONE[state]} size="sm" dot>
      {loc(ESCROW_LABEL[state])}
    </Badge>
  );
}

export const FLAG_TONE: Record<RiskFlag["severity"], Tone> = { low: "info", medium: "warn", high: "danger" };

export function RiskPill({ score }: { score: number | null }) {
  const { L } = useT();
  if (score === null) return null;
  const tone: Tone = score < 30 ? "ok" : score < 60 ? "warn" : "danger";
  return (
    <Badge tone={tone} size="sm">
      {L("مخاطرة", "Risk")} <span className="num">{score}</span>
    </Badge>
  );
}

export function ScorePill({ score }: { score: number | null }) {
  const { L } = useT();
  if (score === null) return null;
  const tone: Tone = score >= 80 ? "ok" : score >= 60 ? "primary" : "warn";
  return (
    <Badge tone={tone} size="sm">
      {L("درجة", "Score")} <span className="num">{score}</span>
    </Badge>
  );
}

export function useMoney() {
  const { lang } = useT();
  return (u: Units) => formatMoney(u, { lang, whole: true });
}

/** "باقي 14 ساعة" / "متأخر 3 ساعات" */
export function Countdown({ deadline, now }: { deadline: string; now: string }) {
  const { L } = useT();
  const h = hoursLeft(deadline, now);
  const tone = h < 0 ? "text-danger" : h < 6 ? "text-warn" : "text-muted";
  return <span className={cn("num text-[12.5px] font-semibold", tone)}>{h < 0 ? L(`متأخر ${-h} ساعة`, `${-h}h overdue`) : L(`باقي ${h} ساعة`, `${h}h left`)}</span>;
}

/** labelled horizontal progress bar with a threshold */
export function ProgressRow({ label, have, need, pct, ok, fmt }: { label: ReactNode; have: number; need: number; pct: number; ok: boolean; fmt?: (n: number) => string }) {
  const f = fmt ?? ((n: number) => String(Math.round(n * 10) / 10));
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-2 text-[13.5px]">
        <span className="font-semibold">{label}</span>
        <span className={cn("num", ok ? "text-ok" : "text-muted")}>
          {f(have)} / {f(need)}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn("h-full rounded-full transition-[width] duration-500", ok ? "bg-ok" : pct > 70 ? "bg-primary" : "bg-warn")} style={{ width: `${Math.max(4, pct)}%` }} />
      </div>
    </div>
  );
}

/** a mini key/value list */
export function KV({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid gap-1.5 text-[13.5px]">
      {rows.map(([k, v], i) => (
        <div key={i} className="flex items-start justify-between gap-3">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 text-end font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export const fmtDate = (iso: string | null | undefined, lang: "ar" | "en") =>
  iso ? new Intl.DateTimeFormat(lang === "ar" ? "ar-EG" : "en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "short", year: "numeric" }).format(new Date(iso)) : "—";
export const fmtDateTime = (iso: string | null | undefined, lang: "ar" | "en") =>
  iso ? new Intl.DateTimeFormat(lang === "ar" ? "ar-EG" : "en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "—";

export function Empty({ icon, title, body }: { icon: ReactNode; title: ReactNode; body?: ReactNode }) {
  return (
    <div className="grid place-items-center gap-2 rounded-2xl border border-dashed border-line px-4 py-10 text-center">
      <span className="grid size-11 place-items-center rounded-2xl bg-surface-2 text-muted [&_svg]:size-5">{icon}</span>
      <div className="font-semibold">{title}</div>
      {body ? <div className="max-w-sm text-[13.5px] text-muted">{body}</div> : null}
    </div>
  );
}

export function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className={cn("h-9 shrink-0 rounded-full border px-3.5 text-[13.5px] font-semibold transition-colors", active ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface text-muted hover:text-ink")}>
      {children}
    </button>
  );
}

export function UserIcon() {
  return <UserRound />;
}

/** shown while the partner rows load from the cloud, or when the data layer refused a write */
export function SyncGate({ sync }: { sync: { ready: boolean; error: Error | null } }) {
  const { L } = useT();
  if (sync.error)
    return (
      <div role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-[14px] text-danger">
        <b>{L("الحفظ ما نجحش", "Saving failed")}</b> — {sync.error.message}
      </div>
    );
  return <div className="h-40 animate-pulse rounded-2xl bg-surface-2" aria-label={L("بنحمّل الشركاء", "Loading partners")} />;
}

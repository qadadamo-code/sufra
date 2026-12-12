/** Shared pieces for the logistics screens. Sufra tokens only. */
import { useEffect, useRef, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { CheckCircle2, Circle, Thermometer } from "lucide-react";
import type { LgxDoc, ShipmentData, ShipmentStatus } from "@/data/logisticsTypes";
import type { Localized } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney, type Units } from "@/lib/money";
import { clock, dayLabel } from "@/lib/time";
import { Badge, Segmented, Select } from "@/ui";
import { DeliveryMap, type MapHandle, type MapLine, type MapPin, type MapShape } from "@/modules/delivery/map/DeliveryMap";
import type { Zone } from "./lib/zones";
import { STATUS_LABEL, STATUS_TONE } from "./lib/lifecycle";
import { sdata } from "./ops";
import type { LgxView, Perspective } from "./useLgx";

export function useFmt() {
  const { lang, L } = useT();
  const money = (u: Units) => formatMoney(u, { lang, currency: "EGP" });
  const loc = (x: Localized | undefined | null) => (x ? L(x.ar, x.en) : "");
  const time = (iso: string | null | undefined) => (iso ? `${dayLabel(iso, lang)} ${clock(iso, lang)}` : "—");
  const hm = (iso: string | null | undefined) => (iso ? clock(iso, lang) : "—");
  return { money, loc, time, hm, lang, L };
}

export function StatusBadge({ status, size = "md" }: { status: string; size?: "sm" | "md" }) {
  const { loc } = useFmt();
  const st = status as ShipmentStatus;
  return (
    <Badge tone={STATUS_TONE[st] ?? "neutral"} dot size={size} pulse={st === "in_transit"}>
      {loc(STATUS_LABEL[st]) || status}
    </Badge>
  );
}

/** Sub-pages of the module (RTL-aware, scrolls on phones). */
export function LgxTabs({ items }: { items: { to: string; label: ReactNode; icon?: ReactNode; end?: boolean; count?: number | null }[] }) {
  const { L } = useT();
  return (
    <nav aria-label={L("أقسام الشحن", "Logistics sections")} className="-mx-4 flex gap-1 overflow-x-auto border-b border-line px-4 no-scrollbar md:mx-0 md:px-0">
      {items.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end={t.end}
          className={({ isActive }) =>
            cn("relative inline-flex h-11 shrink-0 items-center gap-2 px-3 text-[14px] font-semibold transition-colors [&_svg]:size-4", isActive ? "text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-[2.5px] after:rounded-full after:bg-primary" : "text-muted hover:text-ink")
          }
        >
          {t.icon}
          {t.label}
          {t.count ? <span className="num rounded-full bg-brass-soft px-1.5 text-[11.5px] text-brass-text">{t.count}</span> : null}
        </NavLink>
      ))}
    </nav>
  );
}

/** Demo "view as": the owner / platform can see the screens as the restaurant, a supplier or the platform. */
export function ViewAs({ v }: { v: LgxView }) {
  const { L } = useT();
  if (!v.canSwitch) return null;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Segmented<Perspective>
        size="sm"
        label={L("أشوف الشاشات كـ", "View as")}
        value={v.perspective}
        onChange={(p) => v.setView(p, p === "supplier" ? v.suppliers[0]?.id ?? null : null)}
        options={[
          { value: "restaurant", label: L("المطعم", "Restaurant") },
          { value: "supplier", label: L("المورد", "Supplier") },
          { value: "platform", label: L("المنصة", "Platform") },
        ]}
      />
      {v.perspective === "supplier" ? (
        <Select size="sm" aria-label={L("المورد", "Supplier")} value={v.partyId ?? ""} onChange={(e) => v.setView("supplier", e.target.value)} options={v.suppliers.map((s) => ({ value: s.id, label: s.name }))} />
      ) : null}
    </div>
  );
}

/** Map of shipments: pickup, drop-off, the truck on its trail. */
export function ShipMap({ rows, selectedId, onSelect, className, fitKey, zones }: { rows: LgxDoc[]; selectedId?: string | null; onSelect?: (id: string | null) => void; className?: string; fitKey?: string; zones?: Zone[] }) {
  const { L, lang } = useT();
  const mapRef = useRef<MapHandle>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const key = fitKey ?? `${rows.map((r) => r.id).join(",").slice(0, 200)}|${(zones ?? []).map((z) => z.id).join(",")}`;
  // fit again once the layout settles and whenever the box changes size (the first fit can run on a box that the grid
  // resizes a moment later, leaving the pins outside the view); stops once the user pans or zooms
  useEffect(() => {
    const box = wrap.current;
    if (!box) return;
    let touched = false;
    let t = 0;
    const refit = () => { if (!touched) { window.clearTimeout(t); t = window.setTimeout(() => mapRef.current?.fit(), 120); } };
    const stop = () => { touched = true; };
    box.addEventListener("pointerdown", stop);
    box.addEventListener("wheel", stop, { passive: true });
    const ro = new ResizeObserver(refit);
    ro.observe(box);
    refit();
    return () => { ro.disconnect(); window.clearTimeout(t); box.removeEventListener("pointerdown", stop); box.removeEventListener("wheel", stop); };
  }, [key]);
  const shapes: MapShape[] = (zones ?? []).map((z) => ({ id: `zone:${z.id}`, geometry: z.geometry, color: "var(--sf-primary)", label: z.name[lang], dim: true }));
  const pins: MapPin[] = [];
  const lines: MapLine[] = [];
  for (const r of rows) {
    const s = sdata(r);
    const last = s.trail.at(-1);
    const sel = r.id === selectedId;
    if (sel || rows.length < 6) {
      pins.push({ id: `${r.id}:p`, lat: s.pickup.lat, lng: s.pickup.lng, kind: "kitchen", tone: "muted", label: sel ? s.pickup.name : undefined });
      pins.push({ id: `${r.id}:d`, lat: s.dropoff.lat, lng: s.dropoff.lng, kind: "door", tone: "primary", text: r.code.slice(-3), label: sel ? s.dropoff.name : undefined });
    }
    if (last) {
      pins.push({ id: r.id, lat: last.lat, lng: last.lng, kind: "rider", tone: r.status === "at_dropoff" ? "ok" : "brass", label: sel || rows.length < 4 ? r.code : undefined });
      lines.push({ id: `${r.id}:t`, points: s.trail.map((p) => ({ lat: p.lat, lng: p.lng })), color: "var(--sf-brass)" });
      if (sel) lines.push({ id: `${r.id}:r`, points: [{ lat: last.lat, lng: last.lng }, { lat: s.dropoff.lat, lng: s.dropoff.lng }], dashed: true });
    } else if (sel) {
      lines.push({ id: `${r.id}:r`, points: [{ lat: s.pickup.lat, lng: s.pickup.lng }, { lat: s.dropoff.lat, lng: s.dropoff.lng }], dashed: true });
    }
  }
  return (
    <div ref={wrap} className="min-w-0">
    <DeliveryMap
      ref={mapRef}
      minZoom={6}
      shapes={shapes}
      className={cn("h-72 w-full overflow-hidden rounded-xl border border-line", className)}
      ariaLabel={L("خريطة الشحنات", "Shipments map")}
      pins={pins}
      lines={lines}
      selectedId={selectedId ?? null}
      onSelect={(id) => onSelect?.(id ? id.split(":")[0] : null)}
      fitKey={key}
    />
    </div>
  );
}

/** Timeline of a shipment's events (newest last). */
export function Timeline({ s }: { s: ShipmentData }) {
  const { loc, time } = useFmt();
  return (
    <ol className="relative space-y-3 ps-6">
      <span aria-hidden className="absolute inset-y-1 start-[9px] w-px bg-line" />
      {s.events.map((e, i) => {
        const last = i === s.events.length - 1;
        return (
          <li key={`${e.at}:${i}`} className="relative">
            <span className={cn("absolute -start-6 top-0.5 grid size-[19px] place-items-center rounded-full bg-surface", last ? "text-primary" : "text-ok")}>
              {last ? <Circle className="size-4 fill-current" /> : <CheckCircle2 className="size-4" />}
            </span>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-semibold text-ink">{loc(STATUS_LABEL[e.status as ShipmentStatus]) || e.status}</span>
              <span className="tabular-nums text-[12.5px] text-muted">{time(e.at)}</span>
            </div>
            <div className="text-[13px] text-muted">{[e.by, e.note].filter(Boolean).join(" · ")}</div>
          </li>
        );
      })}
    </ol>
  );
}

/** Small temperature chart (inline SVG) against the limit. */
export function TempChart({ temps, limit }: { temps: ShipmentData["temps"]; limit: number }) {
  const { L, hm } = useFmt();
  if (!temps.length) return <p className="text-[13px] text-muted">{L("مفيش قراءات حرارة.", "No temperature readings.")}</p>;
  const w = 320, h = 90, pad = 6;
  const vals = temps.map((t) => t.c);
  const lo = Math.min(0, ...vals, limit) - 1, hi = Math.max(...vals, limit) + 1;
  const x = (i: number) => pad + (i / Math.max(1, temps.length - 1)) * (w - 2 * pad);
  const y = (v: number) => h - pad - ((v - lo) / (hi - lo)) * (h - 2 * pad);
  const broke = vals.some((v) => v > limit);
  return (
    <figure className="space-y-1">
      <svg viewBox={`0 0 ${w} ${h}`} className="h-24 w-full" role="img" aria-label={L(`سجل الحرارة، الحد ${limit}°`, `Temperature log, limit ${limit}°`)}>
        <line x1={pad} x2={w - pad} y1={y(limit)} y2={y(limit)} stroke="var(--sf-danger)" strokeDasharray="4 4" strokeWidth={1} />
        <polyline fill="none" stroke={broke ? "var(--sf-danger)" : "var(--sf-info)"} strokeWidth={2} points={temps.map((t, i) => `${x(i)},${y(t.c)}`).join(" ")} />
        {temps.map((t, i) => <circle key={i} cx={x(i)} cy={y(t.c)} r={2.5} fill={t.c > limit ? "var(--sf-danger)" : "var(--sf-info)"} />)}
      </svg>
      <figcaption className="flex items-center justify-between text-[12px] text-muted">
        <span className="inline-flex items-center gap-1"><Thermometer className="size-3.5" />{L(`الحد ${limit}°م`, `Limit ${limit}°C`)}</span>
        <span className="tabular-nums">{hm(temps[0].at)} – {hm(temps.at(-1)!.at)} · {L("أعلى", "max")} {Math.max(...vals)}°</span>
      </figcaption>
    </figure>
  );
}

export function Row({ k, v, className }: { k: ReactNode; v: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 py-1.5 text-[14px]", className)}>
      <span className="text-muted">{k}</span>
      <span className="min-w-0 text-end font-medium text-ink">{v}</span>
    </div>
  );
}

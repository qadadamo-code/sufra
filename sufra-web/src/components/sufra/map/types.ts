import Supercluster from "supercluster";
import type { LatLng } from "@/lib/geo";

export type MapPoint = { id: string; lat: number; lng: number; label: string; tone?: "open" | "closed" | "offer" | "courier"; kind?: "restaurant" | "cafe" | "cafeteria" | "ahwa" | "hotel" };
export type UserDot = LatLng & { accuracy?: number | null };

export interface MapProps {
  points?: MapPoint[];
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  /** the user's real position (GPS): blue-teal dot + accuracy circle */
  user?: UserDot | null;
  /** the origin when it is NOT GPS (home or chosen area): brass house marker */
  origin?: LatLng | null;
  center?: LatLng;
  zoom?: number;
  /** fit all points (+ user/origin) on first render */
  fit?: boolean;
  /** tap-to-pick mode (account home picker) */
  onPick?: (p: LatLng) => void;
  /** a dashed route line (tracking) */
  path?: LatLng[];
  className?: string;
  ariaLabel?: string;
}

export interface EngineHandle {
  zoomBy(delta: number): void;
  panTo(p: LatLng, zoom?: number): void;
  fit(): void;
}

export interface EngineProps extends MapProps {
  /** one-finger drag allowed on touch screens (the user tapped "move map") */
  touchDrag: boolean;
  dark: boolean;
  rtl: boolean;
  labels: { cluster: (n: number) => string; you: string; home: string; coopWheel: string; coopWheelMac: string; coopTouch: string };
  lang: "ar" | "en";
  onReady: () => void;
  onFail: (reason: string) => void;
  /** a gesture the map won't take (one-finger drag on touch, plain wheel) → show the hint */
  onHint: (kind: "touch" | "wheel") => void;
}

export const CAIRO: LatLng = { lat: 30.045, lng: 31.235 };

/** Screen-independent clustering shared by both engines. */
export function makeIndex(points: MapPoint[]) {
  const sc = new Supercluster<{ id: string }, Record<string, never>>({ radius: 80, maxZoom: 16, minPoints: 3 });
  sc.load(points.map((p) => ({ type: "Feature", properties: { id: p.id }, geometry: { type: "Point", coordinates: [p.lng, p.lat] } })));
  return sc;
}

export const toneColor = (t?: MapPoint["tone"]) => (t === "offer" || t === "courier" ? "var(--sf-brass)" : t === "closed" ? "var(--sf-muted)" : "var(--sf-primary)");

/** Hotels get their own pin colour (like Google's pink lodging pins), in the Sufra palette. */
// category colour stays constant (like Google); an offer adds a brass dot, closed places go grey
const kindColor = (p: MapPoint) => (p.kind === "hotel" ? "var(--sf-hotel, #7a4e9c)" : p.kind && p.tone === "offer" ? "var(--sf-primary)" : toneColor(p.tone));
/** Category glyphs (Lucide-style, 12 px, drawn inside the pin head at 8,8.5). */
const GLYPH: Record<string, string> = {
  // fork & knife
  restaurant: `<path d="M3 2v4.5a1.5 1.5 0 0 0 3 0V2M4.5 2v10M10 12V2c-1.4 0-2.5 1.6-2.5 3.6V8H10" fill="none" stroke="var(--card)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`,
  // cup
  cafe: `<path d="M2 4.5h7.5v3.2A3.3 3.3 0 0 1 6.2 11h-.9A3.3 3.3 0 0 1 2 7.7zM9.5 5.5h.8a1.6 1.6 0 0 1 0 3.2h-.8M4 1.5v1.2M6.5 1.5v1.2" fill="none" stroke="var(--card)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`,
  // bed
  hotel: `<path d="M1.5 3v8M1.5 8.5h10V11M11.5 8.5V7a2 2 0 0 0-2-2H6v3.5M3.8 6.2a1.1 1.1 0 1 0 0 .01" fill="none" stroke="var(--card)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`,
};
/** Pin markup (HTML string — MapLibre markers, Leaflet divIcon and Google AdvancedMarker all take it). */
export function pinHtml(p: MapPoint, selected: boolean): string {
  const c = kindColor(p);
  const s = selected ? 1.3 : 1;
  const esc = p.label.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
  const icon =
    p.tone === "courier"
      ? `<path d="M9 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm14 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0z" fill="var(--card)"/>`
      : `<g transform="translate(7.5 8)">${GLYPH[p.kind === "ahwa" || p.kind === "cafeteria" ? "cafe" : p.kind ?? "restaurant"] ?? GLYPH.restaurant}</g>`;
  const dot = p.tone === "offer" && p.kind !== "hotel" ? `<circle cx="23" cy="6" r="4" fill="var(--sf-brass)" stroke="var(--card)" stroke-width="1.5"/>` : "";
  return `<div class="sf-pin${selected ? " is-sel" : ""}${p.tone === "closed" ? " is-closed" : ""}" style="--s:${s}"><svg width="28" height="36" viewBox="0 0 28 36" aria-hidden="true"><path d="M14 35s11-11.2 11-20A11 11 0 0 0 3 15c0 8.8 11 20 11 20z" fill="${c}" stroke="var(--card)" stroke-width="2"/>${icon}${dot}</svg>${selected ? `<span class="sf-pin-label">${esc}</span>` : ""}</div>`;
}
export function clusterHtml(n: number): string {
  const d = Math.round(Math.min(44, 26 + Math.sqrt(n) * 2.6));
  return `<div class="sf-cluster" style="width:${d}px;height:${d}px"><span>${n}</span></div>`;
}
export const userHtml = `<div class="sf-user"><i></i></div>`;
export const originHtml = `<div class="sf-origin"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" fill="currentColor"/></svg></div>`;

/** Resolve a CSS custom property to a concrete colour (SVG/canvas attributes can't take var()). */
export function cssVar(name: string, fallback = "#0d5a53"): string {
  if (typeof document === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

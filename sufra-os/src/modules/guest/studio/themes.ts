/**
 * Menu Studio themes (docs/spec/menu-studio.md). A theme is a full set of Sufra colour tokens (--sf-*), so the public
 * menu, its sheets and dialogs all follow it. The owner may override the main and accent colours; hover, soft and ink
 * shades are derived here so text on a button always keeps a readable contrast. Pure: no DOM.
 */
import type { MenuDesign, MenuTheme } from "@/data/guestTypes";

type Palette = Record<"bg" | "bgDeep" | "surface" | "surface2" | "surface3" | "ink" | "ink2" | "muted" | "faint" | "line" | "lineStrong" | "primary" | "brass", string>;

export const MENU_THEMES: Record<MenuTheme, { ar: string; en: string; light: Palette; dark: Palette }> = {
  sufra: {
    ar: "سُفرة", en: "Sufra",
    light: { bg: "#e9eee9", bgDeep: "#dfe6e0", surface: "#ffffff", surface2: "#f4f7f4", surface3: "#eaf0eb", ink: "#16211e", ink2: "#2c3a35", muted: "#5b6a64", faint: "#8a9892", line: "#d3dbd5", lineStrong: "#b9c5bd", primary: "#0d5a53", brass: "#a8700c" },
    dark: { bg: "#0e1412", bgDeep: "#0a0f0d", surface: "#162019", surface2: "#1b2620", surface3: "#212d27", ink: "#e6eee9", ink2: "#c9d5cf", muted: "#93a59d", faint: "#6d7f77", line: "#2a3832", lineStrong: "#3a4a43", primary: "#3db3a3", brass: "#d9a441" },
  },
  classic: {
    ar: "كلاسيك", en: "Classic",
    light: { bg: "#f6f1e7", bgDeep: "#ece4d3", surface: "#fffdf8", surface2: "#faf5ea", surface3: "#f1e9d8", ink: "#2b1d12", ink2: "#45321f", muted: "#76624b", faint: "#a08d74", line: "#e3d8c2", lineStrong: "#cfbf9f", primary: "#7a2e1d", brass: "#b07d1f" },
    dark: { bg: "#17110c", bgDeep: "#110c08", surface: "#211912", surface2: "#281f17", surface3: "#30251b", ink: "#f3e9da", ink2: "#dccdb6", muted: "#a8977e", faint: "#7a6b56", line: "#3a2e22", lineStrong: "#4d3e2e", primary: "#d47a5c", brass: "#e0b357" },
  },
  midnight: {
    ar: "ليلي", en: "Midnight",
    light: { bg: "#eceef5", bgDeep: "#e1e4ee", surface: "#ffffff", surface2: "#f5f6fa", surface3: "#e9ecf4", ink: "#151a2c", ink2: "#2a3048", muted: "#5d6480", faint: "#8b91a8", line: "#d6daea", lineStrong: "#bcc2d8", primary: "#3446a8", brass: "#c08a1e" },
    dark: { bg: "#0b0e1a", bgDeep: "#070a13", surface: "#131829", surface2: "#191f33", surface3: "#20273e", ink: "#e8ebf7", ink2: "#c7cce3", muted: "#8f96b5", faint: "#667090", line: "#262e48", lineStrong: "#343e5e", primary: "#7f8cff", brass: "#f0c060" },
  },
  garden: {
    ar: "جنينة", en: "Garden",
    light: { bg: "#eef3e6", bgDeep: "#e3ebd8", surface: "#ffffff", surface2: "#f6f9f1", surface3: "#eaf1df", ink: "#18240f", ink2: "#2f3f22", muted: "#5d6c4d", faint: "#8b997b", line: "#d6e0c8", lineStrong: "#bccba9", primary: "#3f7a1f", brass: "#b5791a" },
    dark: { bg: "#0f150b", bgDeep: "#0b1008", surface: "#172012", surface2: "#1d2817", surface3: "#24311c", ink: "#e8f1de", ink2: "#cddabf", muted: "#97a787", faint: "#6f7f60", line: "#2b3a22", lineStrong: "#3b4d2f", primary: "#8cc860", brass: "#e1ae4c" },
  },
  sunset: {
    ar: "غروب", en: "Sunset",
    light: { bg: "#fbefe8", bgDeep: "#f5e2d7", surface: "#ffffff", surface2: "#fdf6f2", surface3: "#f8e9e0", ink: "#2c1610", ink2: "#4a2a1f", muted: "#80594a", faint: "#ad8a7b", line: "#efd9cd", lineStrong: "#e0bfad", primary: "#c2461f", brass: "#c48a17" },
    dark: { bg: "#1a0f0b", bgDeep: "#130b08", surface: "#241612", surface2: "#2c1b16", surface3: "#35211b", ink: "#f8e9e2", ink2: "#e5cdc1", muted: "#b2917f", faint: "#866757", line: "#402820", lineStrong: "#54362b", primary: "#ff7c52", brass: "#f2bd52" },
  },
  minimal: {
    ar: "بسيط", en: "Minimal",
    light: { bg: "#f4f4f2", bgDeep: "#ebebe8", surface: "#ffffff", surface2: "#f9f9f8", surface3: "#efefec", ink: "#111111", ink2: "#2a2a2a", muted: "#666666", faint: "#999999", line: "#e2e2de", lineStrong: "#cbcbc6", primary: "#111111", brass: "#8a6a2a" },
    dark: { bg: "#0d0d0d", bgDeep: "#080808", surface: "#171717", surface2: "#1d1d1d", surface3: "#242424", ink: "#f2f2f2", ink2: "#d4d4d4", muted: "#9a9a9a", faint: "#6c6c6c", line: "#2c2c2c", lineStrong: "#3c3c3c", primary: "#f2f2f2", brass: "#d6b26a" },
  },
};

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (c: number[]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
/** mix a into b by t (0 = a, 1 = b) */
export function mix(a: string, b: string, t: number): string {
  const x = rgb(a), y = rgb(b);
  return toHex(x.map((v, i) => v + (y[i] - v) * t));
}
/** WCAG relative luminance */
export function luminance(h: string): number {
  const [r, g, b] = rgb(h).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
/** white or near-black text, whichever reads better on the colour */
export function inkOn(h: string): string {
  return contrast(h, "#ffffff") >= contrast(h, "#111111") ? "#ffffff" : "#111111";
}

/** the --sf-* custom properties for a design in light or dark */
export function designVars(d: Pick<MenuDesign, "theme" | "primary" | "accent">, dark: boolean): Record<string, string> {
  const p = MENU_THEMES[d.theme][dark ? "dark" : "light"];
  const primary = d.primary || p.primary;
  const brass = d.accent || p.brass;
  return {
    "--sf-bg": p.bg, "--sf-bg-deep": p.bgDeep, "--sf-surface": p.surface, "--sf-surface-2": p.surface2, "--sf-surface-3": p.surface3,
    "--sf-ink": p.ink, "--sf-ink-2": p.ink2, "--sf-muted": p.muted, "--sf-faint": p.faint, "--sf-line": p.line, "--sf-line-strong": p.lineStrong,
    "--sf-primary": primary,
    "--sf-primary-hover": mix(primary, dark ? "#ffffff" : "#000000", 0.12),
    "--sf-primary-ink": inkOn(primary),
    "--sf-primary-soft": mix(p.surface, primary, dark ? 0.22 : 0.16),
    "--sf-brass": brass,
    "--sf-brass-ink": inkOn(brass),
    "--sf-brass-soft": mix(p.surface, brass, dark ? 0.22 : 0.18),
    "--sf-brass-text": dark ? mix(brass, "#ffffff", 0.25) : mix(brass, "#000000", 0.35),
  };
}

/** Egyptian mobile → wa.me number (01xxxxxxxxx → 201xxxxxxxxx); null when not a mobile */
export function waNumber(phone: string): string | null {
  const d = phone.replace(/[^\d]/g, "");
  if (/^01[0125]\d{8}$/.test(d)) return `2${d}`;
  if (/^201[0125]\d{8}$/.test(d)) return d;
  return null;
}

export interface WaLine {
  qty: number;
  name: string;
  options: string[];
  notes: string;
  total: string;
}
/** the order message the guest sends the restaurant on WhatsApp (plain text, one line per dish) */
export function waOrderText(x: { restaurant: string; lines: WaLine[]; total: string; lang: "ar" | "en"; link: string }): string {
  const ar = x.lang === "ar";
  const rows = x.lines.map((l) => {
    const extra = [l.options.join("، "), l.notes].filter(Boolean).join(" · ");
    return `• ${l.qty} × ${l.name}${extra ? ` (${extra})` : ""} — ${l.total}`;
  });
  return [
    ar ? `أهلاً ${x.restaurant}، عايز أطلب:` : `Hi ${x.restaurant}, I'd like to order:`,
    ...rows,
    ar ? `الإجمالي: ${x.total}` : `Total: ${x.total}`,
    "",
    ar ? "الاسم:" : "Name:",
    ar ? "العنوان / استلام:" : "Address / pickup:",
    "",
    x.link,
  ].join("\n");
}

/** a social field (handle or https link) → the link to open */
export function socialHref(kind: string, v: string): string | null {
  if (!v) return null;
  if (v.startsWith("https://")) return v;
  const base: Record<string, string> = { instagram: "https://instagram.com/", facebook: "https://facebook.com/", tiktok: "https://tiktok.com/@", x: "https://x.com/" };
  return base[kind] ? base[kind] + encodeURIComponent(v) : null;
}

/**
 * Places that are on Sufra (they run Sufra OS): their guests book and order online through the OS guest pages.
 * Everything else on the marketplace is public OpenStreetMap data — we never pretend those take online bookings:
 * they get "احجز بالتليفون" with their real phone when OSM has one.
 *
 * Real partners are linked by the marketplace slug (VITE_SUFRA_PARTNERS="web-slug:os-slug,…"); the demo restaurant
 * (Sufra OS seed, slug sufra-zamalek) is always listed as a clearly-labelled demo.
 */
import type { Restaurant } from "./data";

export const OS_BASE: string = import.meta.env?.VITE_OS_URL?.replace(/\/$/, "") || "/app";

export interface Partner {
  osSlug: string;
  ar: string;
  en: string;
  areaAr: string;
  areaEn: string;
  demo: boolean;
}

export const DEMO_PARTNER: Partner = { osSlug: "sufra-zamalek", ar: "مطعم سُفرة – الزمالك", en: "Sufra Restaurant – Zamalek", areaAr: "الزمالك", areaEn: "Zamalek", demo: true };

export function parsePartners(env: string | undefined | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of (env ?? "").split(",")) {
    const [web, os] = pair.split(":").map((s) => s?.trim() ?? "");
    if (web && os && /^[a-z0-9][a-z0-9-]{1,62}$/.test(os)) out[web] = os;
  }
  return out;
}

const LINKED = parsePartners(import.meta.env?.VITE_SUFRA_PARTNERS);

/** the Sufra OS slug of a marketplace place, or null when it isn't on Sufra */
export const osSlugOf = (r: Pick<Restaurant, "slug">, linked: Record<string, string> = LINKED): string | null => linked[r.slug] ?? null;

export const bookUrl = (osSlug: string) => `${OS_BASE}/r/${osSlug}/book`;
export const orderUrl = (osSlug: string) => `${OS_BASE}/r/${osSlug}`;

/** tel: link for a real phone (Egyptian formats, Arabic digits) — null when there is none */
export function telHref(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/[٠-٩]/g, (x) => String("٠١٢٣٤٥٦٧٨٩".indexOf(x))).replace(/[^\d+]/g, "");
  return d.replace(/\D/g, "").length >= 5 ? `tel:${d}` : null;
}

export type BookAction = { kind: "online"; book: string; order: string } | { kind: "phone"; tel: string; phone: string } | { kind: "none" };

export function bookActionFor(r: Pick<Restaurant, "slug" | "phone">, linked?: Record<string, string>): BookAction {
  const os = osSlugOf(r, linked);
  if (os) return { kind: "online", book: bookUrl(os), order: orderUrl(os) };
  const tel = telHref(r.phone);
  return tel ? { kind: "phone", tel, phone: r.phone } : { kind: "none" };
}

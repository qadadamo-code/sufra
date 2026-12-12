/// <reference types="vite/client" />
declare module "virtual:media" {
  export const images: string[];
  export const videos: string[];
  export const credits: Record<
    string,
    { title?: string; creator?: string; creator_url?: string; license?: string; license_version?: string; license_url?: string; source_url?: string; provider?: string }
  >;
}
declare module "*.module.css" {
  const classes: Record<string, string>;
  export default classes;
}
interface ImportMetaEnv {
  /** Optional: Google Maps JavaScript API + Places API (New) browser key. Unset → OpenStreetMap map, no Google ratings. */
  readonly VITE_GOOGLE_MAPS_KEY?: string;
  /** Optional: a Google Cloud map ID (needed for advanced markers in production; "DEMO_MAP_ID" otherwise). */
  readonly VITE_GOOGLE_MAP_ID?: string;
  /** set by vite.config: "1" when /api/ask is deployed alongside the site */
  readonly VITE_HAS_API?: string;
  /** Optional: where Sufra OS guest pages live (default "/app") */
  readonly VITE_OS_URL?: string;
  /** Optional: marketplace places that run Sufra OS, "web-slug:os-slug,…" (src/lib/partners.ts) */
  readonly VITE_SUFRA_PARTNERS?: string;
  /** Optional: Supabase project URL + public anon key → sponsored slots read lg_public_sponsored (src/lib/sponsored-remote.ts) */
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}

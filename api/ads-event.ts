/**
 * Repo-root entry for /api/ads-event (sponsored impressions/clicks), used when the Vercel project's Root Directory
 * is the repository root. The implementation lives in sufra-web/api/ads-event.ts (see that file for env vars).
 */
export { default } from "../sufra-web/api/ads-event";
// must be a literal here: Vercel reads the runtime statically from the entry file
export const config = { runtime: "edge" };

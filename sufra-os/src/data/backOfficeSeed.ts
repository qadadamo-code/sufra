/**
 * المكتب الخلفي — the local demo's back office (src/modules/cc/backoffice/seed.ts) as stored rows: the books, drawers,
 * custody, stores, recipes, printers, approvals and audit of the Zamalek restaurant, on its Zamalek and Maadi branches.
 * Local demo only (like ./branchSeed.ts); a cloud restaurant starts empty and its owner may load the same set from the
 * back-office screen.
 */
import { seedId } from "@/lib/id";
import { seedSet, toRows } from "@/modules/cc/backoffice/store";
import type { SeedData } from "./seed";
import { MARKET_BRANCH } from "./marketSeed";
import { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID } from "./seedIds";

export function addBackOfficeDemo(data: SeedData, now: Date) {
  const R = DEMO_RESTAURANT_ID;
  if (!data.restaurants.some((r) => r.id === R)) return;
  const maadi = data.branches.some((b) => b.id === MARKET_BRANCH.maadi) ? MARKET_BRANCH.maadi : DEMO_BRANCH_ID;
  const known = new Set(data.branches.filter((b) => b.restaurantId === R).map((b) => b.id));
  const at = now.toISOString();
  const rows = toRows(seedSet({ zamalek: DEMO_BRANCH_ID, maadi }, R), R, { id: (kind, code) => seedId(`sufra-zamalek:bo:${kind}:${code}`), branchOk: (id) => !!id && known.has(id), now: at });
  const stamp = <T extends { createdAt?: string }>(r: T) => ({ ...r, createdAt: r.createdAt ?? at, updatedAt: r.createdAt ?? at });
  data.boDocs = [...(data.boDocs ?? []), ...rows.boDocs.map(stamp)] as SeedData["boDocs"];
  data.boSettings = [...(data.boSettings ?? []), ...rows.boSettings.map(stamp)] as SeedData["boSettings"];
  data.boDrawerSessions = [...(data.boDrawerSessions ?? []), ...rows.boDrawerSessions.map((r) => ({ ...r, createdAt: r.openedAt, updatedAt: r.closedAt ?? r.openedAt }))] as SeedData["boDrawerSessions"];
  data.boCashMoves = [...(data.boCashMoves ?? []), ...rows.boCashMoves.map((r) => ({ ...r, createdAt: r.at, updatedAt: r.at }))] as SeedData["boCashMoves"];
  data.boTempReadings = [...(data.boTempReadings ?? []), ...rows.boTempReadings.map((r) => ({ ...r, createdAt: r.at, updatedAt: r.at }))] as SeedData["boTempReadings"];
  data.boApprovalRules = [...(data.boApprovalRules ?? []), ...rows.boApprovalRules.map(stamp)] as SeedData["boApprovalRules"];
  data.boPeriods = [...(data.boPeriods ?? []), ...rows.boPeriods.map(stamp)] as SeedData["boPeriods"];
  // the audit trail is the app's audit_log, which also feeds supabase/seed.sql: the back office adds to it as people work
}

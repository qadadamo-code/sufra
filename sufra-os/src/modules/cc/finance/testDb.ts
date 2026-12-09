/** An in-memory database for the finance tests. */
import { LocalAdapter } from "@/data/local/LocalAdapter";
import { makeDb } from "@/data/hooks";
import { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID } from "@/data/bareSeed";
import { buildTestKitchen } from "@/lib/costing/testKitchen";

export async function financeDb() {
  const repo = new LocalAdapter({ name: `fin-test-${Math.random()}`, memory: true, buildSeed: buildTestKitchen, now: () => new Date("2026-11-18T10:00:00Z") });
  await repo.ready();
  return makeDb(repo, DEMO_RESTAURANT_ID, DEMO_BRANCH_ID, null);
}

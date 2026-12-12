import { describe, expect, it } from "vitest";
import { buildSeed } from "./seed";
import { DEMO_BRANCHES } from "./branchSeed";
import { readState } from "@/modules/cc/branches/docs";
import { validateProfile } from "@/modules/cc/branches/org";
import { detectAnomalies } from "@/modules/cc/branches/smart";
import { transferIdeas } from "@/modules/cc/branches/sourcing";
import { addDays, localParts } from "@/modules/cc/branches/geo";

describe("branches & hall demo seed", () => {
  const now = new Date("2026-12-12T18:00:00Z");
  const { data } = buildSeed(now);
  const state = readState(data.branchDocs);
  it("adds مدينة نصر، الشيخ زايد، الإسكندرية with unique codes", () => {
    const names = data.branches.map((b) => b.name.ar);
    for (const n of ["فرع مدينة نصر", "فرع الشيخ زايد", "فرع الإسكندرية"]) expect(names).toContain(n);
    const mine = data.branches.filter((b) => b.restaurantId === data.restaurants[0].id);
    expect(new Set(mine.map((b) => b.etaBranchCode)).size).toBe(mine.length);
    expect(new Set(mine.map((b) => b.code)).size).toBe(mine.length);
  });
  it("every doc points at a real branch and every branch has a valid profile", () => {
    const ids = new Set(data.branches.map((b) => b.id));
    for (const d of data.branchDocs) if (d.branchId) expect(ids.has(d.branchId)).toBe(true);
    for (const b of Object.values(DEMO_BRANCHES)) {
      const p = state.profiles.find((x) => x.data.branchId === b)!.data;
      expect(validateProfile(p, state.settings)).toEqual([]);
    }
  });
  it("plants anomalies and transfer ideas the HQ board shows", () => {
    const y = addDays(localParts(now).day, -1);
    const an = detectAnomalies(state.dayStats, y, state.settings.hq.anomalyZ);
    expect(an.some((a) => a.branchId === DEMO_BRANCHES.nasr && a.metric === "sales" && a.direction === "down")).toBe(true);
    expect(an.some((a) => a.branchId === DEMO_BRANCHES.alex && a.metric === "voids")).toBe(true);
    const geo = Object.fromEntries(state.profiles.map((p) => [p.data.branchId, p.data.geo]));
    expect(transferIdeas(state.stock, geo, state.settings).length).toBeGreaterThan(0);
  });
});

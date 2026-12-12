import { afterAll, describe, expect, it } from "vitest";
import { LocalAdapter } from "@/data/local/LocalAdapter";
import { makeDb } from "@/data/hooks";
import { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID, staffId } from "@/data/seed";
import { applyChartTemplate, chartExtrasFor, chartFor } from "./chartTemplate";

describe("chart template from the restaurant type", () => {
  it("the base chart for a restaurant, café extras on top, all valid", () => {
    expect(chartExtrasFor("eg-restaurant")).toEqual([]);
    expect(chartExtrasFor("none", { multiCurrency: true })).toEqual([]);
    expect(chartExtrasFor("eg-cafe").map((a) => a.code)).toEqual(["1143", "4105", "5104"]);
    expect(chartExtrasFor("eg-restaurant", { multiCurrency: true }).map((a) => a.code)).toEqual(["1105"]);
    for (const t of ["eg-restaurant", "eg-cafe"] as const) expect(chartFor(t, { multiCurrency: true }).problems).toEqual([]);
    expect(chartFor("none").chart).toEqual([]);
  });

  const repo = new LocalAdapter({ name: "chart-template-test", memory: true, sessionKey: "chart-template-test.session" });
  afterAll(() => repo.close());
  const db = makeDb(repo, DEMO_RESTAURANT_ID, DEMO_BRANCH_ID, staffId("owner"));
  it("saves the extra accounts once through the back-office docs", async () => {
    await repo.ready();
    expect(await applyChartTemplate(db, "eg-cafe")).toEqual(["1143", "4105", "5104"]);
    expect(await applyChartTemplate(db, "eg-cafe", { multiCurrency: true })).toEqual(["1105"]);
    const docs = await db.list("boDocs", { where: { kind: "account" } });
    expect(docs.map((d) => d.code).sort()).toEqual(["1105", "1143", "4105", "5104"]);
  });
});

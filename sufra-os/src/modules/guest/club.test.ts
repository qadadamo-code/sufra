// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/modules/loyalty/settings";
import { clubKey, clubView, readClub, saveClub } from "./club";

describe("guest club badge", () => {
  beforeEach(() => localStorage.clear());

  it("maps points to the Loyalty module's default tiers", () => {
    expect(clubView(0).tier?.id).toBe("bronze");
    const s = clubView(600);
    expect(s.tier?.id).toBe("silver");
    expect(s.next?.id).toBe("gold");
    expect(s.missing).toBe(900);
    expect(clubView(5000).next).toBeNull();
  });

  it("shows no tier when tiers are not measured in points", () => {
    expect(clubView(600, { ...DEFAULT_SETTINGS.tiers, metric: "visits" }).tier).toBeNull();
  });

  it("stores the join result per restaurant and rejects junk", () => {
    expect(readClub("a")).toBeNull();
    saveClub("a", 42.7, "2026-12-01T00:00:00Z");
    expect(readClub("a")).toEqual({ points: 42, at: "2026-12-01T00:00:00Z" });
    expect(readClub("b")).toBeNull();
    localStorage.setItem(clubKey("c"), "{\"points\":\"x\"}");
    expect(readClub("c")).toBeNull();
  });
});

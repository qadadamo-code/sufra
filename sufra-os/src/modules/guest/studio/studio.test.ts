import { describe, expect, it } from "vitest";
import { DEFAULT_GUEST_SETTINGS, guestSettingsOf, menuDesignOf, safeImage } from "@/data/guestTypes";
import { contrast, designVars, inkOn, MENU_THEMES, socialHref, waNumber, waOrderText } from "./themes";
import { summarize, type MenuStatRow } from "./stats";

describe("menu design (settings.guest.menu)", () => {
  it("empty → defaults; guest settings keep the menu section", () => {
    expect(menuDesignOf(null)).toEqual(DEFAULT_GUEST_SETTINGS.menu);
    const g = guestSettingsOf({ menu: { theme: "midnight", layout: "grid" } });
    expect(g.menu.theme).toBe("midnight");
    expect(g.menu.layout).toBe("grid");
    // saving another section keeps the design
    expect(guestSettingsOf({ ...g, qr: { ...g.qr, groupOrdering: false } }).menu.theme).toBe("midnight");
  });
  it("rejects unsafe or invalid values", () => {
    const d = menuDesignOf({
      theme: "neon",
      primary: "red",
      accent: "#ABCDEF",
      logo: "javascript:alert(1)",
      covers: ["data:image/svg+xml;base64,PHN2Zz4=", "http://x.com/a.jpg", "https://cdn.example.com/a.jpg", "data:image/jpeg;base64,AAAA"],
      whatsapp: "+20 100 123 4567",
      langs: ["fr"],
      socials: { instagram: "@sufra.eg", website: "javascript:x", maps: "https://maps.app.goo.gl/abc", x: "bad handle!" },
      ordering: "sms",
    });
    expect(d.theme).toBe("sufra");
    expect(d.primary).toBe("");
    expect(d.accent).toBe("#abcdef");
    expect(d.logo).toBeNull();
    expect(d.covers).toEqual(["https://cdn.example.com/a.jpg", "data:image/jpeg;base64,AAAA"]);
    expect(d.whatsapp).toBe("01001234567");
    expect(d.langs).toEqual(["ar", "en"]);
    expect(d.socials).toMatchObject({ instagram: "sufra.eg", website: "", maps: "https://maps.app.goo.gl/abc", x: "" });
    expect(d.ordering).toBe("full");
  });
  it("caps covers at 4 and oversized uploads", () => {
    const img = "https://cdn.example.com/a.jpg";
    expect(menuDesignOf({ covers: [img, img, img, img, img, img] }).covers).toHaveLength(4);
    expect(safeImage(`data:image/png;base64,${"A".repeat(800_000)}`)).toBeNull();
  });
});

describe("themes", () => {
  it("every theme gives readable button text in light and dark", () => {
    for (const k of Object.keys(MENU_THEMES) as (keyof typeof MENU_THEMES)[]) {
      for (const dark of [false, true]) {
        const v = designVars({ theme: k, primary: "", accent: "" }, dark);
        expect(contrast(v["--sf-primary"], v["--sf-primary-ink"])).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v["--sf-bg"], v["--sf-ink"])).toBeGreaterThanOrEqual(7);
      }
    }
  });
  it("owner colours win and keep a readable ink", () => {
    const v = designVars({ theme: "sufra", primary: "#ffd400", accent: "" }, false);
    expect(v["--sf-primary"]).toBe("#ffd400");
    expect(v["--sf-primary-ink"]).toBe("#111111");
    expect(inkOn("#0d5a53")).toBe("#ffffff");
  });
});

describe("whatsapp + socials", () => {
  it("normalizes Egyptian mobiles", () => {
    expect(waNumber("01001234567")).toBe("201001234567");
    expect(waNumber("+20 100 123 4567")).toBe("201001234567");
    expect(waNumber("0223456789")).toBeNull();
  });
  it("builds a one-message order", () => {
    const t = waOrderText({ restaurant: "سفرة", lang: "ar", link: "https://x/r/s/m", total: "250 ج.م", lines: [{ qty: 2, name: "كشري", options: ["كبير"], notes: "من غير بصل", total: "200 ج.م" }] });
    expect(t).toContain("• 2 × كشري (كبير · من غير بصل) — 200 ج.م");
    expect(t).toContain("الإجمالي: 250 ج.م");
    expect(t.endsWith("https://x/r/s/m")).toBe(true);
  });
  it("social handles → links", () => {
    expect(socialHref("instagram", "sufra.eg")).toBe("https://instagram.com/sufra.eg");
    expect(socialHref("tiktok", "sufra")).toBe("https://tiktok.com/@sufra");
    expect(socialHref("maps", "https://maps.app.goo.gl/a")).toBe("https://maps.app.goo.gl/a");
    expect(socialHref("maps", "street 9")).toBeNull();
  });
});

describe("stats summary", () => {
  it("totals, daily series and top lists", () => {
    const now = new Date("2026-12-23T10:00:00Z");
    const rows: MenuStatRow[] = [
      { day: "2026-12-23", kind: "visit", ref: "", hits: 5 },
      { day: "2026-12-22", kind: "visit", ref: "", hits: 3 },
      { day: "2026-12-23", kind: "item", ref: "i1", hits: 4 },
      { day: "2026-12-22", kind: "item", ref: "i2", hits: 6 },
      { day: "2026-12-23", kind: "item", ref: "i1", hits: 4 },
      { day: "2026-12-23", kind: "whatsapp", ref: "", hits: 2 },
    ];
    const s = summarize(rows, 7, now);
    expect(s.visits).toBe(8);
    expect(s.whatsapp).toBe(2);
    expect(s.daily).toHaveLength(7);
    expect(s.daily.at(-1)).toEqual({ day: "2026-12-23", visits: 5 });
    expect(s.topItems[0]).toEqual({ id: "i1", hits: 8 });
  });
});

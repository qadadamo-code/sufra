import { describe, expect, it } from "vitest";
import { homeFor, modules, visibleModules } from "./registry";

describe("module registry", () => {
  it("ships the cc system plus the Sufra modules it does not replace, one module per job", () => {
    const ids = modules.map((m) => m.id).sort();
    for (const id of ["cc-pos", "cc-menu", "cc-orders", "cc-kitchen", "cc-waiter", "cc-finance", "cc-summary", "cc-stores", "cc-users", "cc-hr", "cc-me", "cc-recipes", "cc-opsset", "cc-constants", "cc-dispatch", "cc-driver", "cc-talk", "cc-radio", "cc-station", "cc-hall", "cc-kiosk", "cc-host", "cc-services", "cc-callcenter", "cc-approvals"]) expect(ids).toContain(id);
    for (const id of ["floor", "reservations", "customers", "delivery", "reports", "settings", "guest", "marketing", "messaging", "payments", "platform", "checklists", "cameras", "support", "alerts", "help"]) expect(ids).toContain(id);
    // replaced by their cc versions, and no manufacturing screens
    for (const id of ["pos", "menu", "orders", "kitchen", "waiter", "accounting", "overview", "inventory", "staff", "me", "radio", "showcase", "production", "cc-mfg", "cc-floor"]) expect(ids).not.toContain(id);
    // one route per path
    const paths = modules.flatMap((m) => m.routes.map((r) => r.path));
    expect(paths.filter((p, i) => paths.indexOf(p) !== i)).toEqual([]);
  });
  it("lands each role on its own home", () => {
    expect(homeFor("owner")).toBe("/summary");
    expect(homeFor("admin")).toBe("/summary");
    expect(homeFor("manager")).toBe("/floor");
    expect(homeFor("cashier")).toBe("/pos");
    expect(homeFor("waiter")).toBe("/waiter");
    expect(homeFor("chef")).toBe("/kitchen");
    expect(homeFor("kitchen")).toBe("/kitchen");
    expect(homeFor("delivery")).toBe("/driver");
    expect(homeFor("accountant")).toBe("/finance");
  });
  it("nav is filtered by permission", () => {
    const k = visibleModules("kitchen").map((m) => m.id);
    expect(k).toContain("cc-kitchen");
    expect(k).not.toContain("cc-pos");
    expect(k).not.toContain("settings");
  });
  it("guest routes are public (the staff QR page is not)", () => {
    const g = modules.find((m) => m.id === "guest")!;
    const pub = g.routes.filter((r) => r.path.startsWith("/r/"));
    expect(pub.every((r) => r.layout === "guest")).toBe(true);
    expect(pub.map((r) => r.path)).toEqual(expect.arrayContaining(["/r/:restaurantSlug/t/:tableCode", "/r/:restaurantSlug", "/r/:restaurantSlug/o/:orderId"]));
    const staff = g.routes.filter((r) => !r.path.startsWith("/r/"));
    expect(staff.every((r) => (r.layout ?? "shell") === "shell" && !!r.permission)).toBe(true);
  });
});

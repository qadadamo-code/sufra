/** every sensitive permission / approval action has a server-side enforcement point that still exists in the code */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ACTION_ENFORCEMENT, PERMISSION_ENFORCEMENT, PLATFORM_CONTROLS, SENSITIVE, type Marker } from "./enforcementMatrix";
import { MATRIX, OWNER_KEEPS, PERMISSIONS, applyOverrides, authorize, can, permissionsOf, setPermissionOverrides, type Action } from "./permissions";

const ROOT = resolve(__dirname, "../../..");
const cache = new Map<string, string>();
const read = (f: string) => {
  if (!cache.has(f)) cache.set(f, readFileSync(resolve(ROOT, f), "utf8"));
  return cache.get(f)!;
};
const found = (m: Marker) => (typeof m.marker === "string" ? read(m.file).includes(m.marker) : m.marker.test(read(m.file)));

describe("permission enforcement matrix", () => {
  it("lists every sensitive permission, and only real ones", () => {
    for (const p of SENSITIVE) expect(PERMISSIONS as readonly string[]).toContain(p);
    expect(Object.keys(PERMISSION_ENFORCEMENT).sort()).toEqual([...SENSITIVE].sort());
  });

  it("every row has a server check or an explicit residual with a detective control", () => {
    for (const [k, e] of [...Object.entries(PERMISSION_ENFORCEMENT), ...Object.entries(ACTION_ENFORCEMENT)]) {
      expect(e.server.length > 0 || !!e.residual, k).toBe(true);
      if (!e.server.length) expect(e.residual!.length, k).toBeGreaterThan(20);
    }
  });

  it.each([...Object.entries(PERMISSION_ENFORCEMENT).flatMap(([k, e]) => e.server.map((m) => [k, m] as const)), ...PLATFORM_CONTROLS.map((m) => ["platform", m] as const)])("%s: marker still in %s", (_k, m) => {
    expect(found(m), `${m.file}: ${String(m.marker)} (${m.what})`).toBe(true);
  });

  it("covers every approval action kind (src/auth/permissions.ts Action)", () => {
    const kinds: Action["kind"][] = ["discount", "void", "refund", "comp", "drawer.open", "check.reopen", "price.override", "shift.other", "safe.move", "safe.receive", "customer.credit"];
    expect(Object.keys(ACTION_ENFORCEMENT).sort()).toEqual([...kinds].sort());
    for (const k of kinds) for (const m of ACTION_ENFORCEMENT[k].server) expect(found(m), `${k}: ${m.file} ${String(m.marker)}`).toBe(true);
  });

  it("no restaurant role holds platform.admin; only owner holds billing", () => {
    for (const [role, set] of Object.entries(MATRIX)) {
      if (role !== "platform_admin") expect(set.has("platform.admin"), role).toBe(false);
      if (role !== "owner") expect(set.has("restaurant.billing"), role).toBe(false);
    }
  });

  it("front-line roles can't refund, void after send, or hand out big discounts without approval", () => {
    for (const r of ["cashier", "waiter"] as const) {
      expect(authorize(r, { kind: "refund" }).ok, r).toBe(false);
      expect(authorize(r, { kind: "void", afterSend: true }).ok, r).toBe(false);
      expect(authorize(r, { kind: "discount", pct: 50 }).ok, r).toBe(false);
      expect(authorize(r, { kind: "drawer.open", noSale: true }).ok, r).toBe(false);
    }
  });
});

describe("stored permission matrix (bo_docs 'matrix'/'roles') applied over the built-in one", () => {
  afterEach(() => setPermissionOverrides(null));

  it("no record → built-in matrix", () => {
    expect(applyOverrides(null)).toBe(MATRIX);
    expect(applyOverrides(undefined)).toBe(MATRIX);
    setPermissionOverrides(null);
    expect(can("cashier", "orders.void")).toBe(MATRIX.cashier.has("orders.void"));
  });

  it("a saved role gets exactly its saved known keys; unsaved roles keep the built-in set", () => {
    setPermissionOverrides({ cashier: ["orders.void", "pos.use", "not.a.key", 42] });
    expect(can("cashier", "orders.void")).toBe(true);
    expect(can("cashier", "pos.use")).toBe(true);
    expect(can("cashier", "payments.take")).toBe(false); // replaced, not merged
    expect(permissionsOf("cashier").sort()).toEqual(["orders.void", "pos.use"]);
    expect(permissionsOf("waiter").sort()).toEqual([...MATRIX.waiter].sort());
  });

  it("the owner always keeps settings / security / permissions, whatever was saved", () => {
    setPermissionOverrides({ owner: [] });
    for (const k of OWNER_KEEPS) expect(can("owner", k), k).toBe(true);
    expect(OWNER_KEEPS).toEqual(expect.arrayContaining(["settings.edit", "staff.manage", "audit.view"]));
  });

  it("platform-only keys are never granted to restaurant roles; platform roles are not editable", () => {
    setPermissionOverrides({ owner: ["platform.admin"], manager: ["platform.admin", "orders.void"], platform_admin: [], carrier: ["orders.void"] });
    for (const r of ["owner", "manager"] as const) expect(can(r, "platform.admin"), r).toBe(false);
    expect(can("manager", "orders.void")).toBe(true);
    expect(can("platform_admin", "platform.admin")).toBe(MATRIX.platform_admin.has("platform.admin"));
    expect(can("carrier", "orders.void")).toBe(MATRIX.carrier.has("orders.void"));
  });

  it("garbage records fall back safely", () => {
    for (const bad of [{}, { cashier: "orders.void" }, { cashier: null }] as never[]) {
      setPermissionOverrides(bad);
      expect(can("cashier", "payments.take"), JSON.stringify(bad)).toBe(MATRIX.cashier.has("payments.take"));
    }
  });

  it("the server's built-in copy (0170 builtin_perms) matches MATRIX for every key the database enforces", () => {
    const sql = read("sufra-os/supabase/migrations/0170_security_sessions.sql");
    const json = JSON.parse(sql.split("$builtin$")[1]) as Record<string, string[]>;
    const keys = new Set(Object.values(json).flat());
    expect(keys.size).toBe(9);
    for (const [role, list] of Object.entries(json)) {
      const want = [...MATRIX[role as keyof typeof MATRIX]].filter((p) => keys.has(p)).sort();
      expect([...list].sort(), role).toEqual(want);
    }
    expect(sql).toContain("sufra_security.role_perms"); // server applies the same overrides (owner keeps all, platform roles none)
  });
});

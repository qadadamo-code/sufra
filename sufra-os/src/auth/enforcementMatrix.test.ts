/** every sensitive permission / approval action has a server-side enforcement point that still exists in the code */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ACTION_ENFORCEMENT, PERMISSION_ENFORCEMENT, PLATFORM_CONTROLS, SENSITIVE, type Marker } from "./enforcementMatrix";
import { MATRIX, PERMISSIONS, authorize, type Action } from "./permissions";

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

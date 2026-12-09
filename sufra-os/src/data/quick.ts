/**
 * Reads of rows that rarely change (settings, the VAT-exempt menu items, operations settings) kept for a short while,
 * so a cashier tap doesn't wait for the same answer again on every line (Saqr 2026-12-07: faster cashier).
 */
import type { Db } from "./hooks";
import type { Query } from "./repo";
import type { CollectionName, RowOf } from "./types";

const memo = new WeakMap<object, Map<string, { at: number; p: Promise<unknown> }>>();

export function listSoon<C extends CollectionName>(db: Db, c: C, q?: Query<RowOf<C>>, ttlMs = 60_000): Promise<RowOf<C>[]> {
  let m = memo.get(db.repo);
  if (!m) memo.set(db.repo, (m = new Map()));
  const key = JSON.stringify([db.restaurantId, c, q ?? null]);
  const hit = m.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.p as Promise<RowOf<C>[]>;
  const p = db.list(c, q);
  const store = m;
  store.set(key, { at: Date.now(), p });
  p.catch(() => store.delete(key));
  return p;
}

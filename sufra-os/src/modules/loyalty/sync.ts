/**
 * Binds the Loyalty & Growth store to the shared data layer for the restaurant in scope:
 *   - reads `lgDocs` live (LocalAdapter IndexedDB + other tabs, or Supabase lg_docs + Realtime),
 *   - seeds the generic Egyptian demo on first open when the restaurant has no rows yet (managers only),
 *   - writes every store change as inserts / updates / removes of lg_docs rows.
 * Mount `useGrowthSync()` on any screen that reads or writes loyalty (the /growth shell, the POS loyalty panel).
 */
import { useEffect, useRef } from "react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { Repo } from "@/data/repo";
import type { LgDoc } from "@/data/loyaltyTypes";
import type { Insertable } from "@/data/repo";
import { docKey, fromDocs, rehome, toDocs, type DocDiff, type DocIn } from "./docs";
import { buildSeed, DEMO_RESTAURANT } from "./seed";
import { growthStore, type GrowthWriter } from "./store";

const uuid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `lg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

const asRow = (restaurantId: string, d: DocIn, id: string): Insertable<LgDoc> => ({ id, restaurantId, kind: d.kind, key: d.key, status: d.status, customerId: d.customerId, data: d.data });

/** Writer over a Repo; `ids` maps doc key → row id and is kept up to date. */
export function makeWriter(repo: Pick<Repo, "insertMany" | "update" | "remove">, restaurantId: string, ids: Map<string, string>): GrowthWriter {
  return {
    async apply(diff: DocDiff) {
      if (diff.inserts.length) {
        const rows = diff.inserts.map((d) => {
          const id = uuid();
          ids.set(docKey(d), id);
          return asRow(restaurantId, d, id);
        });
        for (let i = 0; i < rows.length; i += 500) await repo.insertMany("lgDocs", rows.slice(i, i + 500));
      }
      for (const u of diff.updates) {
        const id = ids.get(u.key);
        if (id) await repo.update("lgDocs", id, { status: u.doc.status, customerId: u.doc.customerId, data: u.doc.data });
        else {
          const nid = uuid();
          ids.set(u.key, nid);
          await repo.insertMany("lgDocs", [asRow(restaurantId, u.doc, nid)]);
        }
      }
      for (const k of diff.removes) {
        const id = ids.get(k);
        if (id) {
          await repo.remove("lgDocs", id);
          ids.delete(k);
        }
      }
    },
  };
}

/** The demo seed as rows for one restaurant. */
export function seedRows(restaurantId: string, nowIso = new Date().toISOString(), o: { cloud?: boolean } = {}) {
  let state = rehome(buildSeed(nowIso), DEMO_RESTAURANT, restaurantId);
  // cloud: only Sufra approves ads, so a real restaurant starts with its demo ads as drafts and none of the others'
  if (o.cloud) state = { ...state, ads: state.ads.filter((a) => a.restaurantId === restaurantId).map((a) => ({ ...a, status: "draft" as const, stats: { impressions: 0, clicks: 0, bookings: 0, spend: 0, spentToday: 0 }, daily: [] })) };
  const docs = toDocs(state);
  return { state: { ...state, restaurantId }, docs };
}

const seeding = new Set<string>();

export function useGrowthSync(): { ready: boolean; error: Error | null } {
  const db = useDb();
  const { can } = useSession();
  const live = useLive("lgDocs");
  const ids = useRef(new Map<string, string>());
  const rowsRef = useRef<LgDoc[]>([]);
  const rid = db.restaurantId;

  // writer for this restaurant
  useEffect(() => {
    const hydrateLatest = () => growthStore.hydrate(fromDocs(rowsRef.current, rid));
    growthStore.attach(makeWriter(db.repo, rid, ids.current), () => {
      if (rowsRef.current.length) hydrateLatest();
    });
    return () => growthStore.attach(null);
  }, [db.repo, rid]);

  // read (and first-run seed)
  useEffect(() => {
    if (live.loading) return;
    rowsRef.current = live.data;
    if (live.data.length === 0) {
      if (!can("marketing.manage")) {
        growthStore.hydrate(fromDocs([], rid));
        return;
      }
      if (seeding.has(rid)) return;
      seeding.add(rid);
      const { state, docs } = seedRows(rid, undefined, { cloud: db.repo.kind === "supabase" });
      const rows = docs.map((d) => {
        const id = uuid();
        ids.current.set(docKey(d), id);
        return asRow(rid, d, id);
      });
      growthStore.hydrate(state);
      growthStore.track((async () => {
        try {
          for (let i = 0; i < rows.length; i += 500) await db.repo.insertMany("lgDocs", rows.slice(i, i + 500));
        } catch (e) {
          console.warn("[loyalty] seed failed", e);
          seeding.delete(rid);
        }
      })());
      return;
    }
    ids.current.clear();
    for (const r of live.data) ids.current.set(docKey(r), r.id);
    growthStore.hydrate(fromDocs(live.data, rid));
  }, [live.data, live.loading, rid]); // eslint-disable-line react-hooks/exhaustive-deps

  return { ready: growthStore.isHydrated(), error: live.error };
}

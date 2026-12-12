/**
 * Binds the Partners & Trust store (./store.ts) to the shared data layer, collection `partnerDocs`:
 *   - LocalAdapter (demo): IndexedDB + other tabs; the generic Egyptian demo is written on first open.
 *   - SupabaseAdapter (cloud): partner_docs with RLS + the definer functions in 0161_partners.sql.
 *       platform admin  → reads every row, writes rows directly (RLS: is_platform_admin)
 *       a partner / a restaurant member → reads only its own rows and the shared rows it is a party to (RLS), and
 *                         writes through `partner_portal_commit`, which re-checks every field server-side
 *     First cloud open by a platform admin with no rows writes the default policy only (no demo partners).
 * Screens call `usePartnersSync()` (./sync.ts); other modules (Market, Logistics) call `connectPartners(repo)` (re-exported
 * by ./api.ts) once. No React here, so api.ts stays importable anywhere.
 */
import type { Repo } from "@/data/repo";
import type { PartnerDocRow } from "@/data/partnerTypes";
import { attachWriter, getState, hydrate, now, track, type PartnersWriter } from "./store";
import { fromRows, NIL_ORG, partyDiff, POLICY_ROW_ID, toRows, type RowDiff, type RowIn } from "./rows";
import { seedPartners } from "./seed";

export type SyncRole = "admin" | "party";

type Rpc = { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> };
const clientOf = (repo: Repo): Rpc | null => ((repo as unknown as { client?: Rpc }).client ?? null);

const CHUNK = 400;

/** writes rows straight to the collection (local demo, platform admin in the cloud) */
export function repoWriter(repo: Pick<Repo, "insertMany" | "update" | "remove">): PartnersWriter {
  return {
    async apply(d: RowDiff) {
      for (let i = 0; i < d.inserts.length; i += CHUNK) await repo.insertMany("partnerDocs", d.inserts.slice(i, i + CHUNK));
      for (const u of d.updates) {
        try {
          await repo.update("partnerDocs", u.id, { orgId: u.orgId, kind: u.kind, partnerKind: u.partnerKind, code: u.code, name: u.name, status: u.status, data: u.data });
        } catch (e) {
          // the row is not there yet (an older client, a seed that never landed): create it
          if (/not found|no rows|0 rows/i.test(String((e as Error)?.message ?? e))) await repo.insertMany("partnerDocs", [u]);
          else throw e;
        }
      }
      for (const r of d.removes) await repo.remove("partnerDocs", r.id);
    },
  };
}

const snake = (r: RowIn, op: "insert" | "update") => ({ op, id: r.id, kind: r.kind, org_id: r.orgId, partner_kind: r.partnerKind, code: r.code, name: r.name, status: r.status, data: r.data });

/** a partner / restaurant writes through the definer function; only the kinds it may touch are sent */
export function rpcWriter(rpc: Rpc): PartnersWriter {
  return {
    async apply(d0: RowDiff) {
      const d = partyDiff(d0);
      const rows = [...d.inserts.map((r) => snake(r, "insert")), ...d.updates.map((r) => snake(r, "update"))];
      if (!rows.length) return;
      const { error } = await rpc.rpc("partner_portal_commit", { p_rows: rows });
      if (error) throw new Error(error.message);
    },
  };
}

let bound: { repo: Repo; role: SyncRole; off: () => void; ready: Promise<void> } | null = null;

async function load(repo: Repo, role: SyncRole = "admin"): Promise<PartnerDocRow[]> {
  const rows = (await repo.list("partnerDocs")) as PartnerDocRow[];
  // a partner cannot read the policy row (it holds the fraud thresholds): it gets the public part from partner_policy()
  const rpc = clientOf(repo);
  if (role === "party" && rpc && !rows.some((r) => r.kind === "policy")) {
    const { data, error } = await rpc.rpc("partner_policy", {});
    if (!error && data && typeof data === "object" && Object.keys(data).length) rows.push({ id: POLICY_ROW_ID, createdAt: "", updatedAt: "", orgId: NIL_ORG, branchId: null, kind: "policy", partnerKind: null, code: "", name: "", status: "active", data: data as Record<string, unknown> });
  }
  return rows;
}

/**
 * Connect the store to this repo (idempotent per repo + role). Resolves once the first read is in the store.
 * `canSeed`: may write first-run rows when the collection is empty (local demo: always; cloud: platform admin).
 */
export function connectPartners(repo: Repo, o: { role?: SyncRole; canSeed?: boolean } = {}): Promise<void> {
  const cloud = repo.kind === "supabase";
  const role: SyncRole = cloud ? (o.role ?? "party") : "admin";
  if (bound && bound.repo === repo && bound.role === role) return bound.ready;
  bound?.off();

  let timer: ReturnType<typeof setTimeout> | null = null;
  let alive = true;
  const reread = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!alive) return;
      load(repo, role).then((rows) => alive && rows.length && hydrate(fromRows(rows)), (e: unknown) => console.warn("[partners] read failed", e));
    }, 250);
  };
  const rpc = clientOf(repo);
  attachWriter(role === "party" && rpc ? rpcWriter(rpc) : repoWriter(repo), reread);
  const offFeed = repo.subscribe(["partnerDocs"], null, (e) => {
    if (e.origin !== "local") reread();
  });

  const ready = (async () => {
    const rows = await load(repo, role);
    if (rows.some((r) => r.kind !== "policy")) {
      hydrate(fromRows(rows));
      return;
    }
    const seedAllowed = !cloud || (o.canSeed ?? false);
    if (!seedAllowed || rows.length) {
      hydrate(fromRows(rows));
      return;
    }
    // first run: the demo (local) or the default policy only (cloud)
    const seed = cloud ? { ...fromRows([]), seq: 0 } : seedPartners(now());
    const out = cloud ? toRows(seed).filter((r) => r.kind === "policy" || r.kind === "meta") : toRows(seed);
    hydrate(seed);
    const w = repoWriter(repo);
    const p = w.apply({ inserts: out, updates: [], removes: [] });
    track(p);
    await p;
  })();
  bound = {
    repo,
    role,
    ready,
    off: () => {
      alive = false;
      if (timer) clearTimeout(timer);
      offFeed();
      attachWriter(null);
      bound = null;
    },
  };
  return ready;
}

/** disconnect (tests, sign-out of the partner portal) */
export function disconnectPartners() {
  bound?.off();
}

/** for tests: the rows the store would hold right now */
export const currentRows = () => toRows(getState());
export const isBoundTo = (repo: Repo) => bound?.repo === repo;

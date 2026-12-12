/**
 * GrowthState ⇄ lg_docs rows (collection `lgDocs`, supabase/migrations/0150_loyalty_growth.sql). Pure and tested both ways.
 * One row per domain record: kind + key (the record's own id) + typed `data`. Ledgers (points txns, gift ledger,
 * campaign sends, audit) are append-only: the diff never updates or removes them.
 */
import type { GrowthSettings, GrowthState, LgDoc, LgDocKind } from "@/data/loyaltyTypes";
import { DEFAULT_SETTINGS } from "./settings";

export interface DocIn {
  kind: LgDocKind;
  key: string;
  status: string;
  customerId: string | null;
  data: Record<string, unknown>;
}

export const APPEND_ONLY: ReadonlySet<LgDocKind> = new Set(["txn", "gift_ledger", "send", "audit"]);
export const AUDIT_KEEP = 500;

type Rec = Record<string, unknown>;
const rec = (x: unknown) => x as unknown as Rec;
const str = (x: unknown) => (typeof x === "string" ? x : "");

/** Every record of the state as a doc. */
export function toDocs(s: GrowthState): DocIn[] {
  const out: DocIn[] = [];
  const add = (kind: LgDocKind, key: string, data: unknown, customerId: string | null = null) => out.push({ kind, key, status: str(rec(data).status), customerId, data: rec(data) });
  add("settings", "settings", { ...s.settings, restaurantId: s.restaurantId });
  for (const x of s.members) add("member", x.id, x, x.id);
  for (const x of s.txns) add("txn", x.id, x, x.customerId);
  for (const x of s.tiers) add("tier", x.customerId, x, x.customerId);
  for (const x of s.cards) add("card", x.id, x, x.customerId);
  for (const x of s.rewards) add("reward", x.id, x);
  for (const x of s.networkMembers) add("network_member", x.restaurantId, x);
  for (const x of s.giftCards) add("gift_card", x.code, x);
  for (const x of s.giftLedger) add("gift_ledger", x.id, x);
  for (const x of s.eGifts) add("egift", x.id, x);
  for (const x of s.corporate) add("corporate", x.id, x);
  for (const x of s.campaigns) add("campaign", x.id, x);
  for (const x of s.sends) add("send", `${x.campaignId}:${x.customerId}:${x.at}`, x, x.customerId);
  for (const x of s.journeys) add("journey", x.id, x);
  for (const x of s.ads) add("ad", x.id, x);
  for (const x of s.audit) add("audit", `${x.at}:${x.action}:${x.detail}`.slice(0, 200), x);
  return out;
}

/** Settings saved by an older build get any new keys from the defaults. */
export function withDefaults(s: Partial<GrowthSettings> | undefined): GrowthSettings {
  const out = { ...DEFAULT_SETTINGS } as GrowthSettings;
  if (!s) return out;
  for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof GrowthSettings)[]) (out as unknown as Rec)[k] = { ...DEFAULT_SETTINGS[k], ...((s[k] as object) ?? {}) };
  return out;
}

/** Rows back to the state the screens read. */
export function fromDocs(rows: Pick<LgDoc, "kind" | "key" | "data">[], restaurantId: string): GrowthState {
  const of = <T,>(k: LgDocKind) => rows.filter((r) => r.kind === k).map((r) => r.data as unknown as T);
  const byAt = <T extends { at: string }>(xs: T[]) => xs.sort((a, b) => a.at.localeCompare(b.at));
  const settings = of<GrowthSettings & { restaurantId?: string }>("settings")[0];
  if (settings) delete (settings as { restaurantId?: string }).restaurantId;
  return {
    restaurantId,
    settings: withDefaults(settings),
    members: of<GrowthState["members"][number]>("member").sort((a, b) => a.id.localeCompare(b.id)),
    txns: byAt(of<GrowthState["txns"][number]>("txn")),
    tiers: of<GrowthState["tiers"][number]>("tier").sort((a, b) => a.customerId.localeCompare(b.customerId)),
    cards: of<GrowthState["cards"][number]>("card"),
    rewards: of<GrowthState["rewards"][number]>("reward"),
    networkMembers: of<GrowthState["networkMembers"][number]>("network_member"),
    giftCards: of<GrowthState["giftCards"][number]>("gift_card"),
    giftLedger: byAt(of<GrowthState["giftLedger"][number]>("gift_ledger")),
    eGifts: of<GrowthState["eGifts"][number]>("egift"),
    corporate: of<GrowthState["corporate"][number]>("corporate"),
    campaigns: of<GrowthState["campaigns"][number]>("campaign").sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    sends: byAt(of<GrowthState["sends"][number]>("send")),
    journeys: of<GrowthState["journeys"][number]>("journey"),
    ads: of<GrowthState["ads"][number]>("ad"),
    audit: byAt(of<GrowthState["audit"][number]>("audit")).slice(-AUDIT_KEEP),
  };
}

export const docKey = (d: Pick<DocIn, "kind" | "key">) => `${d.kind}|${d.key}`;

export interface DocDiff {
  inserts: DocIn[];
  updates: { key: string; doc: DocIn }[];
  removes: string[];
}

/** What changed between two states, by doc key. Append-only kinds only ever insert. */
export function diffDocs(prev: DocIn[], next: DocIn[]): DocDiff {
  const before = new Map(prev.map((d) => [docKey(d), d]));
  const after = new Map(next.map((d) => [docKey(d), d]));
  const out: DocDiff = { inserts: [], updates: [], removes: [] };
  for (const [k, d] of after) {
    const p = before.get(k);
    if (!p) out.inserts.push(d);
    else if (!APPEND_ONLY.has(d.kind) && JSON.stringify(p.data) !== JSON.stringify(d.data)) out.updates.push({ key: k, doc: d });
  }
  for (const [k, d] of before) if (!after.has(k) && !APPEND_ONLY.has(d.kind)) out.removes.push(k);
  return out;
}

/** The demo seed for a real restaurant: the demo's own id becomes the restaurant's id everywhere. */
export function rehome(s: GrowthState, demoId: string, restaurantId: string): GrowthState {
  if (demoId === restaurantId) return s;
  return JSON.parse(JSON.stringify(s).split(JSON.stringify(demoId)).join(JSON.stringify(restaurantId))) as GrowthState;
}

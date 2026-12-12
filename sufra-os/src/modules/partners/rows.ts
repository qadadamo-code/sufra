/**
 * PartnersState ⇄ partner_docs rows (collection `partnerDocs`, 0161_partners.sql). One row per entity; `data` is the
 * entity as the app writes it, plus `parties` (the org ids of every side) on shared rows so RLS can show a dispute,
 * escrow, transaction or rating to both sides. Pure: no store, no repo — the sync (./sync.ts) and tests use it.
 *
 *   org_id  partner → its id (a restaurant partner → the restaurant id, so the restaurant's members see it)
 *           application → its id · txn → buyer · escrow → payer · dispute → claimant · ledger → the party
 *           rating → the rater · flag / audit / policy / meta → the platform (nil uuid; platform-only kinds)
 * Audit and ledger rows are append-only: the diff never removes them (the database refuses it anyway).
 */
import type { AuditEntry, Escrow, LedgerEntry, Partner, PartnerApplication, PartnerDocKind, PartnerDocRow, PartnerRef, PartnersState, RiskFlag, TrustDispute, TrustRating, TrustTxn } from "@/data/partnerTypes";
import { seedId } from "@/lib/id";
import { withDefaults, defaultPolicy } from "./policy";

export const NIL_ORG = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s);
export const POLICY_ROW_ID = seedId("partners:row:policy");
export const META_ROW_ID = seedId("partners:row:meta");
const rowId = (kind: PartnerDocKind, key: string) => (isUuid(key) ? key : seedId(`partners:row:${kind}:${key}`));

/** what the sync writes (the adapter fills timestamps) */
export type RowIn = Omit<PartnerDocRow, "createdAt" | "updatedAt">;
export interface RowDiff {
  inserts: RowIn[];
  updates: RowIn[];
  removes: { id: string; kind: PartnerDocKind }[];
}
export const APPEND_ONLY: ReadonlySet<PartnerDocKind> = new Set(["audit", "ledger"]);

export const orgOfPartner = (p: Pick<Partner, "id" | "kind" | "ref">) => (p.kind === "restaurant" && isUuid(p.ref.refId) ? p.ref.refId : p.id);

function orgResolver(s: PartnersState) {
  const byRef = new Map<string, string>();
  for (const p of s.partners) byRef.set(`${p.kind}:${p.ref.refId}`, orgOfPartner(p));
  return (r: PartnerRef | null | undefined): string | null => {
    if (!r) return null;
    return byRef.get(`${r.kind}:${r.refId}`) ?? (r.kind === "restaurant" && isUuid(r.refId) ? r.refId : null);
  };
}

const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];
const row = (kind: PartnerDocKind, key: string, orgId: string | null, o: Omit<Partial<RowIn>, "data"> & { data: object }): RowIn => ({
  id: rowId(kind, key),
  orgId: orgId ?? NIL_ORG,
  branchId: null,
  kind,
  partnerKind: null,
  code: "",
  name: "",
  status: "posted",
  ...o,
  data: o.data as Record<string, unknown>,
});

type Entity = { id: string };
interface Spec<T extends Entity> {
  kind: PartnerDocKind;
  list: (s: PartnersState) => T[];
  toRow: (e: T, org: ReturnType<typeof orgResolver>) => RowIn;
}

const SPECS: Spec<Entity>[] = [
  { kind: "application", list: (s) => s.applications, toRow: (e) => { const a = e as PartnerApplication; return row("application", a.id, a.id, { partnerKind: a.kind, code: a.code, name: (a.profile?.name ?? "").slice(0, 160), status: a.status, data: a }); } },
  { kind: "partner", list: (s) => s.partners, toRow: (e) => { const p = e as Partner; return row("partner", p.id, orgOfPartner(p), { partnerKind: p.kind, code: p.code, name: p.name.slice(0, 160), status: p.status, data: p }); } },
  { kind: "txn", list: (s) => s.txns, toRow: (e, org) => { const t = e as TrustTxn; return row("txn", t.id, org(t.buyer), { partnerKind: t.seller.kind, code: t.code, status: t.status, data: { ...t, parties: uniq([org(t.buyer), org(t.seller), org(t.carrier)]) } }); } },
  { kind: "escrow", list: (s) => s.escrows, toRow: (e, org) => { const x = e as Escrow; return row("escrow", x.id, org(x.payer), { status: x.state, data: { ...x, parties: uniq([org(x.payer), org(x.payee)]) } }); } },
  { kind: "dispute", list: (s) => s.disputes, toRow: (e, org) => { const d = e as TrustDispute; return row("dispute", d.id, org(d.openedBy), { code: d.code, status: d.status, data: { ...d, parties: uniq([org(d.openedBy), org(d.against)]) } }); } },
  { kind: "ledger", list: (s) => s.ledger, toRow: (e, org) => { const l = e as LedgerEntry; return row("ledger", l.id, org(l.party), { partnerKind: l.party.kind, status: l.reversedBy ? "reversed" : "posted", data: l }); } },
  { kind: "rating", list: (s) => s.ratings, toRow: (e, org) => { const r = e as TrustRating; return row("rating", r.id, org(r.from), { status: r.revealedAt ? "revealed" : "posted", data: { ...r, parties: uniq([org(r.from), org(r.to)]) } }); } },
  { kind: "flag", list: (s) => s.flags, toRow: (e) => { const f = e as RiskFlag; return row("flag", f.id, NIL_ORG, { status: f.status, data: f }); } },
  { kind: "audit", list: (s) => s.audit, toRow: (e) => { const a = e as AuditEntry; return row("audit", a.id, NIL_ORG, { status: "posted", data: a }); } },
];

const policyRow = (s: PartnersState): RowIn => ({ ...row("policy", "policy", NIL_ORG, { status: "active", data: s.policy }), id: POLICY_ROW_ID });
const metaRow = (s: PartnersState): RowIn => ({ ...row("meta", "meta", NIL_ORG, { status: "active", data: { version: s.version, seq: s.seq } }), id: META_ROW_ID });

/** every row of a state (first-run seed, tests) */
export function toRows(s: PartnersState): RowIn[] {
  const org = orgResolver(s);
  return [policyRow(s), metaRow(s), ...SPECS.flatMap((sp) => sp.list(s).map((e) => sp.toRow(e, org)))];
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** what changed between two states, as row writes. Unchanged entities keep their identity, so this is cheap. */
export function diffRows(prev: PartnersState, next: PartnersState): RowDiff {
  const out: RowDiff = { inserts: [], updates: [], removes: [] };
  if (prev.policy !== next.policy && !same(prev.policy, next.policy)) out.updates.push(policyRow(next));
  if (prev.seq !== next.seq) out.updates.push(metaRow(next));
  const orgN = orgResolver(next);
  // a partner moving org (never in practice) or a new partner resolving a party changes shared rows: re-check all
  const partiesMoved = prev.partners !== next.partners && !same(prev.partners.map((p) => [p.kind, p.ref.refId, orgOfPartner(p)]), next.partners.map((p) => [p.kind, p.ref.refId, orgOfPartner(p)]));
  for (const sp of SPECS) {
    const a = sp.list(prev);
    const b = sp.list(next);
    if (a === b && !partiesMoved) continue;
    const before = new Map(a.map((e) => [e.id, e]));
    const orgP = orgResolver(prev);
    for (const e of b) {
      const old = before.get(e.id);
      before.delete(e.id);
      if (!old) out.inserts.push(sp.toRow(e, orgN));
      else if (old !== e || partiesMoved) {
        const nr = sp.toRow(e, orgN);
        if (!same(sp.toRow(old, orgP), nr)) out.updates.push(nr);
      }
    }
    if (!APPEND_ONLY.has(sp.kind)) for (const old of before.values()) out.removes.push({ id: rowId(sp.kind, old.id), kind: sp.kind });
  }
  return out;
}

const strip = <T>(d: Record<string, unknown>): T => {
  const { parties: _p, ...rest } = d;
  void _p;
  return rest as T;
};
const desc = <T>(xs: T[], at: (x: T) => string) => xs.sort((x, y) => (at(y) ?? "").localeCompare(at(x) ?? ""));

/** an audit row written by the server (/api/partners, definer functions) has a looser shape */
function auditOf(r: Pick<PartnerDocRow, "id" | "createdAt" | "orgId" | "data">): AuditEntry {
  const d = r.data as Partial<AuditEntry> & { by?: string; path?: string; via?: string };
  return {
    id: typeof d.id === "string" ? d.id : r.id,
    at: d.at ?? r.createdAt,
    actor: d.actor ?? d.by ?? "system",
    action: d.action ?? "unknown",
    entity: d.entity ?? "partner",
    entityId: d.entityId ?? r.orgId,
    before: d.before ?? null,
    after: d.after ?? (d.path ? { path: d.path } : null),
    device: d.device ?? d.via ?? "server",
  };
}

/** rows → state. Missing policy → defaults; rows of other kinds (appeal, review) are left to their own screens. */
export function fromRows(rows: Pick<PartnerDocRow, "id" | "kind" | "data" | "createdAt" | "orgId">[]): PartnersState {
  const of = <T>(k: PartnerDocKind) => rows.filter((r) => r.kind === k).map((r) => strip<T>(r.data ?? {}));
  const pol = rows.find((r) => r.kind === "policy");
  const meta = rows.find((r) => r.kind === "meta")?.data as { seq?: number } | undefined;
  const audit = desc(rows.filter((r) => r.kind === "audit").map(auditOf), (a) => a.at).slice(0, 5000);
  return {
    version: 1,
    policy: pol ? withDefaults(pol.data as never) : defaultPolicy(),
    applications: desc(of<PartnerApplication>("application"), (a) => a.createdAt),
    partners: desc(of<Partner>("partner"), (p) => p.createdAt),
    txns: desc(of<TrustTxn>("txn"), (t) => t.placedAt),
    escrows: of<Escrow>("escrow"),
    disputes: desc(of<TrustDispute>("dispute"), (d) => d.openedAt),
    ledger: desc(of<LedgerEntry>("ledger"), (l) => l.at),
    ratings: desc(of<TrustRating>("rating"), (r) => r.at),
    flags: desc(of<RiskFlag>("flag"), (f) => f.at),
    audit,
    seq: typeof meta?.seq === "number" ? meta.seq : rows.length,
  };
}

/**
 * the kinds a partner (not the platform) may write through partner_portal_commit — the database checks each field.
 * Never escrow or ledger: money only moves by the platform (the daily run applies receipts, freezes and agreed
 * settlements that partners recorded on their txn / dispute rows).
 */
export const PARTY_WRITABLE: ReadonlySet<PartnerDocKind> = new Set(["partner", "txn", "dispute", "rating", "meta", "audit"]);
export const partyDiff = (d: RowDiff): RowDiff => ({ inserts: d.inserts.filter((r) => PARTY_WRITABLE.has(r.kind)), updates: d.updates.filter((r) => PARTY_WRITABLE.has(r.kind)), removes: [] });


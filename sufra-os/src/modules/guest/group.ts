/**
 * Group ordering — several phones at one table share one cart (pure logic, no I/O).
 *
 * Model: each member owns their own lines and publishes snapshots { member, rev, lines, ready }. Every phone keeps the
 * latest snapshot per member (higher rev wins; equal rev → newer `at`), so messages can arrive late, twice or out of
 * order and every phone still converges on the same merged cart. A "placed" event (with the group's round number)
 * clears everybody's lines for that round. Transport (BroadcastChannel locally, Supabase Realtime broadcast in the
 * cloud) lives in GroupCart.tsx.
 */
import { addLine, lineKey, type CartLine } from "./cart";

export interface GroupMember {
  id: string;
  name: string;
  /** emoji avatar so a table can tell phones apart without names */
  avatar: string;
}

export interface MemberSnapshot {
  member: GroupMember;
  rev: number;
  /** ms epoch when the snapshot was produced */
  at: number;
  /** order round this snapshot belongs to (bumps every time the group places an order) */
  round: number;
  lines: CartLine[];
  ready: boolean;
}

export type GroupEvent =
  | { t: "snap"; s: MemberSnapshot }
  | { t: "placed"; round: number; by: string; orderNo: number | null; at: number }
  | { t: "leave"; memberId: string; at: number }
  | { t: "hello"; memberId: string; at: number };

export interface GroupState {
  round: number;
  members: Record<string, MemberSnapshot>;
  lastPlaced: { by: string; orderNo: number | null; at: number } | null;
}

export const emptyGroup = (): GroupState => ({ round: 0, members: {}, lastPlaced: null });

export const AVATARS = ["🍋", "🫒", "🌶️", "🧆", "🥙", "🍅", "🥭", "🍇", "🥥", "🌽", "🍉", "🧀"];

/** 4-digit group code (no leading zero so it reads well aloud) */
export function groupCode(rand: () => number = Math.random): string {
  return String(1000 + Math.floor(rand() * 9000));
}
export const isGroupCode = (s: string) => /^[1-9]\d{3}$/.test(s);

/** realtime channel name for one table's group */
export const groupChannel = (slug: string, table: string, code: string) => `tablecart:${slug}:${table.toUpperCase()}:${code}`;

function newer(a: MemberSnapshot, b: MemberSnapshot): boolean {
  return a.rev !== b.rev ? a.rev > b.rev : a.at > b.at;
}

/** apply one event; returns the same object when nothing changed (cheap React bail-out) */
export function reduceGroup(state: GroupState, ev: GroupEvent, maxMembers = 8): GroupState {
  switch (ev.t) {
    case "snap": {
      const s = ev.s;
      if (s.round < state.round) return state; // stale: from before the last placed order
      const cur = state.members[s.member.id];
      if (cur && cur.round === s.round && !newer(s, cur)) return state;
      if (!cur && Object.keys(state.members).length >= maxMembers) return state;
      return { ...state, round: Math.max(state.round, s.round), members: { ...state.members, [s.member.id]: s } };
    }
    case "placed": {
      if (ev.round < state.round) return state;
      const members: Record<string, MemberSnapshot> = {};
      for (const [id, m] of Object.entries(state.members)) members[id] = { ...m, round: ev.round + 1, lines: [], ready: false, rev: m.rev + 1, at: ev.at };
      return { round: ev.round + 1, members, lastPlaced: { by: ev.by, orderNo: ev.orderNo, at: ev.at } };
    }
    case "leave": {
      if (!state.members[ev.memberId]) return state;
      const { [ev.memberId]: _gone, ...rest } = state.members;
      return { ...state, members: rest };
    }
    case "hello":
      return state;
  }
}

export interface MergedLine extends CartLine {
  /** who added how many */
  by: { memberId: string; qty: number }[];
}

/** everybody's lines merged: same item + options + notes collapse into one line (stable order: first seen) */
export function mergedCart(state: GroupState): MergedLine[] {
  let merged: CartLine[] = [];
  const by = new Map<string, { memberId: string; qty: number }[]>();
  const ids = Object.keys(state.members).sort();
  for (const id of ids) {
    const m = state.members[id]!;
    if (m.round !== state.round) continue;
    for (const l of m.lines) {
      merged = addLine(merged, { itemId: l.itemId, qty: l.qty, modifierIds: l.modifierIds, notes: l.notes });
      const key = lineKey(l.itemId, l.modifierIds, l.notes);
      const arr = by.get(key) ?? [];
      const mine = arr.find((x) => x.memberId === id);
      if (mine) mine.qty += l.qty;
      else arr.push({ memberId: id, qty: l.qty });
      by.set(key, arr);
    }
  }
  return merged.map((l) => ({ ...l, by: by.get(l.key) ?? [] }));
}

export interface GroupSummary {
  members: number;
  ready: number;
  allReady: boolean;
  items: number;
}

export function groupSummary(state: GroupState): GroupSummary {
  const live = Object.values(state.members).filter((m) => m.round === state.round);
  const withLines = live.filter((m) => m.lines.length);
  const ready = withLines.filter((m) => m.ready).length;
  return { members: live.length, ready, allReady: withLines.length > 0 && ready === withLines.length, items: mergedCart(state).reduce((a, l) => a + l.qty, 0) };
}

/** drop members that have been silent longer than idleMs (their phone left or slept) — keeps those with lines in the cart */
export function pruneIdle(state: GroupState, now: number, idleMs: number): GroupState {
  let changed = false;
  const members: Record<string, MemberSnapshot> = {};
  for (const [id, m] of Object.entries(state.members)) {
    if (now - m.at > idleMs && !m.lines.length) changed = true;
    else members[id] = m;
  }
  return changed ? { ...state, members } : state;
}

/* ───────── wire validation: other phones are untrusted ───────── */

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f‪-‮⁦-⁩]/g, "").slice(0, max) : "");
const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : lo);

/** parse an event from the wire; null when malformed. Item ids are checked against `knownItems` when given. */
export function parseGroupEvent(raw: unknown, knownItems?: Set<string>): GroupEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const at = num(r.at, 0, 8.64e15);
  if (r.t === "placed") return { t: "placed", round: num(r.round, 0, 1e6), by: str(r.by, 40), orderNo: typeof r.orderNo === "number" ? num(r.orderNo, 0, 1e9) : null, at };
  if (r.t === "leave" || r.t === "hello") {
    const memberId = str(r.memberId, 40);
    return memberId ? { t: r.t, memberId, at } : null;
  }
  if (r.t !== "snap" || !r.s || typeof r.s !== "object") return null;
  const s = r.s as Record<string, unknown>;
  const m = (s.member ?? {}) as Record<string, unknown>;
  const id = str(m.id, 40);
  if (!id) return null;
  let lines: CartLine[] = [];
  for (const l of (Array.isArray(s.lines) ? s.lines : []).slice(0, 40) as Record<string, unknown>[]) {
    const itemId = str(l?.itemId, 64);
    if (!itemId || (knownItems && !knownItems.has(itemId))) continue;
    const mods = (Array.isArray(l.modifierIds) ? l.modifierIds : []).slice(0, 12).map((x) => str(x, 64)).filter(Boolean);
    lines = addLine(lines, { itemId, qty: num(l.qty, 1, 50), modifierIds: mods, notes: str(l.notes, 120) });
  }
  return {
    t: "snap",
    s: { member: { id, name: str(m.name, 24), avatar: str(m.avatar, 8) || "🍋" }, rev: num(s.rev, 0, 1e9), at: num(s.at, 0, 8.64e15), round: num(s.round, 0, 1e6), lines, ready: s.ready === true },
  };
}

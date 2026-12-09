/**
 * اللاسلكي المنظم (Saqr 2026-11-25): management sets, per employee, whether they may use the radio and with whom,
 * and the group chats. The owner always may, with everyone. Pure, so the settings screen, the talk screen and the
 * runtime agree.
 */
import type { MfgLists, RadioSetup } from "@/data/types";

export const EMPTY_RADIO: RadioSetup = { access: {}, groups: [] };
export const radioOf = (lists: Pick<MfgLists, "radio"> | null | undefined): RadioSetup => ({ ...EMPTY_RADIO, ...(lists?.radio ?? {}) });

type Member = { id: string; role: string };

/** may this member use the radio at all? */
export const radioOn = (r: RadioSetup, m: Member | null | undefined): boolean => !!m && (m.role === "owner" || !!r.access[m.id]?.on);

/** may `a` send to `b` directly? Both must be allowed, and `b` must be in `a`'s list (the owner talks to everyone). */
export function mayTalk(r: RadioSetup, a: Member, b: Member): boolean {
  if (a.id === b.id || !radioOn(r, a) || !radioOn(r, b)) return false;
  if (a.role === "owner") return true;
  const p = r.access[a.id]?.peers ?? [];
  return p === "all" || p.includes(b.id);
}

/** the groups this member talks in (they must be allowed too) */
export const groupsOf = (r: RadioSetup, m: Member | null | undefined) => (radioOn(r, m) && m ? r.groups.filter((g) => g.memberIds.includes(m.id)) : []);

/** مباشر (Saqr 2026-11-25): voice plays at once and the floating mic talks directly; otherwise a notification to open */
export const radioLive = (r: RadioSetup, m: Member | null | undefined): boolean => radioOn(r, m) && !!m && (r.access[m.id]?.live ?? m.role === "owner");

/** the group every supervisor and driver is in (only supervisors talk in it) */
export const DRIVERS_GROUP = "drivers-team";

/**
 * لاسلكي المندوبين (Saqr 2026-12-03): built in, on top of what management set. A supervisor (مشرف المندوبين) talks to
 * each driver and to all of them in «كل المندوبين"; a driver talks to the supervisors only. Both hear at once (مباشر).
 */
export function withDriverTeam(r: RadioSetup, drivers: string[], supervisors: string[]): RadioSetup {
  const sups = supervisors.filter((s) => !drivers.includes(s));
  if (!drivers.length || !sups.length) return r;
  const access = { ...r.access };
  for (const s of sups) {
    const cur = access[s];
    const peers = cur?.on && cur.peers === "all" ? "all" : [...new Set([...(cur?.on && Array.isArray(cur.peers) ? cur.peers : []), ...drivers])];
    access[s] = { on: true, peers, live: cur?.on ? cur.live ?? true : true };
  }
  for (const d of drivers) access[d] = { on: true, peers: sups, live: true };
  const group = { id: DRIVERS_GROUP, name: "كل المندوبين", memberIds: [...sups, ...drivers], sendIds: sups };
  return { access, groups: [...r.groups.filter((g) => g.id !== DRIVERS_GROUP).map((g) => ({ ...g, memberIds: g.memberIds.filter((m) => !drivers.includes(m)) })), group] };
}

/** may this member talk in the group? */
export const maySend = (g: { sendIds?: string[] }, me: string | null | undefined) => !!me && (!g.sendIds || g.sendIds.includes(me));

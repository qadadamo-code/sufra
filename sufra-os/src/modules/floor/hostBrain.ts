/** Host stand brain: candidates from the live floor + saved combos → ranked suggestions and honest wait quotes. */
import { useCallback, useMemo } from "react";
import { localMinuteOfDay, predictStay } from "./core/predict";
import { quoteWait, rankForWalkIn, suggestCombos, type Candidate, type Ranked } from "./core/host";
import type { useCommand } from "./command";
import { toMin } from "./model";
import type { useFloorData } from "./useFloor";

export interface Suggestion extends Ranked {
  labels: string[];
}

export function useHostBrain(data: ReturnType<typeof useFloorData>, cmd: ReturnType<typeof useCommand>) {
  const nowMin = data.now / 60000;
  const candidates = useMemo(() => {
    const closed = new Set(data.zones.filter((z) => z.closed).map((z) => z.id));
    const out: Candidate[] = [];
    const single = new Map<string, Candidate>();
    for (const tv of data.view.tables.values()) {
      if (tv.state === "blocked" || closed.has(tv.table.zoneId)) continue;
      const intel = cmd.intel.get(tv.table.id);
      // seated without a bill on this device (status only): we can't predict it, treat it as a long wait
      const freeIn = tv.state === "free" || tv.state === "reserved" ? 0 : tv.state === "dirty" ? 5 : intel?.freeAt != null ? intel.freeIn : 45;
      const bookingIn = tv.next ? Math.round(toMin(tv.next.startsAt) - nowMin) : null;
      const cand: Candidate = { tableIds: [tv.table.id], capacity: tv.capacity, zoneId: tv.table.zoneId, waiterId: intel?.assignedWaiterId ?? null, freeIn, bookingIn };
      single.set(tv.table.id, cand);
      out.push(cand);
    }
    for (const g of data.view.groups) {
      const parts = g.tableIds.map((id) => single.get(id)).filter(Boolean) as Candidate[];
      if (parts.length !== g.tableIds.length || parts.length < 2) continue;
      out.push(merge(parts, false));
    }
    for (const co of cmd.rows.combos) {
      const parts = co.tableIds.map((id) => single.get(id)).filter(Boolean) as Candidate[];
      if (parts.length !== co.tableIds.length) continue;
      out.push({ ...merge(parts, true), capacity: co.seats });
    }
    return out;
  }, [data.view, data.zones, cmd.intel, cmd.rows.combos, nowMin]);

  const labels = useMemo(() => new Map(data.allTables.map((x) => [x.id, x.label])), [data.allTables]);
  const context = useMemo(() => {
    const loads = new Map(cmd.loads.map((l) => [l.waiterId, l.covers]));
    const zoneCovers = new Map<string, number>();
    for (const tv of data.view.tables.values()) if (tv.check && tv.check.tableIds[0] === tv.table.id) zoneCovers.set(tv.table.zoneId, (zoneCovers.get(tv.table.zoneId) ?? 0) + tv.check.guests);
    const zones = new Map(data.zones.map((z) => [z.id, { rules: z.rules ?? null, closed: z.closed }]));
    return { loads, zoneCovers, zones };
  }, [cmd.loads, data.view, data.zones]);

  const suggest = useCallback(
    (party: number, opts: { preferZone?: string | null; exclude?: Set<string>; maxWait?: number } = {}): Suggestion[] => {
      const stay = predictStay(cmd.model, party, localMinuteOfDay(nowMin));
      const ranked = rankForWalkIn(
        candidates.filter((x) => !opts.exclude || !x.tableIds.some((id) => opts.exclude!.has(id))),
        { party, stay, loads: context.loads, zones: context.zones, zoneCovers: context.zoneCovers, preferZone: opts.preferZone ?? null, maxWait: opts.maxWait ?? 60 },
      );
      const seen = new Set<string>();
      return ranked
        .filter((r) => {
          const k = [...r.tableIds].sort().join();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .slice(0, 4)
        .map((r) => ({ ...r, labels: r.tableIds.map((id) => labels.get(id) ?? "?") }));
    },
    [candidates, context, cmd.model, nowMin, labels],
  );

  /** saved combos free right now that seat the party */
  const combosFor = useCallback((party: number) => suggestCombos(party, cmd.rows.combos, (id) => data.view.tables.get(id)?.state === "free"), [cmd.rows.combos, data.view]);

  const quote = useCallback((party: number, ahead: number[] = []) => quoteWait(party, candidates, ahead), [candidates]);

  return { suggest, quote, combosFor, candidates };
}

function merge(parts: Candidate[], combo: boolean): Candidate {
  const waiters = parts.map((p) => p.waiterId).filter(Boolean) as string[];
  const bookings = parts.map((p) => p.bookingIn).filter((x): x is number => x != null);
  return {
    tableIds: parts.flatMap((p) => p.tableIds),
    capacity: parts.reduce((s, p) => s + p.capacity, 0),
    zoneId: parts[0].zoneId,
    waiterId: waiters[0] ?? null,
    freeIn: Math.max(...parts.map((p) => p.freeIn)),
    bookingIn: bookings.length ? Math.min(...bookings) : null,
    combo,
  };
}

/**
 * الطباعة (pure): printer health from the jobs it printed, the routing table of a branch (where each category's kitchen
 * lines go and where they go when a printer is down), and the reprint record.
 */
import type { CcDoc } from "@/data/ccDocTypes";
import type { PrintJob, PrintSetup, PrinterDef } from "@/data/types";
import { printersFor } from "./setup";

export type Health = "ok" | "warn" | "down" | "idle";
export interface PrinterHealth {
  printer: PrinterDef;
  total: number;
  done: number;
  failed: number;
  /** waiting now, and the oldest one's age in seconds */
  waiting: number;
  oldestWaitSec: number;
  lastOkAt: string | null;
  lastFailAt: string | null;
  lastError: string | null;
  /** done ÷ finished, percent (null when nothing finished) */
  successPct: number | null;
  /** jobs that went to the backup because this one did not print */
  reroutedAway: number;
  /** created → printed, median seconds */
  medianSec: number | null;
  state: Health;
  backup: PrinterDef | null;
}
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

/** each printer's last `hours` hours: what printed, what failed, what waits, and a verdict */
export function printerHealth(printers: PrinterDef[], jobs: Pick<PrintJob, "printerId" | "status" | "error" | "createdAt" | "updatedAt" | "payload">[], now: number, hours = 24): PrinterHealth[] {
  const since = now - hours * 3_600_000;
  return printers.map((printer) => {
    const mine = jobs.filter((j) => j.printerId === printer.id && Date.parse(j.createdAt) >= since);
    const away = jobs.filter((j) => (j.payload as { fallbackFrom?: string } | null)?.fallbackFrom === printer.id && Date.parse(j.createdAt) >= since).length;
    const done = mine.filter((j) => j.status === "done");
    const failed = mine.filter((j) => j.status === "failed");
    const waiting = mine.filter((j) => j.status === "queued" || j.status === "rendering" || j.status === "printing");
    const oldestWaitSec = waiting.reduce((a, j) => Math.max(a, Math.round((now - Date.parse(j.createdAt)) / 1000)), 0);
    const last = (xs: typeof mine) => xs.reduce<string | null>((a, j) => (!a || (j.updatedAt ?? j.createdAt) > a ? j.updatedAt ?? j.createdAt : a), null);
    const lastFail = failed.reduce<(typeof mine)[number] | null>((a, j) => (!a || j.updatedAt > a.updatedAt ? j : a), null);
    const finished = done.length + failed.length;
    const lastOkAt = last(done), lastFailAt = lastFail?.updatedAt ?? null;
    // down: the latest finished job failed, or something waits for over a minute; warn: some failures or reroutes
    const state: Health = !mine.length && !away ? "idle"
      : (lastFailAt && (!lastOkAt || lastFailAt > lastOkAt)) || oldestWaitSec > 60 ? "down"
      : failed.length || away ? "warn" : "ok";
    return {
      printer, total: mine.length, done: done.length, failed: failed.length, waiting: waiting.length, oldestWaitSec, lastOkAt, lastFailAt, lastError: lastFail?.error ?? null,
      successPct: finished ? Math.round((done.length / finished) * 100) : null, reroutedAway: away,
      medianSec: median(done.map((j) => Math.max(0, Math.round((Date.parse(j.updatedAt) - Date.parse(j.createdAt)) / 1000)))),
      state, backup: printer.backupId ? printers.find((p) => p.id === printer.backupId) ?? null : null,
    };
  });
}

export interface RouteRow {
  categoryId: string;
  /** the printers its kitchen lines go to */
  printers: PrinterDef[];
  /** where each one's tickets end up when it is down (its backup, the backup's backup …), null = nowhere */
  fallback: Record<string, PrinterDef | null>;
  /** the line comes from the default printer, not a printer of its own */
  viaDefault: boolean;
  problem: string | null;
}
/** the first printer up along the backup chain of `id` (itself when it is up); null when every one is down */
export function liveTarget(setup: Pick<PrintSetup, "printers">, id: string, down: Set<string>): PrinterDef | null {
  const seen = new Set<string>();
  let cur = setup.printers.find((p) => p.id === id) ?? null;
  while (cur && !seen.has(cur.id)) {
    if (!down.has(cur.id)) return cur;
    seen.add(cur.id);
    cur = cur.backupId ? setup.printers.find((p) => p.id === cur!.backupId) ?? null : null;
  }
  return null;
}
/** the routing table of a branch: every menu category, its printers and where they fall back to with `down` printers off */
export function routingTable(setup: PrintSetup, categoryIds: string[], down: Set<string> = new Set()): RouteRow[] {
  return categoryIds.map((categoryId) => {
    const ids = printersFor(setup, categoryId);
    const printers = ids.map((id) => setup.printers.find((p) => p.id === id)!).filter(Boolean);
    const viaDefault = !(setup.categoryPrinters[categoryId]?.some((id) => setup.printers.some((p) => p.id === id)));
    const fallback: Record<string, PrinterDef | null> = {};
    for (const p of printers) fallback[p.id] = down.has(p.id) ? liveTarget(setup, p.id, down) : p;
    const lost = printers.filter((p) => !fallback[p.id]);
    const problem = !setup.kitchenPrint ? null : !printers.length ? "مالهاش طابعة ولا فيه طابعة مطبخ افتراضية" : lost.length ? `${lost.map((p) => p.name).join("، ")} واقفة ومالهاش بديل شغال` : null;
    return { categoryId, printers, fallback, viaDefault, problem };
  });
}
/** printers the routing relies on that have no backup */
export const noBackup = (setup: PrintSetup) => setup.printers.filter((p) => p.kind !== "label" && !p.backupId);
/** a backup chain that comes back to itself */
export function backupLoops(setup: Pick<PrintSetup, "printers">): string[] {
  const out: string[] = [];
  for (const p of setup.printers) {
    const seen = new Set<string>([p.id]);
    let cur = p.backupId ? setup.printers.find((x) => x.id === p.backupId) : undefined;
    while (cur) {
      if (cur.id === p.id) { out.push(p.id); break; }
      if (seen.has(cur.id)) break;
      seen.add(cur.id);
      cur = cur.backupId ? setup.printers.find((x) => x.id === cur!.backupId) : undefined;
    }
  }
  return out;
}

export interface ReprintData { jobId: string; printerId: string; kind: PrintJob["kind"]; reason: string; byName: string; newJobId: string | null; copies: number }
export const REPRINT_REASONS = ["الزبون طلب نسخة", "الورق خلص / الطباعة مقطوعة", "الطلبية ضاعت في المطبخ", "طابعة غلط", "مراجعة حسابات", "سبب تاني"];
/** reprints per person (who reprints a lot is worth a look) */
export function reprintsBy(docs: CcDoc[], sinceIso: string): { name: string; n: number }[] {
  const m = new Map<string, number>();
  for (const d of docs) if (d.kind === "reprint" && d.createdAt >= sinceIso) { const n = (d.data as unknown as ReprintData).byName || "—"; m.set(n, (m.get(n) ?? 0) + 1); }
  return [...m].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
}
export const KIND_LABEL: Record<PrintJob["kind"], string> = { receipt: "فاتورة", kitchen: "طلبية مطبخ", sticker: "ستيكر", test: "تجربة" };
export const STATUS_LABEL: Record<PrintJob["status"], string> = { queued: "مستني", rendering: "بيتجهز", printing: "بيتطبع", done: "اتطبع", failed: "فشل" };

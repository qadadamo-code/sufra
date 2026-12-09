/**
 * الطابعات (Saqr 2026-11-25): printers of the system, the cashier's receipt printer, the kitchen printer switch and
 * the printers of each menu category. A browser cannot pick a printer by itself, so a printer is reached through the
 * device it is connected to: that device is marked "this device is printer X" and prints what is meant for X.
 * Pure, except the per-device mark (localStorage).
 */
import type { KitchenTicketDesign, MfgLists, PrinterDef, PrintSetup } from "@/data/types";

export const DEFAULT_KITCHEN: KitchenTicketDesign = { fontSize: 15, header: "طلبية المطبخ", channel: true, table: true, customer: true, modifiers: true, notes: true, time: true, cashier: false };
export const EMPTY_PRINT: PrintSetup = { printers: [], receiptPrinterId: null, kitchenPrint: false, kitchenDefaultPrinterId: null, categoryPrinters: {}, kitchen: DEFAULT_KITCHEN };

/** a branch's printing setup as saved: its own, else the one saved before settings were per branch */
export const savedPrintOf = (lists: Pick<MfgLists, "printing" | "printingByBranch"> | null | undefined, branchId?: string | null): PrintSetup => {
  const p = (branchId ? lists?.printingByBranch?.[branchId] : undefined) ?? lists?.printing;
  return { ...EMPTY_PRINT, ...(p ?? {}), kitchen: { ...DEFAULT_KITCHEN, ...(p?.kitchen ?? {}) } };
};

/**
 * the printing setup this device works with (Saqr 2026-12-08): the branch's, with the receipts going to this device's
 * own cashier printer when it has one, and the stickers to the branch's sticker printer (or its first one).
 */
export const printOf = (lists: Pick<MfgLists, "printing" | "printingByBranch"> | null | undefined, branchId?: string | null): PrintSetup => {
  const p = savedPrintOf(lists, branchId);
  const own = thisReceiptPrinter();
  const receiptPrinterId = own && p.printers.some((x) => x.id === own) ? own : p.receiptPrinterId;
  const labels = p.printers.filter((x) => x.kind === "label");
  const stickerPrinterId = p.stickerPrinterId && labels.some((x) => x.id === p.stickerPrinterId) ? p.stickerPrinterId : labels[0]?.id ?? null;
  return { ...p, receiptPrinterId, stickerPrinterId };
};

const OWN_KEY = "westeros.pos.receiptPrinter";
/** this device's own cashier printer (kept on the device from its row in اعدادات التشغيل) */
export function thisReceiptPrinter(): string | null {
  try {
    return localStorage.getItem(OWN_KEY);
  } catch {
    return null;
  }
}
export function keepReceiptPrinter(id: string | null) {
  try {
    if (id) localStorage.setItem(OWN_KEY, id);
    else localStorage.removeItem(OWN_KEY);
  } catch {
    /* private mode */
  }
}

/* ── اعدادات التشغيل عامة لكل الفروع (Saqr 2026-12-08) ── */
/** the fields that stay each branch's own; everything else is one setting for all branches */
export const BRANCH_KEYS = ["printers", "receiptPrinterId", "kitchenDefaultPrinterId", "categoryPrinters", "stickerPrinterId", "dayAutoHour", "dayBlockOpen", "stationHostId", "stationAlert"] as const;
/** the lists with a general setting changed in every branch */
export const withPrintAll = (lists: MfgLists, branchIds: string[], p: Partial<PrintSetup>): MfgLists =>
  branchIds.reduce((l, b) => withPrintFor(l, b, p), lists);
export type BranchPrinter = PrinterDef & { branchId: string };
/** every branch's printers, each with its branch */
export function allPrinters(lists: MfgLists, branchIds: string[]): BranchPrinter[] {
  const seen = new Set<string>();
  // a printer saved before settings were per branch shows once, under the first branch
  return branchIds.flatMap((b) => savedPrintOf(lists, b).printers.filter((x) => !seen.has(x.id) && seen.add(x.id)).map((x) => ({ ...x, branchId: b })));
}
/** add or change a printer (moving it to another branch moves its menu categories with it) */
export function withPrinter(lists: MfgLists, x: BranchPrinter, extra: { categories?: string[]; isDefault?: boolean } = {}): MfgLists {
  const { branchId, ...printer } = x;
  let l = lists;
  // take it out of any other branch
  for (const [b, set] of Object.entries(lists.printingByBranch ?? {})) {
    if (b === branchId || !set?.printers?.some((y) => y.id === x.id)) continue;
    l = withoutPrinter(l, b, x.id);
  }
  const cur = savedPrintOf(l, branchId);
  const printers = cur.printers.some((y) => y.id === x.id) ? cur.printers.map((y) => (y.id === x.id ? printer : y)) : [...cur.printers, printer];
  const patch: Partial<PrintSetup> = { printers };
  if (extra.categories) {
    const want = new Set(extra.categories);
    const keys = new Set([...Object.keys(cur.categoryPrinters), ...want]);
    patch.categoryPrinters = Object.fromEntries([...keys].map((c) => {
      const ids = (cur.categoryPrinters[c] ?? []).filter((id) => id !== x.id);
      return [c, want.has(c) ? [...ids, x.id] : ids];
    }));
  }
  if (extra.isDefault !== undefined) {
    const key = x.kind === "label" ? "stickerPrinterId" : "kitchenDefaultPrinterId";
    if (extra.isDefault) patch[key] = x.id;
    else if (cur[key] === x.id) patch[key] = null;
  }
  return withPrintFor(l, branchId, patch);
}
/** a printer removed from its branch, with its menu categories and defaults */
export function withoutPrinter(lists: MfgLists, branchId: string, id: string): MfgLists {
  const cur = savedPrintOf(lists, branchId);
  return withPrintFor(lists, branchId, {
    printers: cur.printers.filter((y) => y.id !== id),
    categoryPrinters: Object.fromEntries(Object.entries(cur.categoryPrinters).map(([c, ids]) => [c, ids.filter((y) => y !== id)])),
    receiptPrinterId: cur.receiptPrinterId === id ? null : cur.receiptPrinterId,
    kitchenDefaultPrinterId: cur.kitchenDefaultPrinterId === id ? null : cur.kitchenDefaultPrinterId,
    stickerPrinterId: cur.stickerPrinterId === id ? null : cur.stickerPrinterId ?? null,
  });
}

/** a cashier (receipt and pre-check) printer: older printers without a type count as one */
export const isReceipt = (p: { kind?: string }) => !p.kind || p.kind === "receipt";

/** the lists with one branch's printing setup changed */
export const withPrintFor = (lists: MfgLists, branchId: string, p: Partial<PrintSetup>): MfgLists => ({
  ...lists,
  printingByBranch: { ...(lists.printingByBranch ?? {}), [branchId]: { ...savedPrintOf(lists, branchId), ...p } },
});

/** the printers a menu category's kitchen lines go to: its own, else the default kitchen printer */
export function printersFor(p: PrintSetup, categoryId: string | null | undefined): string[] {
  const own = (categoryId ? p.categoryPrinters[categoryId] : undefined)?.filter((id) => p.printers.some((x) => x.id === id)) ?? [];
  if (own.length) return own;
  return p.kitchenDefaultPrinterId && p.printers.some((x) => x.id === p.kitchenDefaultPrinterId) ? [p.kitchenDefaultPrinterId] : [];
}

/**
 * the kitchen printers of one line, and the extra option lines it sends elsewhere (Saqr 2026-12-03): an option linked
 * to a menu item (extra fries on a burger) also prints on that item's category printers, as its own line «مع البرجر»;
 * it stays under the burger on the burger's printer too.
 */
export function kitchenRoutes<T extends { id: string; itemId: string; name: { ar: string; en: string }; modifiers: { modifierId: string; name: { ar: string; en: string }; itemId?: string | null }[]; notes?: string | null }>(
  p: PrintSetup,
  catOf: Map<string, string | null | undefined>,
  line: T,
): { pid: string; line: T }[] {
  const own = printersFor(p, catOf.get(line.itemId));
  const out = own.map((pid) => ({ pid, line }));
  line.modifiers.forEach((m, i) => {
    if (!m.itemId) return;
    const extra = printersFor(p, catOf.get(m.itemId)).filter((pid) => !own.includes(pid));
    if (!extra.length) return;
    const parent = line.name.ar || line.name.en;
    const v = { ...line, id: `${line.id}~${i}`, itemId: m.itemId, name: m.name, modifiers: [], notes: `مع ${parent}` } as T;
    for (const pid of extra) out.push({ pid, line: v });
  });
  return out;
}

/** rank of each menu item by its category's place in the menu (for ترتيب حسب الفئة); unknown items go last */
export function categoryRank(items: { id: string; categoryId: string | null }[], cats: { id: string; sort: number }[], order?: string[] | null): Map<string, number> {
  const at = new Map((order ?? []).map((id, i) => [id, i]));
  const big = at.size;
  const pos = new Map([...cats].sort((a, b) => (at.get(a.id) ?? big + a.sort) - (at.get(b.id) ?? big + b.sort)).map((c, i) => [c.id, i]));
  return new Map(items.map((m) => [m.id, m.categoryId ? pos.get(m.categoryId) ?? 9999 : 9999]));
}

const KEY = "westeros.printer.device";
/** which printer this device is connected to (null = none) */
export function devicePrinter(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
export function setDevicePrinter(id: string | null) {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
}

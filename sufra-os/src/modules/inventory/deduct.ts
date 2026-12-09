/**
 * Stock deduction on sale.
 *
 * WHEN: at SEND — the moment a line fires to the kitchen (POS send/fire, waiter app, QR auto-fire or waiter confirm,
 * online-order accept). That is when the food is actually made, so the kitchen's on-hand figure is right during
 * service (a 20:00 count matches the shelf even though the 19:30 tables have not paid yet). Lines that are never
 * sent (a soft drink rung up and paid at the counter) are deducted when the check closes. Both hooks call
 * `deductForItems`, which is idempotent per order line, so a line is never deducted twice whatever the path.
 * `settings.inventory.deductAt = "paid"` switches to paid-only (for venues that don't use the kitchen screens).
 *
 * WHAT: the menu item's recipe × qty (÷ yield), plus each chosen modifier's recipe ("extra cheese" +30 g, "no onion"
 * −20 g), plus — for combos — each component's recipe. Prep items (sauces, doughs) are deducted as their own stock;
 * they were produced earlier with `produce()`. Trim yield and cooking loss are grossed up.
 *
 * WHERE: the stock item's home location in that branch (first of `defaultLocationIds`), else the branch kitchen.
 *
 * VOID after send: the food was made, so the stock stays out — its cost moves from cost of sales to waste
 * (reason "void_after_send"). Before send nothing was deducted, so nothing happens.
 */
import type { Db } from "@/data/hooks";
import type { OrderItem } from "@/data/types";
import type { WasteReason } from "@/data/inventoryTypes";
import { uuid } from "@/lib/id";
import { COST_CONTROL_ONLY } from "@/costControl";
import { ACC, postJournal, signedLines } from "@/modules/accounting/api";
import { explodeContext, explodeLine } from "./explode";
import { addTo, COGS_CODE, postSaleCost, safePost, type ByAccount } from "./posting";
import { inventorySettings } from "./settings";
import { applyMoves, homeLocation, valueByAccount, type MoveInput } from "./stock";

export { homeLocation };

import { modPartsMap } from "@/modules/cc/menu/sideOptions";

export { explodeContext, explodeLine, recipeKey } from "./explode";

type Line = Pick<OrderItem, "id" | "orderId" | "itemId" | "qty" | "modifiers" | "status" | "name">;

/**
 * Deducts the given order lines (skips lines already deducted, voided-before-send and unknown items).
 * Never throws — stock bookkeeping must not block service; failures go to the audit log.
 */
export async function deductForItems(db: Db, lines: Line[], opts: { trigger: "send" | "paid"; branchId?: string | null } = { trigger: "send" }): Promise<number> {
  try {
    // callers may pass the rows as they were before the send (status "new") — only voided lines are skipped
    const live = lines.filter((l) => l.status !== "void");
    if (!live.length) return 0;
    const [settings] = await db.list("settings");
    const s = inventorySettings(settings);
    if (s.deductAt === "paid" && opts.trigger === "send") return 0;
    const done = new Set((await db.list("stockMoves", { where: { refType: "order_item", refId: live.map((l) => l.id) } })).map((m) => m.refId));
    const todo = live.filter((l) => !done.has(l.id));
    if (!todo.length) return 0;
    const [menuItems, stockItems, recipes, locations, modifiers, mfg] = await Promise.all([db.list("menuItems"), db.list("stockItems"), db.list("recipes"), db.list("storageLocations"), db.list("modifiers"), db.list("mfgSettings").catch(() => [])]);
    const ctx = explodeContext(menuItems, stockItems, recipes, modifiers, modPartsMap(mfg[0]?.lists, modifiers));
    const orders = new Map((await db.list("orders", { where: { id: [...new Set(todo.map((l) => l.orderId))] } })).map((o) => [o.id, o]));
    const groupId = uuid();
    const inputs: MoveInput[] = [];
    let branchId: string | null = opts.branchId ?? null;
    for (const l of todo) {
      const order = orders.get(l.orderId);
      const b = order?.branchId ?? opts.branchId ?? db.branchId;
      if (!b) continue;
      branchId = branchId ?? b;
      for (const [itemId, qty] of explodeLine(l, ctx, order?.mode)) {
        const loc = homeLocation(ctx.stockItems.get(itemId), b, locations);
        if (!loc) continue;
        inputs.push({ itemId, locationId: loc.id, branchId: b, kind: "sale", qty: -qty, refType: "order_item", refId: l.id, groupId, note: `#${order?.number ?? ""} ${l.name.ar}`.trim() });
      }
    }
    if (!inputs.length) return 0;
    const moves = await applyMoves(db, inputs, { items: ctx.stockItems });
    // the Cost Control version keeps its books in الحسابات (cc/finance/sync.ts posts these movements); the old ledger is the backup's
    if (!COST_CONTROL_ONLY) await postSaleCost(db, { id: groupId, branchId, cost: valueByAccount(moves, ctx.stockItems), memo: `Cost of sales · ${todo.length} line(s) at ${opts.trigger}` });
    return moves.length;
  } catch (e) {
    await db.audit("stock.deduct.error", "orderItems", lines[0]?.id ?? null, { error: String((e as Error).message ?? e) }).catch(() => undefined);
    return 0;
  }
}

/** A line voided after it was sent: stock stays out (the food was made); its cost is reclassified to waste. */
export async function onLineVoided(db: Db, line: Pick<OrderItem, "id" | "name" | "voidReason">, opts: { waste?: boolean; reason?: WasteReason } = {}): Promise<void> {
  const waste = opts.waste !== false;
  try {
    const moves = await db.list("stockMoves", { where: { refType: "order_item", refId: line.id, kind: "sale" } });
    if (!moves.length) return;
    const items = new Map((await db.list("stockItems")).map((i) => [i.id, i]));
    const groupId = uuid();
    const back: MoveInput[] = [];
    for (const m of moves) {
      back.push({ itemId: m.itemId, locationId: m.locationId, branchId: m.branchId, kind: "sale_reversal", qty: -m.qty, value: -m.value, refType: "order_item_void", refId: line.id, groupId });
      // no waste (Saqr 2026-11-26): the ingredients were not used, so the reversal alone puts them back in stock
      if (waste) back.push({ itemId: m.itemId, locationId: m.locationId, branchId: m.branchId, kind: "waste", qty: m.qty, reason: opts.reason ?? "void_after_send", refType: "order_item_void", refId: line.id, groupId, note: `${line.name.ar} — ${line.voidReason ?? ""}`.trim() });
    }
    const written = await applyMoves(db, back, { items });
    const wasted: ByAccount = {};
    for (const w of written.filter((x) => x.kind === "waste")) addTo(wasted, items.get(w.itemId)?.account ?? "food", -w.value);
    const rows = Object.entries(wasted).filter(([, v]) => v) as [keyof typeof COGS_CODE, number][];
    if (rows.length && !COST_CONTROL_ONLY)
      await safePost(db, "void-waste", () =>
        postJournal(db, {
          branchId: moves[0].branchId, sourceType: "void-waste", sourceId: groupId, memo: `Void after send · ${line.name.en}`,
          lines: signedLines([[ACC.waste, rows.reduce((a, [, v]) => a + v, 0)], ...rows.map(([a, v]) => [COGS_CODE[a], -v] as [string, number])]),
        }),
      );
  } catch (e) {
    await db.audit("stock.void.error", "orderItems", line.id, { error: String((e as Error).message ?? e) }).catch(() => undefined);
  }
}

/**
 * Catch-up sweep: deducts every sent/served line of the last `hours` that has no stock move yet (lines fired on a
 * device that was offline, or before the recipes existed). Idempotent; run from the inventory screen.
 */
export async function catchUpDeductions(db: Db, hours = 24): Promise<number> {
  const since = new Date(Date.now() - hours * 3600_000).toISOString();
  const lines = (await db.list("orderItems", { gte: { firedAt: since } })).filter((l) => l.status !== "new" && l.status !== "void");
  return deductForItems(db, lines, { trigger: "send" });
}

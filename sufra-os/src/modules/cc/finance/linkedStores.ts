/**
 * الصنف المربوط بمخزن في الربط الخاص (Saqr 2026-12-09): a stock rule that sends an item (or its category) to a
 * warehouse's own account ties the item to that warehouse. Every screen that stores the item (manufacturing, purchase
 * invoices, receiving, transfers) then picks it by itself and offers no other warehouse.
 */
import { useMemo } from "react";
import { useLive } from "@/data/hooks";
import type { FinAccount, FinLinkRule } from "@/data/financeTypes";
import type { StockItem } from "@/data/types";
import { settingsOf } from "./ops";
import { STOCK_KEYS } from "./posting";
import { WAREHOUSE_LINK } from "./sync";

/** the warehouses an item is tied to, or null when no rule ties it (any suitable warehouse) */
export function linkedStoresOf(item: Pick<StockItem, "id" | "spec" | "note"> | undefined | null, rules: FinLinkRule[], accounts: FinAccount[]): string[] | null {
  if (!item) return null;
  const cat = item.spec?.category ?? item.note;
  const stockRules = rules.filter((r) => (STOCK_KEYS as readonly string[]).includes(r.key));
  // the most specific wins: the item's own rule, then its category's
  const hit = stockRules.filter((r) => r.scope === "item" && r.id === item.id);
  const use = hit.length ? hit : stockRules.filter((r) => r.scope === "category" && r.id === cat);
  const out = new Set<string>();
  for (const r of use) {
    const acc = accounts.find((a) => a.code === r.account);
    if (!acc) continue;
    if (acc.linkType === WAREHOUSE_LINK && acc.linkId) out.add(acc.linkId);
    else for (const a of accounts) if (a.parentCode === acc.code && a.linkType === WAREHOUSE_LINK && a.linkId) out.add(a.linkId);
  }
  return out.size ? [...out] : null;
}

/** item → the warehouses it is tied to (null = not tied) */
export function useLinkedStores() {
  const accounts = useLive("finAccounts").data;
  const row = useLive("finSettings").data[0];
  return useMemo(() => {
    const rules = settingsOf(row).rules ?? [];
    return (item: Pick<StockItem, "id" | "spec" | "note"> | undefined | null) => (rules.length ? linkedStoresOf(item, rules, accounts) : null);
  }, [accounts, row]);
}

/** narrows a warehouse list to the item's tied warehouses, when it has any among them */
export function onlyLinked<T extends { id: string }>(list: T[], tied: string[] | null): T[] {
  if (!tied) return list;
  const fit = list.filter((l) => tied.includes(l.id));
  return fit.length ? fit : list;
}

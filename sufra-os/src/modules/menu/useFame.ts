/** الأكثر طلباً والتريند والمبيعات لكل صنف، من طلبات آخر 30 يوم (الصنف لوحده + جوه أصناف تانية). */
import { useMemo } from "react";
import { useLive } from "@/data/hooks";
import { modPartsMap } from "@/modules/cc/menu/sideOptions";
import { fameOf, soldUnits, topNotes, type Fame, type Sold } from "./sold";

const DAYS = 30;

export function useFame(): { fame: Map<string, Fame>; sold: Map<string, Sold>; notes: string[] } {
  // a day's resolution keeps the query stable across renders
  const since = useMemo(() => new Date(new Date().setHours(0, 0, 0, 0) - DAYS * 86_400_000).toISOString(), []);
  const lines = useLive("orderItems", { gte: { createdAt: since } }).data;
  const mods = useLive("modifiers").data;
  const lists = useLive("mfgSettings").data[0]?.lists;
  const parts = useMemo(() => modPartsMap(lists, mods), [lists, mods]);
  return useMemo(() => ({ fame: fameOf(lines, new Date(), DAYS, parts), sold: soldUnits(lines, parts), notes: topNotes(lines) }), [lines, parts]);
}

export const FAME_LABEL: Record<Fame, string> = { top: "الأكثر طلباً", trend: "تريند" };

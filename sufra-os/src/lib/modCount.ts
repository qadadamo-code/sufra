/**
 * الإضافات بكميتها على السطر (Saqr 2026-12-04 20:19): الإضافة محسوبة للوحدة، فلما كمية الصنف تتغير الإضافات بتتغير معاها.
 * 2 كلاسيك برجر + (لحمة، جبنة×2 للوحدة) → «+2 قطعة لحمة · +4 شريحة جبنة»؛ 3 برجر → «+3 · +6».
 */
type Named = { name: unknown };
export function modCounts<T extends Named>(mods: T[], qty: number, nameOf: (m: T) => string): { name: string; count: number }[] {
  const m = new Map<string, { name: string; count: number }>();
  for (const x of mods) {
    const n = nameOf(x);
    const e = m.get(n) ?? { name: n, count: 0 };
    e.count += 1;
    m.set(n, e);
  }
  const q = Math.max(1, qty || 1);
  return [...m.values()].map((e) => ({ name: e.name, count: e.count * q }));
}
/** «+3 قطعة لحمة» for the screens; a single one stays its name */
export const modText = <T extends Named>(mods: T[], qty: number, nameOf: (m: T) => string) => modCounts(mods, qty, nameOf).map((e) => (e.count > 1 ? `+${e.count} ${e.name}` : e.name));
/** «3 قطعة لحمة» for the kitchen ticket, which prints its own «+» */
export const modPrint = <T extends Named>(mods: T[], qty: number, nameOf: (m: T) => string) => modCounts(mods, qty, nameOf).map((e) => (e.count > 1 ? `${e.count} ${e.name}` : e.name));

/**
 * Demo rows for the floor command center (sections + today's waiters, saved combos, layout templates).
 * Local demo only: these collections are not written to supabase/seed.sql (a fresh cloud restaurant starts empty
 * and draws its own sections).
 */
import { seedId } from "@/lib/id";
import type { TemplateTable } from "./floorTypes";
import type { SeedData } from "./seed";
import { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID, staffId } from "./seedIds";

const id = (k: string) => seedId(`sufra-zamalek:${k}`);
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function addFloorDemo(data: SeedData, now: Date) {
  const R = DEMO_RESTAURANT_ID;
  const B = DEMO_BRANCH_ID;
  const created = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const base = (k: string) => ({ id: id(k), restaurantId: R, createdAt: created, updatedAt: created });
  const tid = (n: number) => id(`table:${n}`);
  const tables = data.tables.filter((t) => t.restaurantId === R);
  if (!tables.length) return;

  const sec = (k: string, ar: string, en: string, color: string, nums: number[], sort: number) => ({ ...base(`section:${k}`), branchId: B, name: { ar, en }, color, tableIds: nums.map(tid), sort });
  data.floorSections = [
    sec("window", "قسم الشباك", "Window section", "#0d7a6f", [1, 2, 3, 4], 1),
    sec("center", "قسم النص", "Centre section", "#b4531f", [5, 6, 7, 11, 12], 2),
    sec("back", "قسم البوكسات", "Booth section", "#7647c6", [8, 9, 10], 3),
    sec("terrace", "التراس", "Terrace", "#2f6f9f", [13, 14, 15, 16, 17, 18], 4),
  ];
  const day = localDay(now);
  const shift = (k: string, section: string, waiter: string) => ({ ...base(`sshift:${k}`), branchId: B, day, shift: "all" as const, sectionId: id(`section:${section}`), waiterId: staffId(waiter) });
  data.sectionShifts = [shift("1", "window", "waiter1"), shift("2", "center", "waiter2"), shift("3", "back", "waiter3"), shift("4", "terrace", "waiter1")];

  data.tableCombos = [
    { ...base("combo:5-6"), branchId: B, name: "5 + 6", tableIds: [tid(5), tid(6)], seats: 10 },
    { ...base("combo:11-12"), branchId: B, name: "11 + 12", tableIds: [tid(11), tid(12)], seats: 6 },
    { ...base("combo:13-14"), branchId: B, name: "13 + 14", tableIds: [tid(13), tid(14)], seats: 8 },
  ];

  const snap = (t: (typeof tables)[number], patch: Partial<TemplateTable> = {}): TemplateTable => ({ id: t.id, zoneId: t.zoneId, x: t.x, y: t.y, w: t.w, h: t.h, rotation: t.rotation, shape: t.shape, active: t.active, seatsOverride: t.seatsOverride, ...patch });
  const weekday = tables.map((t) => snap(t));
  // event: hall squares + rects pushed into two long banquet rows, the rounds and the booth put away
  const row1 = [1, 2, 3, 4, 11, 12];
  const row2 = [5, 6, 7];
  const event: TemplateTable[] = tables.map((t) => {
    const n = Number(t.label);
    const i1 = row1.indexOf(n);
    const i2 = row2.indexOf(n);
    if (i1 >= 0) return snap(t, { x: 360 + i1 * 80, y: 330, rotation: 0 });
    if (i2 >= 0) return snap(t, { x: 320 + i2 * 160, y: 690, rotation: 0 });
    if (n === 8 || n === 9 || n === 10) return snap(t, { active: false });
    return snap(t);
  });
  const tpl = (k: string, ar: string, en: string, kind: "weekday" | "weekend" | "event", ts: TemplateTable[], weekdays: number[]) => ({ ...base(`tpl:${k}`), branchId: B, name: { ar, en }, kind, tables: ts, weekdays, dates: [], appliedAt: null });
  data.floorTemplates = [
    tpl("weekday", "أيام الأسبوع", "Weekdays", "weekday", weekday, [0, 1, 2, 3]),
    tpl("weekend", "الويك إند", "Weekend", "weekend", tables.map((t) => snap(t)), [4, 5, 6]),
    tpl("event", "حفلة / بانكيت", "Event / banquet", "event", event, []),
  ];
  data.busserTasks = [];
}

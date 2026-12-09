/**
 * Saved floor layouts (weekday / weekend / event) and the banquet generator. Pure.
 */
import type { FloorTemplate, TemplateTable } from "@/data/floorTypes";

type TableRow = TemplateTable & { label?: string };

export function snapshot(tables: TableRow[]): TemplateTable[] {
  return tables.map((t) => ({ id: t.id, zoneId: t.zoneId, x: t.x, y: t.y, w: t.w, h: t.h, rotation: t.rotation, shape: t.shape, active: t.active, seatsOverride: t.seatsOverride }));
}

const KEYS = ["zoneId", "x", "y", "w", "h", "rotation", "shape", "active", "seatsOverride"] as const;

/** the writes that turn the current tables into the template (tables the template does not know stay as they are) */
export function patchesFor(current: TableRow[], tpl: Pick<FloorTemplate, "tables">): { id: string; patch: Partial<TemplateTable> }[] {
  const byId = new Map(current.map((t) => [t.id, t]));
  const out: { id: string; patch: Partial<TemplateTable> }[] = [];
  for (const s of tpl.tables) {
    const t = byId.get(s.id);
    if (!t) continue;
    const patch: Record<string, unknown> = {};
    for (const k of KEYS) if (t[k] !== s[k]) patch[k] = s[k];
    if (Object.keys(patch).length) out.push({ id: s.id, patch: patch as Partial<TemplateTable> });
  }
  return out;
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** the layout planned for a day: a template naming the date wins, then one covering its weekday */
export function templateForDate<T extends Pick<FloorTemplate, "weekdays" | "dates">>(templates: T[], date: Date): T | null {
  const day = iso(date);
  return templates.find((t) => t.dates.includes(day)) ?? templates.find((t) => t.weekdays.includes(date.getDay())) ?? null;
}

/** is the floor already laid out like the template? */
export const matches = (current: TableRow[], tpl: Pick<FloorTemplate, "tables">) => patchesFor(current, tpl).length === 0;

export interface BanquetSpec {
  zone: { width: number; height: number };
  /** guests to seat */
  guests: number;
  /** one table unit: width (along the row) × depth, cm */
  unit?: { w: number; h: number };
  /** cm between rows (chairs back to back + aisle) */
  aisle?: number;
  margin?: number;
}

/** chairs per banquet unit (both long sides, 60 cm a diner) */
export const unitSeats = (u: { w: number; h: number }) => Math.max(1, Math.floor(u.w / 60)) * 2;

/**
 * Long banquet rows: units pushed end to end (so the floor merges them into one bill), rows stacked with an aisle,
 * as many units as the guests need. Positions are centres, in floor cm.
 */
export function banquetRows(s: BanquetSpec): { x: number; y: number; w: number; h: number }[] {
  const unit = s.unit ?? { w: 180, h: 80 };
  const aisle = s.aisle ?? 170;
  const margin = s.margin ?? 120;
  const perRow = Math.max(1, Math.floor((s.zone.width - margin * 2) / unit.w));
  const rowsFit = Math.max(1, Math.floor((s.zone.height - margin * 2 + aisle) / (unit.h + aisle)));
  const units = Math.min(perRow * rowsFit, Math.ceil(Math.max(1, s.guests) / unitSeats(unit)));
  const rows = Math.ceil(units / perRow);
  const out: { x: number; y: number; w: number; h: number }[] = [];
  const blockH = rows * unit.h + (rows - 1) * aisle;
  const top = Math.max(margin, (s.zone.height - blockH) / 2);
  for (let r = 0; r < rows; r++) {
    const n = Math.min(perRow, units - r * perRow);
    const left = (s.zone.width - n * unit.w) / 2;
    for (let i = 0; i < n; i++) out.push({ x: Math.round(left + unit.w * (i + 0.5)), y: Math.round(top + r * (unit.h + aisle) + unit.h / 2), w: unit.w, h: unit.h });
  }
  return out;
}

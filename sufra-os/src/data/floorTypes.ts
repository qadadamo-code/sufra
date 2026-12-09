/**
 * Floor command center rows (0107_floor_command.sql): waiter sections and shift assignments, layout templates,
 * saved table combos and the busser (cleaning) tasks. Owned by src/modules/floor.
 */
import type { Localized, TableShape, TenantRow } from "./types";

/** what kind of place a zone is (drives its icon, default rules and the seasonal switch) */
export type ZoneKind = "indoor" | "terrace" | "rooftop" | "garden" | "vip" | "private" | "bar";

/** capacity rules per zone; null = no limit */
export interface ZoneRules {
  /** most guests seated in the zone at once */
  maxCovers?: number | null;
  /** smallest party the zone takes (e.g. VIP room: 6+) */
  minParty?: number | null;
  /** biggest party the zone takes */
  maxParty?: number | null;
  /** how long a party may stay before the table is flagged */
  maxStayMin?: number | null;
  /** seasonal (outdoor) tables of this zone are put away */
  seasonOff?: boolean;
}

/** a waiter's section: a set of tables, drawn on the floor in its colour */
export interface FloorSection extends TenantRow {
  branchId: string;
  name: Localized;
  color: string;
  tableIds: string[];
  sort: number;
}

/** which waiter works a section on a day and shift ("all" = the whole day) */
export type ShiftPart = "am" | "pm" | "all";
export interface SectionShift extends TenantRow {
  branchId: string;
  /** YYYY-MM-DD (local) */
  day: string;
  shift: ShiftPart;
  sectionId: string;
  waiterId: string;
}

/** one table inside a saved layout */
export interface TemplateTable {
  id: string;
  zoneId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  shape: TableShape;
  active: boolean;
  seatsOverride: number | null;
}

export type TemplateKind = "weekday" | "weekend" | "event" | "custom";
/** a saved floor layout (weekday / weekend / event), switchable per day */
export interface FloorTemplate extends TenantRow {
  branchId: string;
  name: Localized;
  kind: TemplateKind;
  tables: TemplateTable[];
  /** default weekdays it applies to (0 = Sunday … 6 = Saturday) */
  weekdays: number[];
  /** specific dates it applies to (YYYY-MM-DD), win over weekdays */
  dates: string[];
  appliedAt: string | null;
}

/** tables that are joined for big parties, saved with their real seat count (T5+T6 = 10) */
export interface TableCombo extends TenantRow {
  branchId: string;
  name: string;
  tableIds: string[];
  seats: number;
}

/** busser task: clearing and resetting a table after the guests left */
export type BusserStatus = "open" | "doing" | "done";
export interface BusserTask extends TenantRow {
  branchId: string;
  tableId: string;
  status: BusserStatus;
  /** checklist key → done */
  checklist: Record<string, boolean>;
  assigneeId: string | null;
  startedAt: string | null;
  doneAt: string | null;
}

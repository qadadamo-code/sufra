import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeftRight, BarChart3, BellRing, CalendarClock, Combine, Eye, Flame, Gauge, Hourglass, LayoutGrid, LayoutTemplate, Lock, LockOpen, MousePointerClick, Move, PanelRightOpen, PencilRuler, Radio, ReceiptText, ShoppingBag, Sparkles, UserRoundCog, Users, UsersRound, Wallet, X } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb } from "@/data/hooks";
import type { DecorKind, DiningTable, FloorDecor, TableShape, Zone, ZoneBackground } from "@/data/types";
import { useDict, useT } from "@/i18n/i18n";
import { uuid } from "@/lib/id";
import { cn } from "@/lib/cn";
import { nowIso } from "@/lib/time";
import { AnimatedNumber, Button, Card, EmptyState, Segmented, Sheet, Skeleton, Tabs, useHotkeys, useIsMobile, useReduced, useToast } from "@/ui";
import { useNavigate } from "react-router-dom";
import { PageHeader } from "@/shell/PageHeader";
import { floorDict } from "./dict";
import { FloorCanvas, STATE_ICON, type CanvasMode, type Suggestion } from "./FloorCanvas";
import { TableSheet } from "./TableSheet";
import { DesignToolbar, Inspector, type InspectorTab } from "./DesignPanel";
import { bbox, overlapping } from "./core/geometry";
import { changeShape, nextLabel } from "./core/layout";
import { turnStats } from "./core/analytics";
import { calibrate, demoPlanSvg, initialBackground, loadDrawing, suggestFromDrawing } from "./drawing";
import { DECOR_DEFAULT, FLOOR_STATES, toMin, type FloorState } from "./model";
import { markPaid, mergeTables, reconcileContacts, type LayoutPatch } from "./ops";
import { inverse, useFloorData, useFormatters, useLayoutHistory, type LayoutOp } from "./useFloor";
import { cmdDict } from "./cmdDict";
import { matchesFilter, useCommand, zoneKindOf, type HeatMode } from "./command";
import { CommandRail } from "./CommandRail";
import { QuickMenu, type QuickAction } from "./QuickMenu";
import { SectionsPanel } from "./SectionsPanel";
import { LayoutTools } from "./LayoutTools";
import { FloorReports } from "./FloorReports";
import { banquetRows } from "./core/templates";
import { matches as tplMatches, patchesFor, templateForDate } from "./core/templates";
import { billU, blockU, cleanU, dirtyU, fireCourseU, reopenU, saveSectionsU, seatU, transferU, useLiveUndo, waiterU } from "./liveOps";
import { moveTables } from "./core/sections";
import type { FloorTemplate } from "@/data/floorTypes";
import "./floor.css";

const DEFAULT_SIZE: Record<TableShape, { w: number; h: number }> = {
  square: { w: 80, h: 80 },
  rect: { w: 160, h: 80 },
  round: { w: 110, h: 110 },
  oval: { w: 200, h: 110 },
  booth: { w: 180, h: 110 },
  bar: { w: 240, h: 50 },
};

type Pick = { kind: "transfer" | "merge"; from: string } | null;
export type PageMode = CanvasMode | "sections" | "reports";
type Filter = "all" | "mine" | "attention";
const HEATS: (HeatMode | "status")[] = ["status", "spend", "turn", "covers"];

/**
 * embedded: inside another page (اعدادات التشغيل > الصالة, شاشة الهوست): no page header, opens in `initialMode`.
 * hideRail: the host page brings its own side rail. highlight: tables to pulse (host suggestions).
 */
export default function FloorPage({ embedded = false, initialMode, hideRail = false, highlight }: { embedded?: boolean; initialMode?: PageMode; hideRail?: boolean; highlight?: Set<string> } = {}) {
  const f = useDict(floorDict);
  const c = useDict(cmdDict);
  const nav = useNavigate();
  const { loc, L } = useT();
  const db = useDb();
  const session = useSession();
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const reduced = useReduced();
  const data = useFloorData();
  const { fmtMoney, fmtElapsed, fmtTime } = useFormatters();
  const history = useLayoutHistory();
  const cmd = useCommand(data);
  const live = useLiveUndo(useMemo(() => ({ undo: c("undo"), undone: c("undone"), failed: c("failed"), cantUndo: c("cantUndo") }), [c]));

  const canArrange = session.can("floor.manage");
  const canDesign = session.can("floor.edit");
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [page, setPage] = useState<PageMode>(() => initialMode ?? (typeof location !== "undefined" && new URLSearchParams(location.search).has("design") ? "design" : "live"));
  const mode: CanvasMode = page === "sections" || page === "reports" ? "live" : page;
  const setMode = setPage;
  const [filter, setFilter] = useState<Filter>("all");
  const [heat, setHeat] = useState<HeatMode | "status">("status");
  const [showSections, setShowSections] = useState(false);
  const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number } | null } | null>(null);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  const [waiterFor, setWaiterFor] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [multi, setMulti] = useState(false);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [pick, setPick] = useState<Pick>(null);
  const [snap, setSnap] = useState(true);
  const [fitSignal, setFitSignal] = useState(0);
  const [tab, setTab] = useState<InspectorTab>("item");
  const [calibrating, setCalibrating] = useState(false);
  const [calibLine, setCalibLine] = useState<number | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [uploading, setUploading] = useState(false);

  const zone = data.zones.find((z) => z.id === zoneId) ?? data.zones[0] ?? null;
  useEffect(() => {
    if (!zoneId && data.zones[0]) setZoneId(data.zones[0].id);
  }, [zoneId, data.zones]);
  const zoneTables = useMemo(() => (zone ? data.tables.filter((x) => x.zoneId === zone.id) : []), [data.tables, zone]);
  const zoneDecor = useMemo(() => (zone ? data.decor.filter((x) => x.zoneId === zone.id) : []), [data.decor, zone]);
  const labels = useMemo(() => new Map(data.allTables.map((x) => [x.id, x.label])), [data.allTables]);
  const waiters = useMemo(() => data.members.filter((m) => m.role === "waiter" || m.role === "manager"), [data.members]);

  // leaving design mode clears design-only state
  useEffect(() => {
    setSelected([]);
    setMulti(false);
    setPick(null);
    setCalibrating(false);
    setCalibLine(null);
    setSuggestions(null);
  }, [page, zone?.id]);

  /* ───────────── live interactions ───────────── */

  const onTableTap = useCallback(
    async (id: string, how: { long: boolean; toggle: boolean; at?: { x: number; y: number } }) => {
      if (mode === "design") return;
      if (page === "sections") {
        const owner = cmd.rows.sections.find((s) => s.tableIds.includes(id));
        if (!activeSection || !canDesign) return setActiveSection(owner?.id ?? null);
        if (owner?.id === activeSection) return;
        const target = cmd.rows.sections.find((s) => s.id === activeSection);
        const label = data.view.tables.get(id)?.table.label ?? "";
        void live.run(c("sec.moved", { t: label, s: target ? loc(target.name) : "" }), () => saveSectionsU(db, cmd.rows.sections, moveTables(cmd.rows.sections, [id], activeSection)));
        return;
      }
      if (pick) {
        const from = data.view.tables.get(pick.from);
        const target = data.view.tables.get(id);
        setPick(null);
        if (!from || !target || id === pick.from) return;
        try {
          if (pick.kind === "transfer" && from.check) {
            const check = from.check;
            await live.run(c("done.transfer", { t: target.table.label }), () => transferU(db, check, pick.from, id));
          } else {
            await mergeTables(db, [...new Set([...(from.check?.tableIds ?? [pick.from]), id])]);
            toast({ title: f("toast.mergedManual"), tone: "success" });
          }
        } catch {
          toast({ title: f("toast.error"), tone: "error" });
        }
        return;
      }
      if (multi) {
        setSheetId(null);
        setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
        return;
      }
      if (how.long) {
        setMenu({ id, at: how.at ?? null });
        return;
      }
      setSelected([id]);
      setSheetId(id);
    },
    [mode, page, pick, multi, data.view, db, toast, f, c, cmd.rows.sections, activeSection, canDesign, live, loc],
  );

  const mergeSelected = async () => {
    const ids = selected;
    setSelected([]);
    setMulti(false);
    try {
      await mergeTables(db, ids);
      toast({ title: f("toast.mergedManual"), tone: "success" });
    } catch {
      toast({ title: f("toast.error"), tone: "error" });
    }
  };

  /* ───────────── layout writes (arrange + design) ───────────── */

  const findRow = (id: string): DiningTable | FloorDecor | undefined => data.allTables.find((x) => x.id === id) ?? data.decor.find((x) => x.id === id);

  const pushStep = async (redo: LayoutOp[], undo: LayoutOp[], reconcileTables = false) => {
    const before = data.allTables;
    await history.push({ redo, undo });
    if (!reconcileTables) return;
    const patches = new Map(redo.filter((o) => o.type === "update" && o.c === "tables").map((o) => [(o as { id: string }).id, (o as { patch: object }).patch]));
    if (!patches.size) return;
    const after = before.map((x) => (patches.has(x.id) ? ({ ...x, ...patches.get(x.id) } as DiningTable) : x));
    try {
      const r = await reconcileContacts(db, before, after, data.links);
      if (r.merged.length) toast({ title: f("toast.merged"), tone: "success" });
      else if (r.separated.length) {
        const c = data.checks.find((x) => x.id === r.separated[0]);
        if (c)
          toast({
            title: f("toast.separated"),
            tone: "warn",
            duration: 8000,
            action: { label: f("toast.splitIt"), onClick: () => void import("./ops").then((m) => m.splitByTable(db, c)).then(() => toast({ title: f("toast.split"), tone: "success" })) },
          });
      }
    } catch {
      /* layout saved; merge failed quietly */
    }
  };

  const onCommit = (patches: LayoutPatch[]) => {
    const redo: LayoutOp[] = [];
    const undo: LayoutOp[] = [];
    for (const p of patches) {
      const row = findRow(p.id);
      if (!row) continue;
      redo.push({ type: "update", c: p.c, id: p.id, patch: p.patch });
      undo.push({ type: "update", c: p.c, id: p.id, patch: inverse(row, p.patch as never) });
    }
    void pushStep(redo, undo, true);
  };

  const patchSelected = (patch: Partial<DiningTable & FloorDecor>) => {
    const redo: LayoutOp[] = [];
    const undo: LayoutOp[] = [];
    for (const id of selected) {
      const row = findRow(id);
      if (!row) continue;
      const isT = "label" in row;
      const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => isT || !["label", "code", "seatsOverride", "shape"].includes(k)));
      redo.push({ type: "update", c: isT ? "tables" : "floorDecor", id, patch: clean });
      undo.push({ type: "update", c: isT ? "tables" : "floorDecor", id, patch: inverse(row, clean as never) });
    }
    void pushStep(redo, undo, "w" in patch || "h" in patch || "x" in patch || "y" in patch || "rotation" in patch);
  };

  const codePrefix = useMemo(() => {
    const m = data.allTables[0]?.code.match(/^[A-Z]+/);
    return m ? m[0] : "T";
  }, [data.allTables]);

  const freeSpot = (w: number, h: number, z: Zone, taken: { x: number; y: number; w: number; h: number; rotation: number }[]) => {
    const cx = z.width / 2;
    const cy = z.height / 2;
    for (let r = 0; r < Math.max(z.width, z.height); r += 40)
      for (let a = 0; a < 360; a += r ? Math.max(10, 3600 / r) : 360) {
        const x = Math.round((cx + r * Math.cos((a * Math.PI) / 180)) / 10) * 10;
        const y = Math.round((cy + r * Math.sin((a * Math.PI) / 180)) / 10) * 10;
        if (x - w / 2 < 20 || y - h / 2 < 20 || x + w / 2 > z.width - 20 || y + h / 2 > z.height - 20) continue;
        const me = { x, y, w: w + 80, h: h + 80, rotation: 0 };
        if (!taken.some((o) => overlapping(me, o))) return { x, y };
      }
    return { x: cx, y: cy };
  };

  const newTableRow = (shape: TableShape, at: { x: number; y: number }, size = DEFAULT_SIZE[shape], used: string[] = []): DiningTable => {
    const all = [...data.allTables, ...used.map((l) => ({ label: l }) as DiningTable)];
    const label = nextLabel(all as never, "");
    let code = `${codePrefix}${label.padStart(2, "0")}`;
    while (data.allTables.some((x) => x.code === code)) code += "A";
    const ts = nowIso();
    return {
      id: uuid(), restaurantId: db.restaurantId, createdAt: ts, updatedAt: ts, branchId: zone!.branchId, zoneId: zone!.id, label, code, shape, x: at.x, y: at.y, w: size.w, h: size.h, rotation: 0,
      seatsOverride: null, status: "free", statusSince: null, active: true,
    };
  };

  const addTable = (shape: TableShape) => {
    if (!zone) return;
    const size = DEFAULT_SIZE[shape];
    const row = newTableRow(shape, freeSpot(size.w, size.h, zone, [...zoneTables, ...zoneDecor]));
    void pushStep([{ type: "insert", c: "tables", row }], [{ type: "remove", c: "tables", id: row.id }]).then(() => {
      setSelected([row.id]);
      setTab("item");
    });
  };

  const addDecor = (kind: DecorKind) => {
    if (!zone) return;
    const size = DECOR_DEFAULT[kind];
    const ts = nowIso();
    const row: FloorDecor = { id: uuid(), restaurantId: db.restaurantId, createdAt: ts, updatedAt: ts, zoneId: zone.id, kind, ...freeSpot(size.w, size.h, zone, [...zoneTables, ...zoneDecor]), ...size, rotation: 0 };
    void pushStep([{ type: "insert", c: "floorDecor", row }], [{ type: "remove", c: "floorDecor", id: row.id }]).then(() => {
      setSelected([row.id]);
      setTab("item");
    });
  };

  const duplicate = () => {
    const redo: LayoutOp[] = [];
    const undo: LayoutOp[] = [];
    const ids: string[] = [];
    const used: string[] = [];
    for (const id of selected) {
      const row = findRow(id);
      if (!row || !zone) continue;
      const at = { x: Math.min(zone.width - row.w / 2, row.x + 40), y: Math.min(zone.height - row.h / 2, row.y + 40) };
      if ("label" in row) {
        const copy = { ...newTableRow(row.shape, at, { w: row.w, h: row.h }, used), rotation: row.rotation, seatsOverride: row.seatsOverride };
        used.push(copy.label);
        redo.push({ type: "insert", c: "tables", row: copy });
        undo.push({ type: "remove", c: "tables", id: copy.id });
        ids.push(copy.id);
      } else {
        const ts = nowIso();
        const copy: FloorDecor = { ...row, ...at, id: uuid(), createdAt: ts, updatedAt: ts };
        redo.push({ type: "insert", c: "floorDecor", row: copy });
        undo.push({ type: "remove", c: "floorDecor", id: copy.id });
        ids.push(copy.id);
      }
    }
    if (redo.length) void pushStep(redo, undo).then(() => setSelected(ids));
  };

  const removeSelected = () => {
    const busy = selected.filter((id) => data.view.tables.get(id)?.check);
    if (busy.length) {
      toast({ title: f("toast.busy"), tone: "error" });
      return;
    }
    const redo: LayoutOp[] = [];
    const undo: LayoutOp[] = [];
    for (const id of selected) {
      const row = findRow(id);
      if (!row) continue;
      const c = "label" in row ? "tables" : "floorDecor";
      redo.push({ type: "remove", c, id });
      undo.push({ type: "insert", c, row });
    }
    setSelected([]);
    void pushStep(redo, undo, true);
  };

  const rotateSelected = () => {
    const redo: LayoutOp[] = [];
    const undo: LayoutOp[] = [];
    for (const id of selected) {
      const row = findRow(id);
      if (!row) continue;
      const c = "label" in row ? "tables" : "floorDecor";
      redo.push({ type: "update", c, id, patch: { rotation: (row.rotation + 45) % 360 } });
      undo.push({ type: "update", c, id, patch: { rotation: row.rotation } });
    }
    void pushStep(redo, undo, true);
  };

  const setShape = (s: TableShape) => {
    const row = findRow(selected[0]);
    if (!row || !("label" in row)) return;
    const next = changeShape(row, s);
    patchSelected({ shape: next.shape, w: next.w, h: next.h });
  };

  const align = (k: "left" | "cx" | "right" | "top" | "cy" | "bottom" | "dh" | "dv") => {
    const rows = selected.map(findRow).filter(Boolean) as (DiningTable | FloorDecor)[];
    if (rows.length < 2) return;
    const boxes = rows.map((r) => ({ r, b: bbox("kind" in r ? { ...r, shape: r.kind } : r) }));
    const U = { x1: Math.min(...boxes.map((x) => x.b.x1)), y1: Math.min(...boxes.map((x) => x.b.y1)), x2: Math.max(...boxes.map((x) => x.b.x2)), y2: Math.max(...boxes.map((x) => x.b.y2)) };
    const target = new Map<string, { x: number; y: number }>();
    if (k === "dh" || k === "dv") {
      const axis = k === "dh" ? "x" : "y";
      const sorted = [...boxes].sort((a, b) => a.r[axis] - b.r[axis]);
      const first = sorted[0].r[axis];
      const last = sorted[sorted.length - 1].r[axis];
      sorted.forEach((x, i) => target.set(x.r.id, { x: x.r.x, y: x.r.y, [axis]: Math.round(first + ((last - first) * i) / (sorted.length - 1)) }));
    } else
      for (const { r, b } of boxes) {
        const hw = (b.x2 - b.x1) / 2;
        const hh = (b.y2 - b.y1) / 2;
        const x = k === "left" ? U.x1 + hw : k === "right" ? U.x2 - hw : k === "cx" ? (U.x1 + U.x2) / 2 : r.x;
        const y = k === "top" ? U.y1 + hh : k === "bottom" ? U.y2 - hh : k === "cy" ? (U.y1 + U.y2) / 2 : r.y;
        target.set(r.id, { x: Math.round(x), y: Math.round(y) });
      }
    onCommit([...target].map(([id, p]) => ({ c: data.allTables.some((x) => x.id === id) ? "tables" : "floorDecor", id, patch: p })));
  };

  const patchZone = (patch: Partial<Zone>) => {
    if (!zone) return;
    void pushStep([{ type: "update", c: "zones", id: zone.id, patch }], [{ type: "update", c: "zones", id: zone.id, patch: inverse(zone, patch) }]);
  };

  const addZone = () => {
    const ts = nowIso();
    const n = data.zones.length + 1;
    const row: Zone = { id: uuid(), restaurantId: db.restaurantId, createdAt: ts, updatedAt: ts, branchId: zone?.branchId ?? data.branch?.id ?? "", name: { ar: `${f("design.newZoneName")} ${n}`, en: `New area ${n}` }, width: 1200, height: 800, sort: Math.max(0, ...data.zones.map((z) => z.sort)) + 1 };
    if (!row.branchId) return;
    void pushStep([{ type: "insert", c: "zones", row }], [{ type: "remove", c: "zones", id: row.id }]).then(() => {
      setZoneId(row.id);
      setTab("zone");
    });
  };

  const deleteZone = () => {
    if (!zone) return;
    if (zoneTables.some((x) => data.view.tables.get(x.id)?.check)) return void toast({ title: f("design.zoneHasChecks"), tone: "error" });
    if (!window.confirm(f("design.deleteZoneConfirm"))) return;
    const redo: LayoutOp[] = [...zoneDecor.map((d) => ({ type: "remove", c: "floorDecor", id: d.id }) as LayoutOp), ...zoneTables.map((x) => ({ type: "remove", c: "tables", id: x.id }) as LayoutOp), { type: "remove", c: "zones", id: zone.id }];
    const undo: LayoutOp[] = [{ type: "insert", c: "zones", row: zone }, ...zoneTables.map((row) => ({ type: "insert", c: "tables", row }) as LayoutOp), ...zoneDecor.map((row) => ({ type: "insert", c: "floorDecor", row }) as LayoutOp)];
    setZoneId(data.zones.find((z) => z.id !== zone.id)?.id ?? null);
    void pushStep(redo, undo);
  };

  const setBackground = (bg: ZoneBackground | null) => patchZone({ background: bg });

  const upload = async (file: File) => {
    if (!zone) return;
    setUploading(true);
    try {
      const d = await loadDrawing(file);
      setBackground(initialBackground(d, zone.width));
      setSuggestions(null);
    } catch (e) {
      const m = (e as Error).message;
      toast({ title: m === "too_big" ? f("draw.tooBig") : m.startsWith("pdf") ? f("draw.pdfFailed") : f("toast.error"), tone: "error" });
    } finally {
      setUploading(false);
    }
  };

  const loadDemoPlan = () => {
    if (!zone) return;
    setBackground({ ...initialBackground({ src: demoPlanSvg(), pxW: 1000, pxH: 660, fileName: "sample-plan.svg" }, zone.width), cmPerPx: zone.width / 1000 });
  };

  const detect = async () => {
    const bg = zone?.background;
    if (!bg) return;
    setDetecting(true);
    try {
      const found = await suggestFromDrawing(bg);
      // drop suggestions sitting on an existing table
      setSuggestions(found.filter((s) => !zoneTables.some((x) => overlapping({ ...s, rotation: 0 }, x))).map((s) => ({ id: s.id, shape: s.shape, x: Math.round(s.x), y: Math.round(s.y), w: s.w, h: s.h })));
    } catch {
      toast({ title: f("toast.error"), tone: "error" });
    } finally {
      setDetecting(false);
    }
  };

  const acceptSuggestions = (ids: string[]) => {
    if (!suggestions) return;
    const picked = suggestions.filter((s) => ids.includes(s.id));
    const used: string[] = [];
    const rows = picked.map((s) => {
      const w = s.shape === "square" || s.shape === "round" ? Math.max(s.w, s.h) : s.w;
      const h = s.shape === "square" || s.shape === "round" ? Math.max(s.w, s.h) : s.h;
      const row = newTableRow(s.shape, { x: s.x, y: s.y }, { w, h }, used);
      used.push(row.label);
      return row;
    });
    void pushStep(
      rows.map((row) => ({ type: "insert", c: "tables", row })),
      rows.map((row) => ({ type: "remove", c: "tables", id: row.id })),
    );
    const left = suggestions.filter((s) => !ids.includes(s.id));
    setSuggestions(left.length ? left : null);
  };

  /* ───────────── layouts: templates & event mode ───────────── */

  const branchTables = useMemo(() => data.allTables.filter((x) => data.zones.some((z) => z.id === x.zoneId)), [data.allTables, data.zones]);
  const applyTemplate = (tpl: FloorTemplate) => {
    if (data.checks.some((ch) => ch.tableIds.length)) {
      const moving = new Set(patchesFor(branchTables, tpl).filter((p) => "x" in p.patch || "y" in p.patch || p.patch.active === false).map((p) => p.id));
      if (data.checks.some((ch) => ch.tableIds.some((id) => moving.has(id)))) return void toast({ title: f("toast.busy"), tone: "error" });
    }
    const patches = patchesFor(branchTables, tpl);
    const redo: LayoutOp[] = patches.map((p) => ({ type: "update", c: "tables", id: p.id, patch: p.patch }));
    const undo: LayoutOp[] = patches.map((p) => ({ type: "update", c: "tables", id: p.id, patch: inverse(branchTables.find((x) => x.id === p.id)!, p.patch as never) }));
    void history.push({ redo, undo }).then(() => {
      void db.update("floorTemplates", tpl.id, { appliedAt: nowIso() });
      toast({ title: c("today.applied", { n: loc(tpl.name) }), tone: "success", action: { label: c("undo"), onClick: () => void history.undo() } });
    });
  };
  const todayTpl = useMemo(() => {
    const t = templateForDate(cmd.rows.templates, new Date());
    return t && !tplMatches(branchTables, t) ? t : null;
  }, [cmd.rows.templates, branchTables]);

  const makeBanquet = (guests: number) => {
    if (!zone) return;
    if (zoneTables.some((x) => data.view.tables.get(x.id)?.check)) return void toast({ title: f("design.zoneHasChecks"), tone: "error" });
    const spots = banquetRows({ zone: { width: zone.width, height: zone.height }, guests });
    const used: string[] = [];
    const rows = spots.map((sp) => {
      const r = newTableRow("rect", { x: sp.x, y: sp.y }, { w: sp.w, h: sp.h }, used);
      used.push(r.label);
      return r;
    });
    const redo: LayoutOp[] = [...zoneTables.map((x) => ({ type: "update", c: "tables", id: x.id, patch: { active: false } }) as LayoutOp), ...rows.map((row) => ({ type: "insert", c: "tables", row }) as LayoutOp)];
    const undo: LayoutOp[] = [...rows.map((row) => ({ type: "remove", c: "tables", id: row.id }) as LayoutOp), ...zoneTables.map((x) => ({ type: "update", c: "tables", id: x.id, patch: { active: true } }) as LayoutOp)];
    void history.push({ redo, undo }).then(() => toast({ title: c("lay.banquetDone", { n: rows.length, g: guests }), tone: "success", action: { label: c("undo"), onClick: () => void history.undo() } }));
  };

  /* ───────────── quick actions (long-press / right-click) ───────────── */

  const label = (id: string) => data.view.tables.get(id)?.table.label ?? "";
  const seatQuick = (id: string, guests: number) => {
    const tv = data.view.tables.get(id);
    if (!tv) return;
    const tableIds = tv.group && !tv.group.physical ? tv.group.tableIds : [id];
    const waiterId = cmd.intel.get(id)?.assignedWaiterId ?? tv.waiter?.id ?? null;
    void live.run(c("done.seat", { t: tableIds.map(label).join(" + ") }), () => seatU(db, { tableIds, guests, waiterId }));
  };
  const menuTv = menu ? data.view.tables.get(menu.id) ?? null : null;
  const menuActions = useMemo((): QuickAction[] => {
    if (!menuTv) return [];
    const tv = menuTv;
    const id = tv.table.id;
    const t = tv.table.label;
    const check = tv.check;
    const intel = cmd.intel.get(id);
    const can = session.can;
    const out: QuickAction[] = [];
    if (check) {
      if (intel?.progress.nextCourse != null && can("floor.manage"))
        out.push({ key: "fire", icon: <Flame />, label: c("fire", { n: intel.progress.nextCourse }), tone: "primary", onClick: () => void live.run(c("fired", { n: intel.progress.nextCourse!, t }), () => fireCourseU(db, cmd.items.filter((i) => data.orders.some((o) => o.id === i.orderId && o.checkId === check.id)), intel.progress.nextCourse!)) });
      if (check.status === "open") out.push({ key: "bill", icon: <ReceiptText />, label: f("sheet.requestBill"), tone: "bill", disabled: !can("floor.manage"), onClick: () => void live.run(c("done.bill", { t }), () => billU(db, check)) });
      else out.push({ key: "reopen", icon: <ReceiptText />, label: f("sheet.backToOpen"), disabled: !can("floor.manage"), onClick: () => void live.run(c("done.reopen", { t }), () => reopenU(db, check)) });
      if (can("payments.take") && check.status === "bill_requested") out.push({ key: "paid", icon: <Wallet />, label: f("sheet.markPaid"), tone: "ok", onClick: () => void markPaid(db, check).then(() => toast({ title: f("toast.paid"), tone: "success" })) });
      if (can("pos.use")) out.push({ key: "pos", icon: <ShoppingBag />, label: f("sheet.toPos"), onClick: () => nav(`/pos?table=${id}&check=${check.id}`) });
      out.push({ key: "transfer", icon: <ArrowLeftRight />, label: f("sheet.transfer"), disabled: !can("orders.transfer"), onClick: () => setPick({ kind: "transfer", from: id }) });
      out.push({ key: "waiter", icon: <UserRoundCog />, label: c("menu.waiter"), hint: tv.waiter?.name.split(" ")[0], disabled: !can("floor.manage"), onClick: () => setWaiterFor(id) });
    } else if (tv.state === "dirty") {
      out.push({ key: "ready", icon: <Sparkles />, label: c("menu.ready"), tone: "ok", disabled: !can("floor.manage"), onClick: () => void live.run(c("done.clean", { t }), () => cleanU(db, [id])) });
    } else if (tv.state === "blocked") {
      out.push({ key: "unblock", icon: <LockOpen />, label: f("sheet.unblock"), disabled: !can("floor.manage") || !!data.zones.find((z) => z.id === tv.table.zoneId)?.closed, onClick: () => void live.run(c("done.unblock", { t }), () => blockU(db, tv.table, false)) });
    } else {
      if (tv.next && tv.state === "reserved") out.push({ key: "seatres", icon: <CalendarClock />, label: `${f("sheet.seatNow")} · ${tv.next.name}`, tone: "primary", disabled: !can("floor.manage"), onClick: () => void live.run(c("done.seat", { t }), () => seatU(db, { tableIds: tv.next!.tableIds.length ? tv.next!.tableIds : [id], guests: tv.next!.party, reservationId: tv.next!.id, customerId: tv.next!.customerId, waiterId: intel?.assignedWaiterId ?? null })) });
      out.push({ key: "dirty", icon: <Sparkles />, label: c("menu.dirty"), disabled: !can("floor.manage"), onClick: () => void live.run(c("done.dirty", { t }), () => dirtyU(db, [id])) });
      out.push({ key: "block", icon: <Lock />, label: f("sheet.block"), disabled: !can("floor.manage"), onClick: () => void live.run(c("done.block", { t }), () => blockU(db, tv.table, true)) });
    }
    out.push({ key: "multi", icon: <Combine />, label: c("menu.multi"), onClick: () => (setMulti(true), setSelected([id])) });
    out.push({ key: "details", icon: <Eye />, label: c("menu.details"), onClick: () => (setSelected([id]), setSheetId(id)) });
    return out;
  }, [menuTv, cmd, session, c, f, live, db, data.orders, data.zones, nav, toast]);
  const menuChips =
    menuTv && !menuTv.check && menuTv.state !== "blocked" && menuTv.state !== "dirty" && session.can("floor.manage") ? (
      <div className="flex flex-wrap gap-1.5">
        {[2, 3, 4, 5, 6, 8].filter((n) => n <= Math.max(menuTv.capacity + 2, 4)).map((n) => (
          <button key={n} type="button" onClick={() => (setMenu(null), seatQuick(menuTv.table.id, n))} className={cn("num h-11 min-w-11 rounded-xl border px-2 text-[15px] font-bold transition-colors hover:border-primary hover:bg-primary-soft", n > menuTv.capacity ? "border-dashed border-line-strong text-muted" : "border-line bg-surface")}>
            <UsersRound className="me-0.5 inline size-3.5 opacity-60" />
            {n}
          </button>
        ))}
      </div>
    ) : null;

  /* ───────────── hotkeys ───────────── */
  const nudge = (dx: number, dy: number) => {
    if (mode !== "design" || !selected.length) return;
    onCommit(selected.map((id) => findRow(id)).filter(Boolean).map((r) => ({ c: "label" in r! ? "tables" : "floorDecor", id: r!.id, patch: { x: r!.x + dx, y: r!.y + dy } })) as LayoutPatch[]);
  };
  useHotkeys(
    {
      "mod+z": () => (mode !== "live" ? void history.undo() : void live.undo()),
      "1": () => mode === "live" && page !== "reports" && setFilter("all"),
      "2": () => mode === "live" && page !== "reports" && setFilter("mine"),
      "3": () => mode === "live" && page !== "reports" && setFilter("attention"),
      h: () => mode === "live" && setHeat((x) => HEATS[(HEATS.indexOf(x) + 1) % HEATS.length]),
      s: () => mode === "live" && setShowSections((v) => !v),
      "mod+shift+z": () => mode !== "live" && void history.redo(),
      "mod+y": () => mode !== "live" && void history.redo(),
      delete: () => mode === "design" && removeSelected(),
      backspace: () => mode === "design" && removeSelected(),
      "mod+d": (e) => {
        if (mode !== "design") return;
        e.preventDefault();
        duplicate();
      },
      r: () => mode === "design" && selected.length && rotateSelected(),
      arrowleft: (e) => nudge(e.shiftKey ? -50 : -10, 0),
      arrowright: (e) => nudge(e.shiftKey ? 50 : 10, 0),
      arrowup: (e) => nudge(0, e.shiftKey ? -50 : -10),
      arrowdown: (e) => nudge(0, e.shiftKey ? 50 : 10),
      escape: () => {
        setMenu(null);
        setSelected([]);
        setMulti(false);
        setPick(null);
        setCalibrating(false);
      },
    },
    { descriptions: { "mod+z": { ar: "تراجع عن آخر حركة", en: "Undo last action" }, r: { ar: "لف الترابيزة", en: "Rotate table" }, "1": { ar: "اعرض كل الترابيزات", en: "Show all tables" }, "2": { ar: "قسمي بس", en: "My section only" }, "3": { ar: "المحتاج انتباه بس", en: "Needs attention only" }, h: { ar: "غيّر التلوين (حالة/صرف/قعدة/أفراد)", en: "Cycle colouring" }, s: { ar: "اظهر/اخفي الأقسام", en: "Toggle sections" } } },
  );

  /* ───────────── render ───────────── */

  const counts = useMemo(() => {
    const c = Object.fromEntries(FLOOR_STATES.map((s) => [s, 0])) as Record<FloorState, number>;
    for (const tv of data.view.tables.values()) if (!zone || tv.table.zoneId === zone.id) c[tv.state]++;
    return c;
  }, [data.view, zone]);

  const sheetTv = sheetId ? data.view.tables.get(sheetId) ?? null : null;
  const selection = selected.map(findRow).filter(Boolean) as (DiningTable | FloorDecor)[];
  const capacityOf = (id: string) => data.view.tables.get(id)?.capacity ?? 0;

  if (data.loading && !data.tables.length)
    return (
      <div className="space-y-4">
        <Skeleton className="h-12 w-60" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-[60dvh] w-full" />
      </div>
    );

  const modeOptions = [
    { value: "live" as const, label: f("floor.live"), icon: <Radio /> },
    ...(canArrange ? [{ value: "arrange" as const, label: f("floor.arrange"), icon: <Move /> }] : []),
    ...(canDesign ? [{ value: "design" as const, label: f("floor.design"), icon: <PencilRuler /> }] : []),
    ...(canArrange && !embedded ? [{ value: "sections" as const, label: c("mode.sections"), icon: <UsersRound /> }] : []),
    ...(canArrange && !embedded ? [{ value: "reports" as const, label: c("mode.reports"), icon: <BarChart3 /> }] : []),
  ];
  const me = session.staff?.id ?? null;
  const dimmed = new Set<string>();
  if (filter !== "all" && page === "live") for (const tv of data.view.tables.values()) if (!matchesFilter(filter, tv, cmd.intel.get(tv.table.id), me)) dimmed.add(tv.table.id);
  const overlay = showSections || page === "sections" ? cmd.rows.sections.map((sec) => ({ id: sec.id, color: sec.color, name: loc(sec.name), tableIds: sec.tableIds, active: sec.id === activeSection })) : undefined;
  const sideRail = page === "design" || page === "sections" || (page === "live" && !hideRail);
  const liveToolbar =
    page === "live" ? (
      <div className="flex items-center gap-2 overflow-x-auto border-b border-line px-2 py-2 no-scrollbar sm:flex-wrap sm:px-3">
        <Segmented
          size="sm"
          className="shrink-0"
          label={c("filter.label")}
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: c("filter.all") },
            ...(me ? [{ value: "mine" as const, label: c("filter.mine") }] : []),
            { value: "attention", label: `${c("filter.attention")}${cmd.attentionCount ? ` ${cmd.attentionCount}` : ""}` },
          ]}
        />
        <Segmented
          size="sm"
          className="shrink-0"
          label={c("view.label")}
          value={heat}
          onChange={setHeat}
          options={HEATS.map((h) => ({ value: h, label: c(`view.${h}`) }))}
        />
        <button type="button" onClick={() => setShowSections((v) => !v)} aria-pressed={showSections} className={cn("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[13px] font-semibold transition-colors", showSections ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink-2 hover:border-line-strong")}>
          <UsersRound className="size-4" /> {c("view.sections")}
        </button>
        {heat !== "status" ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-semibold text-muted">
            {c("heat.low")}
            <span className="fl-heat-legend h-2.5 w-20 rounded-full" />
            {c("heat.high")}
          </span>
        ) : null}
        {!hideRail ? (
          <Button size="sm" variant="secondary" className="ms-auto shrink-0 xl:hidden" icon={<PanelRightOpen />} onClick={() => setRailOpen(true)}>
            {c("rail.attention")}
            {cmd.attentionCount ? ` · ${cmd.attentionCount}` : ""}
          </Button>
        ) : null}
      </div>
    ) : null;

  const legend = (
    <div className={cn("fl-root flex gap-1.5", isMobile ? "overflow-x-auto pb-1 no-scrollbar" : "flex-wrap")}>
      {FLOOR_STATES.map((s) => {
        const Icon = STATE_ICON[s];
        return (
          <span key={s} className={cn("inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface/90 ps-1 pe-2.5 text-[12.5px] font-semibold shadow-sf-sm backdrop-blur", `fl-st-${s}`, !counts[s] && "opacity-55")}>
            <span className="fl-swatch grid size-6 place-items-center rounded-full">
              <Icon className="size-3.5" strokeWidth={2.6} />
            </span>
            <span className="text-ink-2">{f(`state.${s}`)}</span>
            <span className="num fl-text">{counts[s]}</span>
          </span>
        );
      })}
    </div>
  );

  return (
    <div className="fl-root space-y-4">
      {embedded ? (modeOptions.length > 1 ? <Segmented block={isMobile} label={f("floor.mode")} value={mode} onChange={setMode} options={modeOptions} /> : null) : <PageHeader
        icon={<LayoutGrid />}
        title={f("floor.title")}
        subtitle={
          <span className="inline-flex items-center gap-2">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-ok opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex size-2 rounded-full bg-ok" />
            </span>
            {data.branch ? loc(data.branch.name) : ""} · {L("بيتحدّث لحظة بلحظة", "Updating live")}
          </span>
        }
        actions={!isMobile && modeOptions.length > 1 ? <Segmented label={f("floor.mode")} value={mode} onChange={setMode} options={modeOptions} /> : null}
      />}
      {!embedded && isMobile && modeOptions.length > 1 ? <Segmented block label={f("floor.mode")} value={mode} onChange={setMode} options={modeOptions} /> : null}

      {page === "reports" ? <FloorReports data={data} fmtMoney={fmtMoney} fmtElapsed={fmtElapsed} /> : null}
      {(page === "live" || page === "arrange") && !hideRail ? <FloorStats data={data} fmtElapsed={fmtElapsed} freeing={[...cmd.intel.entries()].filter(([id, x]) => x.freeAt != null && x.freeIn <= 15 && data.view.tables.get(id)?.check?.tableIds[0] === id).length} /> : null}
      {page === "live" && todayTpl && canDesign ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-brass/40 bg-brass-soft/40 px-4 py-2.5">
          <LayoutTemplate className="size-5 shrink-0 text-brass" />
          <span className="min-w-0 flex-1 text-[14px] font-semibold">{c("today.plan", { n: loc(todayTpl.name) })}</span>
          <Button size="sm" variant="brass" onClick={() => applyTemplate(todayTpl)}>
            {c("today.apply")}
          </Button>
        </div>
      ) : null}

      {page === "reports" ? null : !zone ? (
        <EmptyState icon={<LayoutGrid />} title={f("floor.noZones")} action={canDesign ? <Button onClick={addZone}>{f("design.addZone")}</Button> : undefined} />
      ) : (
        <div className={cn("grid gap-4", mode === "design" && "xl:grid-cols-[minmax(0,1fr)_22rem]", sideRail && mode !== "design" && "xl:grid-cols-[minmax(0,1fr)_21rem]")}>
          <Card className="overflow-hidden p-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-2 sm:px-3">
              <Tabs
                label={f("floor.zones")}
                value={zone.id}
                onChange={(id) => setZoneId(id)}
                className="min-w-0 flex-1 border-b-0"
                items={data.zones.map((z) => ({ value: z.id, label: `${loc(z.name)}${z.closed ? ` · ${c("lay.closedTag")}` : ""}`, count: data.tables.filter((x) => x.zoneId === z.id && ["occupied", "long", "bill"].includes(data.view.tables.get(x.id)?.state ?? "")).length || undefined }))}
              />
              {zone && zoneKindOf(zone) !== "indoor" ? <span className="hidden rounded-full bg-surface-3 px-2.5 py-1 text-[12px] font-semibold text-muted sm:inline">{c(`kind.${zoneKindOf(zone)}`)}</span> : null}
              {mode === "design" ? (
                <div className="py-1.5">
                  <DesignToolbar onAddTable={addTable} onAddDecor={addDecor} onUndo={() => void history.undo()} onRedo={() => void history.redo()} canUndo={history.canUndo} canRedo={history.canRedo} snap={snap} onSnap={setSnap} />
                </div>
              ) : null}
            </div>
            {liveToolbar}
            <div className={cn("relative bg-bg-deep/40", "h-[62dvh] min-h-[380px] md:h-[calc(100dvh-21.5rem)] md:min-h-[420px]", page === "live" && "md:h-[calc(100dvh-24.5rem)]", mode === "design" && "md:h-[calc(100dvh-16.5rem)]")}>
              {zoneTables.length || zoneDecor.length || zone.background ? (
                <FloorCanvas
                  zone={zone}
                  tables={zoneTables}
                  decor={zoneDecor}
                  links={data.links}
                  views={data.view.tables}
                  mode={mode}
                  selected={selected}
                  onSelect={(ids) => {
                    setSelected(ids);
                    if (mode === "design") setTab("item");
                  }}
                  onTableTap={onTableTap}
                  onTableMenu={(id, at) => setMenu({ id, at })}
                  intel={cmd.intel}
                  heat={page === "live" && heat !== "status" ? heat : null}
                  sectionsOverlay={overlay}
                  dimmed={dimmed}
                  highlight={highlight}
                  onEmptyTap={() => {
                    if (mode !== "design") {
                      setSelected([]);
                      setMulti(false);
                    }
                  }}
                  onCommit={onCommit}
                  baseEdges={data.view.edges}
                  background={zone.background ?? null}
                  onBackgroundMove={(x, y) => zone.background && setBackground({ ...zone.background, x, y })}
                  calibrating={calibrating}
                  onCalibrated={(a, b) => {
                    setCalibrating(false);
                    setCalibLine(Math.hypot(b.x - a.x, b.y - a.y));
                  }}
                  suggestions={mode === "design" ? suggestions ?? undefined : undefined}
                  onSuggestion={(id) => acceptSuggestions([id])}
                  snap={snap}
                  fitSignal={fitSignal}
                  picking={!!pick || (page === "sections" && !!activeSection)}
                  fmtMoney={fmtMoney}
                  fmtElapsed={fmtElapsed}
                  fmtTime={fmtTime}
                  label={(k) => f(k === "fit" ? "floor.fit" : k === "zoomIn" ? "floor.zoomIn" : "floor.zoomOut")}
                  ariaLabel={`${f("floor.title")} — ${loc(zone.name)}`}
                >
                  {!isMobile && mode !== "design" ? legend : null}
                </FloorCanvas>
              ) : (
                <EmptyState className="absolute inset-0 m-auto h-fit" icon={<LayoutGrid />} title={f("floor.empty")} body={f("floor.emptyBody")} action={canDesign && mode !== "design" ? <Button icon={<PencilRuler />} onClick={() => setMode("design")}>{f("floor.design")}</Button> : undefined} />
              )}

              <AnimatePresence>
                {pick ? (
                  <Banner key="pick" reduced={reduced}>
                    <MousePointerClick className="size-5 shrink-0 text-brass" />
                    <span className="min-w-0 flex-1 text-[14px] font-semibold">{pick.kind === "merge" ? f("sheet.pickTables") : f("sheet.pickTable")}</span>
                    <Button size="sm" variant="ghost" icon={<X />} onClick={() => setPick(null)}>
                      {f("multi.clear")}
                    </Button>
                  </Banner>
                ) : multi && mode !== "design" ? (
                  <Banner key="multi" reduced={reduced}>
                    <Combine className="size-5 shrink-0 text-brass" />
                    <span className="min-w-0 flex-1 text-[14px] font-semibold">{selected.length ? f("multi.selected", { n: selected.length }) : f("multi.hint")}</span>
                    <Button size="sm" variant="brass" disabled={selected.length < 2 || !canArrange} onClick={mergeSelected}>
                      {f("multi.merge")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => (setSelected([]), setMulti(false))}>
                      {f("multi.clear")}
                    </Button>
                  </Banner>
                ) : calibrating ? (
                  <Banner key="cal" reduced={reduced}>
                    <PencilRuler className="size-5 shrink-0 text-primary" />
                    <span className="min-w-0 flex-1 text-[14px] font-semibold">{f("draw.calibrateHint")}</span>
                    <Button size="sm" variant="ghost" icon={<X />} onClick={() => setCalibrating(false)}>
                      {f("design.cancel")}
                    </Button>
                  </Banner>
                ) : null}
              </AnimatePresence>
            </div>
            {mode === "design" ? <p className="border-t border-line px-4 py-2 text-[12.5px] text-muted">{f("design.hint")}</p> : null}
          </Card>

          {page === "live" && !hideRail ? (
            <Card className="hidden overflow-hidden p-0 xl:flex xl:max-h-[calc(100dvh-10rem)] xl:flex-col">
              <CommandRail view={data.view} cmd={cmd} onOpen={(id) => (setSelected([id]), setSheetId(id))} fmtMoney={fmtMoney} fmtElapsed={fmtElapsed} />
            </Card>
          ) : null}
          {page === "sections" ? (
            <Card className="flex flex-col overflow-hidden p-0 xl:max-h-[calc(100dvh-10rem)]">
              <SectionsPanel view={data.view} cmd={cmd} rows={cmd.rows} zones={data.zones} active={activeSection} onActive={setActiveSection} canEdit={canDesign} run={live.run} />
            </Card>
          ) : null}
          {mode === "design" ? (
            <div className="space-y-4 xl:max-h-[calc(100dvh-10rem)] xl:overflow-y-auto xl:thin-scrollbar">
            <Card className="overflow-hidden p-0">
              <Inspector
                tab={tab}
                onTab={setTab}
                selection={selection}
                capacityOf={capacityOf}
                onPatch={patchSelected}
                onShape={setShape}
                onRotate={rotateSelected}
                onDuplicate={duplicate}
                onDelete={removeSelected}
                onAlign={align}
                zone={zone}
                onZonePatch={patchZone}
                onAddZone={addZone}
                onDeleteZone={deleteZone}
                background={zone.background ?? null}
                onUpload={(file) => void upload(file)}
                uploading={uploading}
                onBackground={setBackground}
                calibrating={calibrating}
                onCalibrate={() => {
                  setCalibLine(null);
                  setCalibrating((v) => !v);
                }}
                calibLineCm={calibLine}
                onApplyScale={(m) => {
                  if (zone.background && calibLine) setBackground(calibrate(zone.background, calibLine, m));
                  setCalibLine(null);
                }}
                onFitZone={() => {
                  const bg = zone.background;
                  if (bg) patchZone({ width: Math.max(200, Math.round((bg.pxW * bg.cmPerPx + bg.x) / 10) * 10), height: Math.max(200, Math.round((bg.pxH * bg.cmPerPx + bg.y) / 10) * 10) });
                  setTimeout(() => setFitSignal((n) => n + 1), 200);
                }}
                onDetect={() => void detect()}
                detecting={detecting}
                suggestions={suggestions ? suggestions.length : null}
                onAcceptAll={() => suggestions && acceptSuggestions(suggestions.map((s) => s.id))}
                onDiscard={() => setSuggestions(null)}
                onDemoPlan={loadDemoPlan}
              />
            </Card>
            <Card className="overflow-hidden p-0">
              <LayoutTools
                zone={zone}
                branchTables={branchTables}
                selectedTables={selection.filter((x): x is DiningTable => "label" in x)}
                templates={cmd.rows.templates}
                combos={cmd.rows.combos}
                labels={labels}
                capacityOf={capacityOf}
                onZonePatch={patchZone}
                onTablesPatch={(p) => patchSelected(p as never)}
                onApplyTemplate={applyTemplate}
                onBanquet={makeBanquet}
                run={live.run}
                canEdit={canDesign}
              />
            </Card>
            </div>
          ) : null}
        </div>
      )}

      {isMobile && page === "live" && zone ? legend : null}

      <Sheet open={railOpen} onClose={() => setRailOpen(false)} size="sm" title={c("att.title")}>
        <CommandRail view={data.view} cmd={cmd} onOpen={(id) => (setRailOpen(false), setSelected([id]), setSheetId(id))} fmtMoney={fmtMoney} fmtElapsed={fmtElapsed} compact />
      </Sheet>

      <QuickMenu
        open={!!menu && !!menuTv}
        at={menu?.at ?? null}
        onClose={() => setMenu(null)}
        title={menuTv ? <span className="flex items-center gap-2">{c("menu.title", { t: menuTv.table.label })}</span> : ""}
        subtitle={menuTv ? `${f(`state.${menuTv.state}`)}${menuTv.check ? ` · ${menuTv.check.guests}/${menuTv.capacity}` : ` · ${f("sheet.capacity", { n: menuTv.capacity })}`}${cmd.intel.get(menuTv.table.id)?.freeAt != null && menuTv.check ? ` · ${c("freeIn", { n: cmd.intel.get(menuTv.table.id)!.freeIn })}` : ""}` : undefined}
        chips={menuChips}
        actions={menuActions}
      />

      <WaiterPicker
        open={!!waiterFor}
        onClose={() => setWaiterFor(null)}
        cmd={cmd}
        current={waiterFor ? data.view.tables.get(waiterFor)?.waiter?.id ?? null : null}
        onPick={(wid) => {
          const tv = waiterFor ? data.view.tables.get(waiterFor) : null;
          setWaiterFor(null);
          if (!tv?.check) return;
          const w = cmd.waiters.find((x) => x.id === wid);
          void live.run(c("done.waiter", { t: tv.table.label, w: w?.name ?? "—" }), () => waiterU(db, tv.check!, wid, tv.waiter?.id ?? null));
        }}
      />

      <TableSheet
        tv={sheetTv}
        zoneName={zone ? loc(data.zones.find((z) => z.id === sheetTv?.table.zoneId)?.name ?? zone.name) : ""}
        labels={labels}
        waiters={waiters}
        onClose={() => {
          setSheetId(null);
          setSelected([]);
        }}
        onPick={(kind) => {
          if (!sheetId) return;
          setPick({ kind, from: sheetId });
          setSheetId(null);
        }}
        fmtElapsed={fmtElapsed}
        fmtTime={fmtTime}
        intel={sheetId ? cmd.intel.get(sheetId) : undefined}
        hallCalls={sheetId ? cmd.rows.hallCalls.filter((x) => x.tableId === sheetId && (x.status === "open" || x.status === "ack")) : []}
        run={live.run}
      />
    </div>
  );
}

function Banner({ children, reduced }: { children: React.ReactNode; reduced: boolean }) {
  return (
    <motion.div
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: -12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: -12 }}
      transition={{ type: "spring", stiffness: 420, damping: 34 }}
      className="absolute inset-x-2.5 top-2.5 z-10 mx-auto flex max-w-xl items-center gap-2.5 rounded-2xl border border-line bg-surface/95 p-2 ps-3.5 shadow-sf-lg backdrop-blur-xl"
    >
      {children}
    </motion.div>
  );
}

/* ───────────── turn analytics strip ───────────── */

function FloorStats({ data, fmtElapsed, freeing }: { data: ReturnType<typeof useFloorData>; fmtElapsed: (m: number) => string; freeing: number }) {
  const f = useDict(floorDict);
  const c = useDict(cmdDict);
  const stats = useMemo(() => {
    const turns = turnStats(data.paidToday.filter((c) => c.closedAt).map((c) => ({ openedAt: toMin(c.openedAt), closedAt: toMin(c.closedAt!), guests: c.guests, tableCount: c.tableIds.length })));
    const tvs = [...data.view.tables.values()].filter((x) => x.state !== "blocked");
    const seats = tvs.reduce((s, x) => s + x.capacity, 0);
    const covers = data.checks.filter((c) => c.tableIds.length).reduce((s, c) => s + c.guests, 0);
    const busy = tvs.filter((x) => x.state === "occupied" || x.state === "long" || x.state === "bill").length;
    const soon = data.reservations.filter((r) => (r.status === "pending" || r.status === "confirmed") && Date.parse(r.startsAt) >= data.now - 15 * 60_000 && Date.parse(r.startsAt) <= data.now + 60 * 60_000);
    return { turns, seats, covers, busy, tables: tvs.length, soon, calls: data.calls.filter((c) => c.status === "open").length };
  }, [data]);
  const pct = stats.tables ? Math.round((stats.busy / stats.tables) * 100) : 0;
  return (
    <div className="-mx-4 flex gap-2.5 overflow-x-auto px-4 pb-1 no-scrollbar md:mx-0 md:px-0">
      <Kpi icon={<Hourglass />} label={f("kpi.turn")} value={stats.turns.avgTurn ? fmtElapsed(stats.turns.avgTurn) : "—"} sub={f("kpi.turnSub", { n: stats.turns.count })} tone="long" />
      <Kpi icon={<Users />} label={f("kpi.covers")} value={<AnimatedNumber value={stats.covers} />} sub={f("kpi.coversSub", { n: stats.seats })} tone="occupied" />
      <Kpi icon={<Gauge />} label={f("kpi.occupancy")} value={<span className="num">{pct}%</span>} sub={f("kpi.occupancySub", { busy: stats.busy, all: stats.tables })} tone="free" meter={pct} />
      <Kpi icon={<Sparkles />} label={c("fc.freeing")} value={<AnimatedNumber value={freeing} />} sub={c("fc.freeNow") + ` · ${[...data.view.tables.values()].filter((x) => x.state === "free").length}`} tone="occupied" />
      <Kpi icon={<CalendarClock />} label={f("kpi.arrivals")} value={<AnimatedNumber value={stats.soon.length} />} sub={stats.soon.length ? `${stats.soon.reduce((s, r) => s + r.party, 0)} · ${f("kpi.arrivalsSub")}` : f("kpi.arrivalsSub")} tone="reserved" />
      <Kpi icon={<BellRing className={cn(stats.calls && "animate-pulse")} />} label={f("kpi.calls")} value={<AnimatedNumber value={stats.calls} />} sub={stats.calls ? undefined : "—"} tone={stats.calls ? "reserved" : "blocked"} />
    </div>
  );
}

function Kpi({ icon, label, value, sub, tone, meter }: { icon: React.ReactNode; label: string; value: React.ReactNode; sub?: string; tone: FloorState; meter?: number }) {
  return (
    <div className={cn("relative flex min-w-[12rem] flex-1 shrink-0 items-center gap-3 overflow-hidden rounded-[18px] border border-line bg-surface px-3 py-2.5 shadow-sf-sm", `fl-st-${tone}`)}>
      <span className="fl-soft fl-text grid size-10 shrink-0 place-items-center rounded-xl [&_svg]:size-[18px]">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[12.5px] font-semibold text-muted">{label}</span>
          <span className="font-display text-[22px] font-semibold leading-none">{value}</span>
        </div>
        {sub ? <div className="mt-1 truncate text-[11.5px] text-faint">{sub}</div> : null}
      </div>
      {meter != null ? (
        <div className="absolute inset-x-0 bottom-0 h-1 bg-surface-3">
          <div className="fl-dot h-full rounded-e-full transition-[width] duration-700" style={{ width: `${meter}%` }} />
        </div>
      ) : null}
    </div>
  );
}

function WaiterPicker({ open, onClose, cmd, current, onPick }: { open: boolean; onClose: () => void; cmd: ReturnType<typeof useCommand>; current: string | null; onPick: (id: string) => void }) {
  const c = useDict(cmdDict);
  const loads = new Map(cmd.loads.map((l) => [l.waiterId, l]));
  return (
    <Sheet open={open} onClose={onClose} size="sm" title={c("menu.waiter")}>
      <ul className="grid gap-1.5 pb-2">
        {cmd.waiters.map((w) => {
          const l = loads.get(w.id);
          return (
            <li key={w.id}>
              <button type="button" disabled={w.id === current} onClick={() => onPick(w.id)} className={cn("flex min-h-14 w-full items-center gap-3 rounded-2xl border p-2.5 text-start transition-colors", w.id === current ? "border-primary bg-primary-soft/50" : "border-line hover:bg-surface-2")}>
                <span className="grid size-10 place-items-center rounded-full text-[14px] font-bold text-white" style={{ background: w.color }}>
                  {w.name.slice(0, 1)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold">{w.name}</span>
                  <span className="block text-[12.5px] text-muted">{l ? `${c("load.covers", { n: l.covers })} · ${c("load.tables", { a: l.activeTables, t: l.tables })}` : "—"}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

/**
 * ⌘K command palette + global search with a preview pane (after Planet CRM's search/GlobalSearchPanel).
 *
 * Commands — anything can contribute while mounted:
 *   useCommands([{ id: "pos.new", title: { ar: "طلب جديد", en: "New order" }, group: "actions", icon: <Plus/>, shortcut: "n", perform: () => … }]);
 *
 * Search sources — records (orders, menu items, customers, tables, staff, suppliers, invoices…) searched as you type:
 *   usePaletteSearch("orders", { label: { ar: "الطلبات", en: "Orders" }, icon: <Receipt/>, search: (q) => hits }, [rows]);
 * The shell mounts its sources only while the palette is open (src/shell/GlobalSearchSources.tsx).
 *
 * Keyboard: ↑↓ move (the preview follows) · ↵ opens · Alt+← / Alt+→ switch the kind filter · Esc closes (overlay stack).
 * Wide screens show the selected record's details beside the list; phones show the list only (tap opens).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpLeft, CornerDownLeft, History, Search } from "lucide-react";
import { cn } from "@/lib/cn";
import { matches } from "@/lib/arabic";
import { searchNorm } from "@/lib/search";
import { useT } from "@/i18n/i18n";
import type { Localized } from "@/data/types";
import { HotkeyScope, useHotkeys } from "./hotkeys";
import { Combo, Kbd } from "./Kbd";
import { spring, useReduced } from "./motion";
import { useOverlayKeys } from "./useOverlay";
import { useMedia } from "./useMedia";
import type { Tone } from "./Badge";

export interface Command {
  id: string;
  title: Localized;
  subtitle?: Localized;
  group: "screens" | "actions" | string;
  icon?: ReactNode;
  keywords?: string[];
  shortcut?: string;
  perform: () => void;
}

/** a record found by a search source */
export interface SearchHit {
  id: string;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  badge?: { label: string; tone?: Tone };
  /** details for the preview pane */
  preview?: { fields: { label: string; value: ReactNode }[]; note?: string; heading?: ReactNode };
  /** higher = earlier (the source's own ranking) */
  score?: number;
  perform: () => void;
}
export interface SearchSource {
  label: Localized;
  icon?: ReactNode;
  /** called with the raw query (≥1 character); return the best few */
  search: (q: string) => SearchHit[];
}

type Store = { cmds: Map<string, Command[]>; sources: Map<string, SearchSource>; v: number; subs: Set<() => void> };
const Ctx = createContext<{ store: Store; open: boolean; setOpen: (v: boolean) => void } | null>(null);

export function CommandProvider({ children }: { children: ReactNode }) {
  const store = useRef<Store>({ cmds: new Map(), sources: new Map(), v: 0, subs: new Set() }).current;
  const [open, setOpen] = useState(false);
  const value = useMemo(() => ({ store, open, setOpen }), [store, open]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <CommandPalette />
    </Ctx.Provider>
  );
}

function useCtx() {
  const c = useContext(Ctx);
  if (!c) throw new Error("CommandProvider missing");
  return c;
}

export function useCommandPalette() {
  const { open, setOpen } = useCtx();
  return { open, setOpen, toggle: () => setOpen(!open) };
}

const bump = (store: Store) => {
  store.v++;
  store.subs.forEach((s) => s());
};

/** Register commands while the calling component is mounted. */
export function useCommands(cmds: Command[], deps: unknown[] = []) {
  const { store } = useCtx();
  const key = useRef(Math.random().toString(36).slice(2)).current;
  useEffect(() => {
    store.cmds.set(key, cmds);
    bump(store);
    return () => {
      store.cmds.delete(key);
      bump(store);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** Register a record search source while mounted. */
export function usePaletteSearch(id: string, source: SearchSource, deps: unknown[] = []) {
  const { store } = useCtx();
  useEffect(() => {
    store.sources.set(id, source);
    bump(store);
    return () => {
      store.sources.delete(id);
      bump(store);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ...deps]);
}

function useStoreVersion() {
  const { store } = useCtx();
  useSyncExternalStore(
    (cb) => {
      store.subs.add(cb);
      return () => store.subs.delete(cb);
    },
    () => store.v,
    () => store.v,
  );
  return store;
}

/** highlight the query inside a text (accent/diacritic-insensitive on Arabic) */
function Hl({ text, q }: { text: string; q: string }) {
  const n = searchNorm(q);
  if (!n) return <>{text}</>;
  // find the first normalized match and map it back with a simple character walk
  const norm = Array.from(text).map((ch) => searchNorm(ch) || "");
  const flat = norm.join("");
  const at = flat.indexOf(n);
  if (at < 0) return <>{text}</>;
  let pos = 0;
  let start = -1;
  let end = -1;
  norm.forEach((c, i) => {
    if (start < 0 && pos >= at) start = i;
    pos += c.length;
    if (end < 0 && pos >= at + n.length) end = i + 1;
  });
  const chars = Array.from(text);
  return (
    <>
      {chars.slice(0, start).join("")}
      <mark className="rounded bg-brass-soft px-0.5 text-inherit">{chars.slice(start, end).join("")}</mark>
      {chars.slice(end).join("")}
    </>
  );
}

const RECENT_KEY = "sufra.palette.recent";
const readRecent = (): string[] => {
  try {
    return (JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as string[]).slice(0, 5);
  } catch {
    return [];
  }
};
const pushRecent = (q: string) => {
  const v = q.trim();
  if (v.length < 2) return;
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([v, ...readRecent().filter((x) => x !== v)].slice(0, 5)));
  } catch {
    /* blocked */
  }
};

type Row = { kind: "cmd"; c: Command; group: string } | { kind: "hit"; h: SearchHit; group: string } | { kind: "recent"; q: string; group: string };

const TONE: Record<Tone, string> = {
  neutral: "bg-surface-3 text-ink-2",
  primary: "bg-primary-soft text-primary",
  brass: "bg-brass-soft text-brass-text",
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
};

function CommandPalette() {
  const { open, setOpen } = useCtx();
  const { t, lang, L } = useT();
  const store = useStoreVersion();
  const reduced = useReduced();
  const wide = useMedia("(min-width: 900px)");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [kind, setKind] = useState<string>("all");
  const listRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useHotkeys({ "mod+k": () => setOpen(!open), "/": () => setOpen(true) }, { descriptions: { "mod+k": { ar: "لوحة الأوامر والبحث", en: "Command palette & search" } } });
  useOverlayKeys(open, { onClose: () => setOpen(false) }, panelRef);

  useEffect(() => {
    if (open) {
      setQ("");
      setSel(0);
      setKind("all");
    }
  }, [open]);

  // debounce record search a little: typing stays instant, the heavy part waits 120ms
  const [dq, setDq] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setDq(q), q ? 120 : 0);
    return () => clearTimeout(id);
  }, [q]);

  const all = [...store.cmds.values()].flat();
  const sources = [...store.sources.entries()];
  const kinds = useMemo(() => [{ id: "all", label: L("الكل", "All") }, { id: "cmd", label: L("الشاشات والأوامر", "Screens & actions") }, ...sources.map(([id, s]) => ({ id, label: s.label[lang] }))], [sources.length, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    if (!q.trim() && kind === "all") {
      for (const r of readRecent()) out.push({ kind: "recent", q: r, group: L("آخر بحث", "Recent") });
    }
    if (kind === "all" || kind === "cmd") {
      const hits = all.filter((c) => matches([c.title.ar, c.title.en, c.subtitle?.ar ?? "", c.subtitle?.en ?? "", ...(c.keywords ?? [])].join(" "), q));
      const order = (g: string) => (g === "screens" ? 0 : g === "actions" ? 1 : 2);
      hits.sort((a, b) => order(a.group) - order(b.group));
      for (const c of hits.slice(0, q ? (kind === "cmd" ? 40 : 8) : 40)) out.push({ kind: "cmd", c, group: c.group === "screens" ? t("palette.screens") : c.group === "actions" ? t("palette.actions") : c.group });
    }
    if (dq.trim()) {
      for (const [id, s] of sources) {
        if (kind !== "all" && kind !== id) continue;
        let hits: SearchHit[] = [];
        try {
          hits = s.search(dq);
        } catch {
          hits = [];
        }
        hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
        for (const h of hits.slice(0, kind === id ? 30 : 5)) out.push({ kind: "hit", h, group: s.label[lang] });
      }
    }
    return out;
  }, [all, sources, q, dq, kind, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setSel(0), [q, kind]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const run = useCallback(
    (r: Row | undefined) => {
      if (!r) return;
      if (r.kind === "recent") return setQ(r.q);
      if (r.kind === "hit") pushRecent(q);
      setOpen(false);
      setTimeout(r.kind === "cmd" ? r.c.perform : r.h.perform, 10);
    },
    [setOpen, q],
  );
  const cur = rows[sel];
  const preview = wide && cur?.kind === "hit" && cur.h.preview ? cur.h : null;
  const hasRecords = sources.length > 0;

  const groups: { label: string; items: { r: Row; i: number }[] }[] = [];
  rows.forEach((r, i) => {
    let g = groups.find((x) => x.label === r.group);
    if (!g) groups.push((g = { label: r.group, items: [] }));
    g.items.push({ r, i });
  });

  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {open ? (
        <HotkeyScope>
          <PaletteKeys
            onMove={(d) => setSel((s) => Math.max(0, Math.min(rows.length - 1, s + d)))}
            onRun={() => run(rows[sel])}
            onKind={(d) => {
              const i = kinds.findIndex((k) => k.id === kind);
              const rtl = document.documentElement.dir === "rtl";
              const n = kinds[(i + (rtl ? -d : d) + kinds.length) % kinds.length];
              if (n) setKind(n.id);
            }}
            onClose={() => setOpen(false)}
          />
          <div className="fixed inset-0 z-[90] flex items-start justify-center p-3 pt-[10vh] sm:p-6 sm:pt-[12vh]">
            <motion.div className="absolute inset-0 bg-[var(--sf-overlay)] backdrop-blur-[3px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : 0.16 }} onClick={() => setOpen(false)} />
            <motion.div
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label={t("palette.label")}
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: -8, filter: "blur(6px)" }}
              animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12 } }}
              transition={spring.snappy}
              className={cn("relative flex max-h-[min(76dvh,620px)] w-full flex-col overflow-hidden rounded-[22px] border border-line bg-surface shadow-sf-lg", hasRecords && wide ? "max-w-4xl" : "max-w-xl")}
            >
              <div className="flex items-center gap-3 border-b border-line px-4">
                <Search className="size-5 shrink-0 text-muted" aria-hidden />
                <input
                  autoFocus
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={hasRecords ? L("دوّر على طلب، صنف، زبون، ترابيزة، موظف، مورد أو شاشة…", "Search orders, items, customers, tables, staff, suppliers or screens…") : t("palette.placeholder")}
                  className="h-14 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-faint"
                  role="combobox"
                  aria-expanded="true"
                  aria-controls="palette-list"
                  aria-activedescendant={cur ? `pal-${sel}` : undefined}
                />
                <Kbd>Esc</Kbd>
              </div>
              {hasRecords ? (
                <div className="flex gap-1 overflow-x-auto border-b border-line px-3 py-2 no-scrollbar" role="tablist" aria-label={L("نوع النتايج", "Result kind")}>
                  {kinds.map((k) => (
                    <button key={k.id} type="button" role="tab" aria-selected={kind === k.id} onClick={() => setKind(k.id)} className={cn("relative h-7 shrink-0 rounded-full px-3 text-[12.5px] font-semibold transition-colors", kind === k.id ? "text-primary-ink" : "text-muted hover:bg-surface-3 hover:text-ink")}>
                      {kind === k.id ? <motion.span layoutId="pal-kind" className="absolute inset-0 rounded-full bg-primary" transition={reduced ? { duration: 0 } : spring.layout} /> : null}
                      <span className="relative">{k.label}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="flex min-h-0 flex-1">
                <div ref={listRef} id="palette-list" role="listbox" className="min-h-0 min-w-0 flex-1 overflow-y-auto p-2 thin-scrollbar">
                  {!rows.length ? (
                    <p className="px-3 py-10 text-center text-[14px] text-muted">{q ? t("palette.empty", { q }) : L("اكتب عشان تدوّر", "Type to search")}</p>
                  ) : null}
                  {groups.map((g) => (
                    <div key={g.label} className="mb-1">
                      <p className="px-3 pt-2 pb-1 text-[11.5px] font-semibold text-faint">{g.label}</p>
                      {g.items.map(({ r, i }) => {
                        const on = i === sel;
                        const icon = r.kind === "cmd" ? r.c.icon : r.kind === "hit" ? r.h.icon : <History />;
                        const title = r.kind === "cmd" ? r.c.title[lang] : r.kind === "hit" ? r.h.title : r.q;
                        const sub = r.kind === "cmd" ? r.c.subtitle?.[lang] : r.kind === "hit" ? r.h.subtitle : undefined;
                        return (
                          <button
                            key={`${r.kind}-${r.kind === "cmd" ? r.c.id : r.kind === "hit" ? r.h.id : r.q}`}
                            id={`pal-${i}`}
                            data-idx={i}
                            role="option"
                            aria-selected={on}
                            type="button"
                            onMouseMove={() => setSel(i)}
                            onClick={() => run(r)}
                            className={cn("relative flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-start transition-colors", on ? "text-ink" : "text-ink-2")}
                          >
                            {on ? <motion.span layoutId="palette-sel" className="absolute inset-0 rounded-xl bg-surface-3" transition={reduced ? { duration: 0 } : spring.layout} /> : null}
                            <span className={cn("relative grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface [&_svg]:size-4", on && "border-primary/30 text-primary")}>{icon}</span>
                            <span className="relative min-w-0 flex-1">
                              <span className="block truncate text-[14.5px] font-semibold">
                                <Hl text={title} q={q} />
                              </span>
                              {sub ? <span className="block truncate text-[12.5px] text-muted">{sub}</span> : null}
                            </span>
                            {r.kind === "hit" && r.h.badge ? <span className={cn("relative shrink-0 rounded-full px-2 py-0.5 text-[11.5px] font-semibold", TONE[r.h.badge.tone ?? "neutral"])}>{r.h.badge.label}</span> : null}
                            {r.kind === "cmd" && r.c.shortcut ? <Combo combo={r.c.shortcut} className="relative" /> : null}
                            {on ? r.kind === "recent" ? <ArrowUpLeft className="relative size-4 text-muted rtl:scale-x-[-1]" aria-hidden /> : <CornerDownLeft className="relative size-4 text-muted rtl:scale-x-[-1]" aria-hidden /> : null}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {hasRecords && wide ? (
                  <aside className="hidden w-[300px] shrink-0 overflow-y-auto border-s border-line bg-surface-2/50 p-4 thin-scrollbar min-[900px]:block" aria-live="polite">
                    <AnimatePresence mode="wait" initial={false}>
                      {preview ? (
                        <motion.div key={preview.id} initial={reduced ? false : { opacity: 0, y: 6, filter: "blur(4px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} exit={{ opacity: 0, transition: { duration: 0.08 } }} transition={{ duration: 0.18 }}>
                          <div className="flex items-start gap-3">
                            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface text-primary shadow-sf-sm [&_svg]:size-5">{preview.icon}</span>
                            <div className="min-w-0">
                              <p className="font-sans text-[15.5px] font-bold leading-snug">{preview.preview?.heading ?? preview.title}</p>
                              {preview.subtitle ? <p className="mt-0.5 text-[12.5px] text-muted">{preview.subtitle}</p> : null}
                            </div>
                          </div>
                          {preview.badge ? <span className={cn("mt-3 inline-block rounded-full px-2.5 py-0.5 text-[12px] font-semibold", TONE[preview.badge.tone ?? "neutral"])}>{preview.badge.label}</span> : null}
                          <dl className="mt-3 grid gap-2">
                            {preview.preview!.fields.map((f, k) => (
                              <div key={k} className="flex items-baseline justify-between gap-3 border-b border-line/70 pb-2 text-[13px] last:border-0">
                                <dt className="shrink-0 text-muted">{f.label}</dt>
                                <dd className="min-w-0 text-end font-semibold">{f.value}</dd>
                              </div>
                            ))}
                          </dl>
                          {preview.preview!.note ? <p className="mt-3 rounded-xl bg-surface p-2.5 text-[12.5px] text-muted">{preview.preview!.note}</p> : null}
                          <button type="button" onClick={() => run(cur)} className="sf-press mt-4 inline-flex h-9 w-full items-center justify-center gap-2 rounded-[10px] bg-primary text-[13.5px] font-semibold text-primary-ink">
                            {L("افتح", "Open")} <Kbd>↵</Kbd>
                          </button>
                        </motion.div>
                      ) : (
                        <motion.div key="empty" initial={false} animate={{ opacity: 1 }} className="grid h-full place-items-center text-center text-[12.5px] text-faint">
                          <div>
                            <Search className="mx-auto mb-2 size-6 opacity-50" aria-hidden />
                            {L("اختار نتيجة عشان تشوف تفاصيلها", "Pick a result to see its details")}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </aside>
                ) : null}
              </div>
              <div className="flex items-center gap-4 border-t border-line bg-surface-2/60 px-4 py-2 text-[12px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <Kbd>↵</Kbd> {t("palette.select")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Kbd>↑</Kbd>
                  <Kbd>↓</Kbd> {t("palette.move")}
                </span>
                {hasRecords ? (
                  <span className="hidden items-center gap-1.5 sm:inline-flex">
                    <Kbd>Alt</Kbd>
                    <Kbd>←→</Kbd> {L("النوع", "kind")}
                  </span>
                ) : null}
                <span className="inline-flex items-center gap-1.5">
                  <Kbd>Esc</Kbd> {t("palette.close")}
                </span>
              </div>
            </motion.div>
          </div>
        </HotkeyScope>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

function PaletteKeys({ onMove, onRun, onKind, onClose }: { onMove: (d: number) => void; onRun: () => void; onKind: (d: number) => void; onClose: () => void }) {
  useHotkeys({ arrowdown: () => onMove(1), arrowup: () => onMove(-1), enter: onRun, "mod+k": onClose, "alt+arrowright": () => onKind(1), "alt+arrowleft": () => onKind(-1) }, { inInputs: true });
  return null;
}

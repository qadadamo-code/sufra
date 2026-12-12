import { StockSync } from "@/modules/cc/finance/SourceEntry";
import { StationInstallPrompt } from "@/modules/cc/print/status";
import { usePosWide } from "./posView";
import { useWorkDaysSync } from "@/modules/pos/workDays";
import { deviceLockMinutes } from "./AccountDialogs";
import { Suspense, useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useRememberScreen } from "@/auth/lastScreen";
import { motion } from "motion/react";
import { useSession } from "@/auth/session";
import { useLive } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { loadRaw, saveRaw } from "@/lib/storage";
import { allowed, modules } from "@/modules/registry";
import { useScreenAccess } from "./useScreenAccess";
import { GlobalContextMenu, useCommandPalette, useCommands, useHotkeys, useReduced, type CtxItem } from "@/ui";
import { ArrowRight, Languages, Lock, Moon, RotateCw, Search } from "lucide-react";
import { NavProgress } from "./NavProgress";
import { RouteSkeleton, ShellSkeleton } from "./Skeletons";
import { ConnectionBanner } from "./ConnectionBanner";
import { CreateFab } from "./CreateMenu";
import { TourRunner } from "./TourRunner";
import { GlobalSearchSources } from "./GlobalSearchSources";
import { useLastPlace } from "./useLastPlace";
import { useTheme } from "@/theme/theme";
import { ErrorBoundary } from "./ErrorBoundary";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { NumCalc } from "./NumCalc";
import { MobileMenu, Sidebar } from "./Sidebar";
import { TopBar, useShellTitle } from "./TopBar";
import { OpsShellExtras } from "@/modules/ops/shell";
import { COST_CONTROL_ONLY } from "@/costControl";
import { SupplyAlerts } from "@/modules/cc/stores/SupplyAlerts";
import { ReviewAlerts } from "@/modules/kitchen/ReviewAlerts";
import { useEmailIdleLock } from "@/auth/idle";

const COLLAPSE_KEY = "sufra-os.sidebar";

/** The loading skeleton of a screen — shaped like the screen at the URL (src/shell/Skeletons), never a blank page. */
export function PageFallback() {
  return <RouteSkeleton />;
}

/** record search sources live only while ⌘K is open */
function PaletteSources() {
  const { open } = useCommandPalette();
  return open ? <GlobalSearchSources /> : null;
}

/** global right-click items (below each screen's own) */
function useGlobalCtx(): () => CtxItem[] {
  const nav = useNavigate();
  const palette = useCommandPalette();
  return () => [
    { id: "g.back", group: "g", label: { ar: "رجوع", en: "Back" }, icon: <ArrowRight className="ltr:rotate-180" />, hint: "Alt ←", perform: () => nav(-1) },
    { id: "g.search", group: "g", label: { ar: "دوّر", en: "Search" }, icon: <Search />, hint: "⌘K", perform: () => palette.setOpen(true) },
    { id: "g.reload", group: "g", label: { ar: "حدّث الصفحة", en: "Reload" }, icon: <RotateCw />, perform: () => location.reload() },
  ];
}

/** Locks a PIN session after the restaurant's idle timeout. */
function useAutoLock() {
  const s = useSession();
  const settings = useLive("settings").data[0];
  const minutes = deviceLockMinutes(settings?.autoLockMinutes ?? 0);
  useEffect(() => {
    if (s.method !== "pin" || !minutes) return;
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        s.rest();
      }, minutes * 60_000);
    };
    const events = ["pointerdown", "keydown", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, arm, { passive: true }));
    arm();
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, arm));
    };
  }, [s.method, minutes]); // eslint-disable-line react-hooks/exhaustive-deps
}

function ShellCommands() {
  const { role, lock, deviceRestaurantId } = useSession();
  const nav = useNavigate();
  const { toggleLang } = useT();
  const theme = useTheme();
  const access = useScreenAccess();
  const visible = modules.filter((m) => m.nav && allowed(m, role));
  useCommands(
    [
      ...visible.map((m) => {
        const Icon = m.icon;
        return { id: `go.${m.id}`, group: "screens", title: m.title, subtitle: m.description, icon: <Icon />, shortcut: m.shortcut, keywords: m.keywords, perform: () => nav(m.nav!.path) };
      }),
      { id: "lang", group: "actions", title: { ar: "English", en: "عربي" }, keywords: ["language", "لغة"], icon: <Languages />, perform: toggleLang },
      { id: "theme", group: "actions", title: { ar: "غيّر المظهر (فاتح/غامق)", en: "Toggle light/dark" }, keywords: ["theme", "dark"], icon: <Moon />, perform: theme.toggle },
      ...(deviceRestaurantId ? [{ id: "lock", group: "actions", title: { ar: "اقفل الشاشة", en: "Lock screen" }, icon: <Lock />, perform: lock }] : []),
    ],
    [role, access, theme.dark, deviceRestaurantId],
  );
  // module shortcuts ("g p" …)
  const keys: Record<string, () => void> = {};
  for (const m of visible) if (m.shortcut) keys[m.shortcut] = () => nav(m.nav!.path);
  useHotkeys(keys);
  return null;
}

/** يوم الشغل من إقفال اليوم: every report asks the closed days of the branch in view */
function WorkDays() {
  useWorkDaysSync(useSession().branchId);
  return null;
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(() => loadRaw(COLLAPSE_KEY) === "1");
  const [help, setHelp] = useState(false);
  const { lang } = useT();
  const loc = useLocation();
  // الكاشير بعرض كامل: no side menu, no top bar, no margins on /pos
  const wide = usePosWide() && /^\/pos(\/|$)/.test(loc.pathname);
  const reduced = useReduced();
  const title = useShellTitle();
  useAutoLock();
  useEmailIdleLock(); // security: email sessions lock after settings.security.idleLockMin idle minutes
  useRememberScreen();
  useLastPlace();
  const globalCtx = useGlobalCtx();
  const toggle = () =>
    setCollapsed((v) => {
      saveRaw(COLLAPSE_KEY, v ? "0" : "1");
      return !v;
    });
  useHotkeys({ "[": toggle, "?": () => setHelp(true) });
  useEffect(() => {
    document.title = title ? `${title} · ${lang === "ar" ? "سُفرة" : "Sufra"}` : lang === "ar" ? "سُفرة" : "Sufra";
  }, [title, lang]);

  return (
    <div className="sf-ambient flex min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[100] focus:rounded-full focus:bg-surface focus:px-4 focus:py-2 focus:shadow-sf">
        {lang === "ar" ? "تخطّى للمحتوى" : "Skip to content"}
      </a>
      <NavProgress />
      <ConnectionBanner />
      <ShellCommands />
      <PaletteSources />
      <StockSync />
      <WorkDays />
      {wide ? null : <Sidebar collapsed={collapsed} onToggle={toggle} />}
      <div className="flex min-w-0 flex-1 flex-col">
        {wide ? null : <TopBar title={title} />}
        <main id="main" tabIndex={-1} className={wide ? "flex-1 px-1.5 pt-1.5 pb-2 outline-none" : "flex-1 px-4 pt-5 pb-10 outline-none md:px-6 md:pt-6 md:pb-10 xl:px-8"}>
          {/* keyed entrance only: an exit animation would re-render the NEW route inside the old wrapper */}
          <motion.div key={loc.pathname.split("/")[1]} initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 380, damping: 34 }}>
              <ErrorBoundary lang={lang} resetKey={loc.pathname}>
                <Suspense fallback={<PageFallback />}>
                  <Outlet />
                </Suspense>
              </ErrorBoundary>
          </motion.div>
        </main>
      </div>
      {wide ? null : <MobileMenu />}
      {wide ? null : <CreateFab />}
      <GlobalContextMenu globalItems={globalCtx} />
      <TourRunner />
      {/* walkie-talkie runtime + floating PTT button + alert toasts (src/modules/ops) */}
      <OpsShellExtras />
      <ShortcutsDialog open={help} onClose={() => setHelp(false)} />
      <NumCalc />
      {/* طلبات التوريد: the message on opening for the employees they wait for */}
      {COST_CONTROL_ONLY ? <SupplyAlerts /> : null}
      {/* تقرير مراجعة المطبخ مع إنهاء اليوم */}
      <ReviewAlerts />
      {/* رسالة تثبيت محطة الطباعة على جهاز المحطة بس */}
      <StationInstallPrompt />
    </div>
  );
}

/** Signed-in, chrome-less (kitchen display / kiosk POS). */
export function BareLayout() {
  const { lang } = useT();
  const loc = useLocation();
  useRememberScreen();
  return (
    <div className="min-h-dvh bg-bg">
      <NavProgress />
      <ConnectionBanner />
      <ShellCommands />
      <PaletteSources />
      <StockSync />
      <StationInstallPrompt />
      <ErrorBoundary lang={lang} resetKey={loc.pathname}>
        <Suspense fallback={<div className="p-6"><ShellSkeleton kind="board" /></div>}>
          <Outlet />
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}

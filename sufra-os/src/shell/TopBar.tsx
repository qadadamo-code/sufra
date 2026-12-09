import { Languages, Menu, Moon, Search, Sun } from "lucide-react";
import { openMobileMenu } from "./Sidebar";
import { useT } from "@/i18n/i18n";
import { useTheme } from "@/theme/theme";
import { IconButton, Kbd, MOD_LABEL, useCommandPalette } from "@/ui";
import { Mark } from "./Logo";
import { NotificationsBell } from "./Notifications";
import { FULL_SYSTEM } from "@/costControl";
import { SyncIndicator } from "./SyncIndicator";
import { UserMenu } from "./UserMenu";
import { InstallApp } from "./InstallApp";
import { OpsTopBarPtt } from "@/modules/ops/shell";
import { matchPath, useLocation } from "react-router-dom";
import { modules } from "@/modules/registry";
import { useBranch } from "@/auth/session";
import { cn } from "@/lib/cn";
import { CreateButton } from "./CreateMenu";
import { scrollToTop, useHideOnScroll } from "./useHideOnScroll";

export function TopBar({ title }: { title?: string }) {
  const { t, loc, L, toggleLang } = useT();
  const theme = useTheme();
  const palette = useCommandPalette();
  const branch = useBranch();
  // phones: the bar slides away while you scroll down and comes back on the way up
  const hidden = useHideOnScroll(120);
  return (
    <header className={cn("sf-dock-wrap sticky top-0 z-40 px-3 pt-3 md:px-5 md:!transform-none md:!opacity-100", hidden && "max-md:pointer-events-none")} style={hidden ? { transform: "translateY(calc(-100% - 8px))" } : undefined}>
      <div className="sf-glass flex h-[60px] items-center gap-2 rounded-[22px] px-3 md:px-5">
        {/* phone: brand + branch */}
        <div className="flex min-w-0 items-center gap-2.5 md:hidden">
          <IconButton label="القائمة" onClick={openMobileMenu} className="-ms-1" data-tour="menu-button">
            <Menu />
          </IconButton>
          <Mark className="size-8" />
          {/* tap the title: back to the top */}
          <button type="button" onClick={scrollToTop} className="min-w-0 text-start leading-tight" title={L("لأول الصفحة", "Back to top")}>
            <p className="truncate text-[15px] font-bold">{title}</p>
            {branch ? <p className="truncate text-[11.5px] text-muted">{loc(branch.name)}</p> : null}
          </button>
        </div>
        {/* desktop: title (click = to the top) + search */}
        <h1 className="hidden min-w-0 truncate font-display text-[19px] md:block">
          <button type="button" onClick={scrollToTop} title={L("لأول الصفحة", "Back to top")} className="max-w-full truncate">{title}</button>
        </h1>
        <button
          type="button"
          data-tour="search"
          onClick={() => palette.setOpen(true)}
          className="ms-4 hidden h-10 w-full max-w-sm items-center gap-2.5 rounded-full border border-line bg-surface/60 px-4 text-[14px] text-faint transition-colors hover:border-line-strong hover:text-muted lg:flex"
        >
          <Search className="size-4" aria-hidden />
          <span className="flex-1 truncate text-start">{t("shell.search")}</span>
          <span className="flex gap-1" dir="ltr">
            <Kbd>{MOD_LABEL}</Kbd>
            <Kbd>K</Kbd>
          </span>
        </button>
        <div className="ms-auto flex items-center gap-1">
          {/* desktop push-to-talk (phones get the floating button) — src/modules/ops */}
          <OpsTopBarPtt />
          <CreateButton />
          <IconButton label={t("common.search")} onClick={() => palette.setOpen(true)} className="lg:hidden" data-tour="search-mobile">
            <Search />
          </IconButton>
          <SyncIndicator compact className="me-1 md:hidden" />
          <IconButton label={t("shell.langLabel")} onClick={toggleLang} className="hidden sm:inline-flex">
            <Languages />
          </IconButton>
          <IconButton label={t("shell.theme")} onClick={theme.toggle} className="hidden sm:inline-flex">
            {theme.dark ? <Sun /> : <Moon />}
          </IconButton>
          <InstallApp />
          {FULL_SYSTEM && <NotificationsBell />}
          <div className="ms-1 md:hidden">
            <UserMenu />
          </div>
        </div>
      </div>
    </header>
  );
}

/** Title of the screen at the current URL (the top bar sits outside the module's own tree). */
export function useShellTitle() {
  const { pathname } = useLocation();
  const { loc } = useT();
  for (const m of modules)
    for (const r of m.routes)
      if (matchPath({ path: r.path, end: true }, pathname)) return r.title && m.tabs ? `${loc(m.title)} · ${loc(r.title)}` : loc(m.title);
  return "";
}

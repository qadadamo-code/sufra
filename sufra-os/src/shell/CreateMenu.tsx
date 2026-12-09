/**
 * "Create" — one place to start anything new: a + in the desktop top bar (menu) and a floating + on phones (bottom sheet).
 * Items follow the person's menu: an item shows only when its screen is in their navigation. The phone + hides while you
 * scroll down and comes back when you scroll up. Every item is also a ⌘K command.
 */
import { useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { CalendarPlus, ClipboardCheck, PackagePlus, Plus, Receipt, ShoppingCart, Truck, UserPlus, Wallet } from "lucide-react";
import type { Localized } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { Popover, Sheet, spring, useCommands, useReduced } from "@/ui";
import { useNav } from "./nav";
import { useHideOnScroll } from "./useHideOnScroll";

export interface CreateItem {
  id: string;
  title: Localized;
  hint: Localized;
  icon: ReactNode;
  to: string;
  tone: "primary" | "brass" | "info" | "ok" | "warn";
}

const ITEMS: CreateItem[] = [
  { id: "order", title: { ar: "طلب جديد", en: "New order" }, hint: { ar: "افتح الكاشير على طلب جديد", en: "Open the cashier on a new order" }, icon: <Receipt />, to: "/pos", tone: "primary" },
  { id: "reservation", title: { ar: "حجز", en: "Reservation" }, hint: { ar: "احجز ترابيزة لزبون", en: "Book a table for a guest" }, icon: <CalendarPlus />, to: "/reservations", tone: "info" },
  { id: "expense", title: { ar: "مصروف", en: "Expense" }, hint: { ar: "سجّل مصروف من الخزنة", en: "Record an expense" }, icon: <Wallet />, to: "/finance/expenses", tone: "warn" },
  { id: "supply", title: { ar: "طلب توريد", en: "Stock request" }, hint: { ar: "اطلب خامات من المخزن", en: "Request stock from the store" }, icon: <Truck />, to: "/stores/supply", tone: "brass" },
  { id: "purchase", title: { ar: "طلب شراء", en: "Purchase request" }, hint: { ar: "اطلب شراء من مورد", en: "Ask to buy from a supplier" }, icon: <ShoppingCart />, to: "/stores/purchase", tone: "brass" },
  { id: "count", title: { ar: "جرد", en: "Stock count" }, hint: { ar: "ابدأ جرد للمخزن", en: "Start a stock count" }, icon: <ClipboardCheck />, to: "/stores/count", tone: "ok" },
  { id: "customer", title: { ar: "زبون", en: "Customer" }, hint: { ar: "ضيف زبون جديد", en: "Add a customer" }, icon: <UserPlus />, to: "/customers", tone: "info" },
  { id: "item", title: { ar: "صنف في المنيو", en: "Menu item" }, hint: { ar: "ضيف صنف للمنيو", en: "Add a menu item" }, icon: <PackagePlus />, to: "/menu", tone: "primary" },
];

const TONE = { primary: "bg-primary-soft text-primary", brass: "bg-brass-soft text-brass-text", info: "bg-info-soft text-info", ok: "bg-ok-soft text-ok", warn: "bg-warn-soft text-warn" };

/** the create items this person can reach */
export function useCreateItems(): CreateItem[] {
  const { items } = useNav();
  return useMemo(() => {
    const paths = items.flatMap((m) => [m.nav!.path, ...(m.nav!.activePaths ?? []), ...(m.nav!.members?.map((x) => x.nav!.path) ?? []), ...m.routes.map((r) => r.path.replace(/\/\*$/, ""))]);
    const has = (to: string) => paths.some((p) => p && p !== "/" && (to === p || to.startsWith(`${p}/`)));
    return ITEMS.filter((i) => has(i.to));
  }, [items]);
}

function ItemButton({ it, onPick }: { it: CreateItem; onPick: () => void }) {
  const { loc } = useT();
  return (
    <button type="button" onClick={onPick} className="sf-press flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-start hover:bg-surface-3">
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl [&_svg]:size-[18px]", TONE[it.tone])}>{it.icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold">{loc(it.title)}</span>
        <span className="block truncate text-[12px] text-muted">{loc(it.hint)}</span>
      </span>
    </button>
  );
}

/** desktop: a + button in the top bar */
export function CreateButton() {
  const items = useCreateItems();
  const nav = useNavigate();
  const { L } = useT();
  useCommands(
    items.map((it) => ({ id: `create.${it.id}`, group: "actions", title: { ar: `جديد: ${it.title.ar}`, en: `New: ${it.title.en}` }, keywords: ["new", "create", "جديد", "اعمل"], icon: it.icon, perform: () => nav(it.to) })),
    [items.length],
  );
  if (!items.length) return null;
  return (
    <Popover
      align="end"
      width="w-72"
      trigger={({ props }) => (
        <button type="button" {...props} data-tour="create" aria-label={L("اعمل جديد", "Create")} title={L("اعمل جديد", "Create")} className="sf-press sf-lift-primary hidden h-10 items-center gap-1.5 rounded-full bg-primary px-3.5 text-[14px] font-semibold text-primary-ink shadow-[0_6px_16px_-8px_var(--sf-primary)] md:inline-flex">
          <Plus className="size-[18px]" aria-hidden />
          <span className="hidden xl:inline">{L("جديد", "New")}</span>
        </button>
      )}
    >
      {(close) => (
        <div className="grid gap-0.5">
          <p className="px-2.5 pt-1 pb-1.5 text-[11.5px] font-semibold text-faint">{L("اعمل جديد", "Create")}</p>
          {items.map((it) => (
            <ItemButton key={it.id} it={it} onPick={() => (close(), nav(it.to))} />
          ))}
        </div>
      )}
    </Popover>
  );
}

/** phones: a floating + that opens a sheet; hides while scrolling down */
export function CreateFab() {
  const items = useCreateItems();
  const nav = useNavigate();
  const { L, loc } = useT();
  const reduced = useReduced();
  const hidden = useHideOnScroll();
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  return (
    <>
      <AnimatePresence>
        {!hidden ? (
          <motion.button
            type="button"
            data-tour="create-fab"
            aria-label={L("اعمل جديد", "Create")}
            onClick={() => setOpen(true)}
            initial={reduced ? false : { scale: 0.6, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { scale: 0.6, opacity: 0, y: 20 }}
            transition={spring.snappy}
            whileTap={{ scale: 0.92 }}
            className="fixed start-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 grid size-14 place-items-center rounded-2xl bg-primary text-primary-ink shadow-[0_12px_28px_-10px_var(--sf-primary)] md:hidden"
          >
            <Plus className="size-6" aria-hidden />
          </motion.button>
        ) : null}
      </AnimatePresence>
      <Sheet open={open} onClose={() => setOpen(false)} title={L("اعمل جديد", "Create")}>
        <div className="grid grid-cols-2 gap-2 pb-2">
          {items.map((it, i) => (
            <motion.button
              key={it.id}
              type="button"
              initial={reduced ? false : { opacity: 0, y: 10, filter: "blur(4px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ delay: reduced ? 0 : 0.03 * i, ...spring.snappy }}
              onClick={() => (setOpen(false), nav(it.to))}
              className="sf-press flex flex-col items-start gap-2 rounded-2xl border border-line bg-surface-2 p-3 text-start"
            >
              <span className={cn("grid size-10 place-items-center rounded-xl [&_svg]:size-5", TONE[it.tone])}>{it.icon}</span>
              <span className="text-[14px] font-bold">{loc(it.title)}</span>
            </motion.button>
          ))}
        </div>
      </Sheet>
    </>
  );
}

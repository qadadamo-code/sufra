/** Small POS building blocks: category icons, chips, steppers, the money keypad. */
import { useEffect, useRef, type ReactNode } from "react";
import { motion } from "motion/react";
import { CakeSlice, Coffee, CupSoda, Delete, Flame, Leaf, Minus, Plus, Salad, Soup, Utensils, UtensilsCrossed, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { useT } from "@/i18n/i18n";
import { formatMoney, major, type Units } from "@/lib/money";
import { spring, useReduced } from "@/ui";

const ICONS: Record<string, LucideIcon> = { flame: Flame, soup: Soup, leaf: Leaf, salad: Salad, utensils: Utensils, "cake-slice": CakeSlice, coffee: Coffee, "cup-soda": CupSoda };
export const catIcon = (name: string | undefined): LucideIcon => (name && ICONS[name]) || UtensilsCrossed;

export function Chip({ active, onClick, children, className, color, count }: { active?: boolean; onClick?: () => void; children: ReactNode; className?: string; color?: string; count?: number | null }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "relative inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-[14.5px] font-semibold transition-[background-color,border-color,color,box-shadow] duration-150 active:scale-[0.97] [&_svg]:size-[18px]",
        active ? "border-transparent bg-ink text-bg shadow-sf" : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink",
        className,
      )}
      // لون الفئة ظاهر كمان وهي مش مختارة (Saqr 2026-12-10)
      style={active && color ? { background: color, color: "#fff" } : color ? { borderColor: color, background: `color-mix(in srgb, ${color} 13%, var(--sf-surface, transparent))` } : undefined}
    >
      {children}
      {count ? <span className={cn("grid min-w-5 place-items-center rounded-full px-1 text-[11.5px] font-bold leading-5", active ? "bg-white/25" : "bg-primary-soft text-primary")}>{count}</span> : null}
    </button>
  );
}

export function Stepper({ value, onChange, min = 0, max = 99, size = "md", label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; size?: "sm" | "md"; label: string }) {
  const { L } = useT();
  const b = size === "sm" ? "size-9 rounded-[10px]" : "size-11 rounded-xl";
  return (
    <div className="inline-flex items-center gap-1 rounded-[14px] border border-line bg-surface-2 p-1" role="group" aria-label={label}>
      <button type="button" className={cn(b, "grid place-items-center text-ink-2 hover:bg-surface-3 active:scale-95 disabled:opacity-40")} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))} aria-label={L("أقل", "Less")}>
        <Minus className="size-4" />
      </button>
      <span className={cn("num min-w-8 text-center font-semibold", size === "sm" ? "text-[15px]" : "text-[18px]")} aria-live="polite">
        {value}
      </span>
      <button type="button" className={cn(b, "grid place-items-center text-ink-2 hover:bg-surface-3 active:scale-95 disabled:opacity-40")} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))} aria-label={L("أكتر", "More")}>
        <Plus className="size-4" />
      </button>
    </div>
  );
}

/** Amount keypad: digits are whole pounds ("50" → 50); after the comma up to two piastre digits ("50.25"). */
export function MoneyKeypad({ value, onChange, className }: { value: Units; onChange: (u: Units) => void; className?: string }) {
  const { L } = useT();
  const reduced = useReduced();
  // a value filled in for the cashier (the amount due, a quick amount) is replaced by the first digit, not added to
  const last = useRef<{ u: Units; text: string } | null>(null);
  const text = last.current && last.current.u === value ? last.current.text : "";
  const set = (t: string) => {
    const u = (t && t !== "." ? Math.round(Number(t) * 100) * 1000 : 0) as Units;
    last.current = { u, text: t };
    onChange(u);
  };
  const press = (k: string) => {
    if (k === "c") return set("");
    if (k === "del") return set(text.slice(0, -1));
    if (k === ".") return text.includes(".") ? undefined : set((text || "0") + ".");
    const dot = text.indexOf(".");
    if (dot >= 0 && text.length - dot > 2) return;
    if (dot < 0 && text.replace(/^0+/, "").length >= 7) return;
    set(text === "0" ? k : text + k);
  };
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "del"];
  // الكتابة من الكيبورد: أرقام (عربي أو إنجليزي)، نقطة أو فاصلة، Backspace يمسح، Delete يصفّر
  const pressRef = useRef(press);
  pressRef.current = press;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const ar = "٠١٢٣٤٥٦٧٨٩".indexOf(e.key);
      const k = ar >= 0 ? String(ar) : /^[0-9]$/.test(e.key) ? e.key : e.key === "." || e.key === "," || e.key === "٫" ? "." : e.key === "Backspace" ? "del" : e.key === "Delete" ? "c" : null;
      if (!k) return;
      e.preventDefault();
      pressRef.current(k);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className={cn("grid grid-cols-3 gap-2", className)} dir="ltr">
      {keys.map((k) => (
        <motion.button
          key={k}
          type="button"
          whileTap={reduced ? undefined : { scale: 0.94 }}
          transition={spring.snappy}
          onClick={() => press(k)}
          onContextMenu={(e) => (k === "del" ? (e.preventDefault(), press("c")) : undefined)}
          className="num grid h-14 place-items-center rounded-2xl border border-line bg-surface text-[22px] font-semibold shadow-sf-sm hover:bg-surface-2"
          aria-label={k === "del" ? L("امسح", "Delete") : k}
        >
          {k === "del" ? <Delete className="size-6" /> : k}
        </motion.button>
      ))}
    </div>
  );
}

export const egpLabel = (u: Units, lang: "ar" | "en") => formatMoney(u, { lang });
export const MAJOR = major;

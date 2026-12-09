/**
 * KpiStrip — a compact row of figures (after Planet CRM's KpiStrip): two per row on a phone, up to five on a wide screen.
 * A string/number value animates digit by digit (AnimatedNumber: only the first number moves, the words stay put).
 * A KPI can be a button (filter the list below by it) and carry a delta against the previous period — `good` says its colour
 * (rising expenses are not good news).
 */
import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { AnimatedValue } from "../AnimatedNumber";
import { TONE_DOT, TONE_TEXT, type Tone } from "./tones";

export interface KpiItem {
  key: string;
  label: ReactNode;
  value: ReactNode;
  /** how the figure was made, or its breakdown */
  hint?: ReactNode;
  tone?: Tone;
  icon?: ReactNode;
  delta?: { value: ReactNode; direction: "up" | "down"; good?: boolean };
  onClick?: () => void;
  active?: boolean;
  title?: string;
}

export function KpiStrip({ items, className, cols }: { items: KpiItem[]; className?: string; cols?: 2 | 3 | 4 | 5 }) {
  const n = cols ?? (Math.min(5, Math.max(2, items.length)) as 2 | 3 | 4 | 5);
  const grid = { 2: "lg:grid-cols-2", 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5" }[n];
  return (
    <div className={cn("grid grid-cols-2 gap-2.5 sm:gap-3", n >= 3 && "md:grid-cols-3", grid, className)}>
      {items.map((k, i) => {
        const tone = k.tone ?? "neutral";
        const Tag = k.onClick ? "button" : "div";
        return (
          <Tag
            key={k.key}
            type={k.onClick ? "button" : undefined}
            onClick={k.onClick}
            title={k.title}
            aria-pressed={k.onClick ? !!k.active : undefined}
            style={{ animationDelay: `${i * 40}ms` }}
            className={cn(
              "sf-card sf-pop group min-w-0 rounded-[20px] border p-3.5 text-start sm:p-4",
              k.active ? "border-primary/60 ring-2 ring-primary/20" : "border-line",
              k.onClick && "sf-hover-card cursor-pointer",
            )}
          >
            <p className="flex items-center gap-1.5 text-[12px] font-semibold text-muted sm:text-[12.5px]">
              {k.icon ? <span className="[&_svg]:size-3.5">{k.icon}</span> : <span className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[tone])} aria-hidden />}
              <span className="truncate">{k.label}</span>
            </p>
            <p className={cn("mt-1.5 truncate font-display text-[20px] font-semibold leading-tight tracking-tight sm:text-[24px]", TONE_TEXT[tone])}>
              {typeof k.value === "string" || typeof k.value === "number" ? <AnimatedValue text={String(k.value)} /> : k.value}
            </p>
            {k.hint || k.delta ? (
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] leading-tight text-muted">
                {k.delta ? (
                  <span className={cn("inline-flex items-center gap-0.5 font-bold", (k.delta.good ?? k.delta.direction === "up") ? "text-ok" : "text-danger")}>
                    {k.delta.direction === "up" ? <ArrowUpRight className="size-3" aria-hidden /> : <ArrowDownRight className="size-3" aria-hidden />}
                    {k.delta.value}
                  </span>
                ) : null}
                {k.hint ? <span className="min-w-0 truncate">{k.hint}</span> : null}
              </div>
            ) : null}
          </Tag>
        );
      })}
    </div>
  );
}

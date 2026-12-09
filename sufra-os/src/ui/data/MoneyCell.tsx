/**
 * MoneyCell — an amount in a table cell (after Planet CRM's MoneyCell): end-aligned tabular digits, zero shown as a quiet dash,
 * negative in danger, and an optional second line (paid of total, the currency breakdown…).
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { Units } from "@/lib/money";
import { Money } from "../Money";
import { TONE_TEXT, type Tone } from "./tones";

export function MoneyCell({ value, sub, tone, zeroDash = true, whole, signed, className }: { value: Units; sub?: ReactNode; tone?: Tone | "auto"; zeroDash?: boolean; whole?: boolean; signed?: boolean; className?: string }) {
  const t: Tone | undefined = tone === "auto" ? (value < 0 ? "danger" : undefined) : tone;
  return (
    <span className={cn("inline-grid justify-items-end text-end leading-tight", className)}>
      {zeroDash && value === 0 ? <span className="text-faint">—</span> : <Money value={value} whole={whole} signed={signed} className={cn("font-semibold", t && TONE_TEXT[t])} />}
      {sub ? <span className="mt-0.5 text-[11.5px] text-muted">{sub}</span> : null}
    </span>
  );
}

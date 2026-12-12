/** Small building blocks for the back-office tabs (Sufra tokens only). */
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Badge, type Tone } from "@/ui";
import type { Severity } from "@/data/backOfficeTypes";
import { fmtEgp } from "./money";

export const Money = ({ pt, sign, className }: { pt: number; sign?: boolean; className?: string }) => (
  <span className={cn("num whitespace-nowrap", pt < 0 && "text-danger", className)} dir="ltr">{fmtEgp(pt, { sign, currency: false })}</span>
);

export const SEV_TONE: Record<Severity, Tone> = { critical: "danger", warn: "warn", info: "info" };
export const SEV_LABEL: Record<Severity, string> = { critical: "حرج", warn: "تنبيه", info: "اقتراح" };

export interface Col<T> { key: string; head: ReactNode; cell: (r: T) => ReactNode; className?: string; num?: boolean }

/** a compact, horizontally scrollable table (phones scroll it instead of the page) */
export function Table<T>({ rows, cols, empty, rowKey, foot }: { rows: readonly T[]; cols: Col<T>[]; empty?: ReactNode; rowKey: (r: T, i: number) => string; foot?: ReactNode }) {
  if (!rows.length) return <p className="py-6 text-center text-[13px] text-muted">{empty ?? "لا توجد بيانات"}</p>;
  return (
    <div className="-mx-5 overflow-x-auto px-5">
      <table className="w-full min-w-[520px] border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-line text-start text-[12px] text-muted">
            {cols.map((c) => <th key={c.key} className={cn("px-2 py-2 text-start font-semibold", c.num && "text-end", c.className)}>{c.head}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={rowKey(r, i)} className="border-b border-line/60 last:border-0 hover:bg-surface-2/60">
              {cols.map((c) => <td key={c.key} className={cn("px-2 py-2 align-top", c.num && "text-end", c.className)}>{c.cell(r)}</td>)}
            </tr>
          ))}
        </tbody>
        {foot ? <tfoot className="border-t-2 border-line font-bold">{foot}</tfoot> : null}
      </table>
    </div>
  );
}

export function Kv({ k, v, tone }: { k: ReactNode; v: ReactNode; tone?: "danger" | "ok" }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-[13.5px]">
      <span className="text-muted">{k}</span>
      <span className={cn("font-semibold", tone === "danger" && "text-danger", tone === "ok" && "text-ok")}>{v}</span>
    </div>
  );
}

export const OkBadge = ({ ok, yes = "جاهز", no = "ناقص" }: { ok: boolean; yes?: string; no?: string }) => <Badge tone={ok ? "ok" : "warn"} size="sm" dot>{ok ? yes : no}</Badge>;

export const Grid = ({ children, cols = 2 }: { children: ReactNode; cols?: 2 | 3 }) => <div className={cn("grid gap-4", cols === 2 ? "lg:grid-cols-2" : "md:grid-cols-2 xl:grid-cols-3")}>{children}</div>;

export const pctTxt = (x: number, d = 1) => `${x.toFixed(d)}%`;

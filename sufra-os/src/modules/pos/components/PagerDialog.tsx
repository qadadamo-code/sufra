/** رقم جهاز الاستدعاء (بيجر) لطلب الصالة في الخدمة الذاتية (Saqr 2026-11-29): a busy pager stays taken until its order is handed over. */
import { BellRing } from "lucide-react";
import { cn } from "@/lib/cn";
import { Dialog } from "@/ui";

export function PagerDialog({ open, onClose, numbers, busy, current, onPick }: { open: boolean; onClose: () => void; numbers: string[]; busy: Set<string>; current: string | null; onPick: (n: string) => void }) {
  return (
    <Dialog open={open} onClose={onClose} size="md" title="اختار رقم جهاز الاستدعاء (بيجر)">
      <div className="grid gap-3">
        <p className="text-[13px] text-muted">الرقم بيظهر على طلبية المطبخ وشاشة الباس. الأجهزة الرمادي مع زباين لسه ما استلموش.</p>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">
          {numbers.map((n) => {
            const taken = busy.has(n) && n !== current;
            return (
              <button key={n} type="button" disabled={taken} onClick={() => onPick(n)} aria-pressed={n === current}
                className={cn("grid h-16 place-items-center rounded-xl border text-[22px] font-black num", n === current ? "border-primary bg-primary-soft text-primary" : taken ? "cursor-not-allowed border-line bg-surface-2 text-faint" : "border-line bg-surface hover:bg-surface-2")}>
                <span className="flex items-center gap-1"><BellRing className="size-4 opacity-60" />{n}</span>
              </button>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}

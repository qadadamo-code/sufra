// ملاحظة للطلب كله: بتطلع على طلبية المطبخ فوق الأصناف (مثلاً "حساسية مكسرات" أو "التقديم مع بعض").
// الاختيارات السريعة جاية من ملف المطعم (profile.notes.orderNotes) والمالك يقدر يغيّرها.
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { Button, Dialog } from "@/ui";
import { isAllergyNote } from "@/modules/onboarding/profile";
import { useProfile } from "@/modules/onboarding/useProfile";

/** يفصل الملاحظة لقطع (بالفاصلة أو النقطة الوسطى) عشان الأزرار تعرف إيه المختار */
export function splitNote(v: string): string[] {
  return v.split(/[·،,]/).map((s) => s.trim()).filter(Boolean);
}

/** يقلب قطعة: لو موجودة تتشال، لو مش موجودة تتضاف في الآخر */
export function toggleNotePart(v: string, part: string): string {
  const parts = splitNote(v);
  const next = parts.includes(part) ? parts.filter((p) => p !== part) : [...parts, part];
  return next.join(" · ");
}

export function OrderNoteDialog({ open, onClose, value, presets, onSave }: { open: boolean; onClose: () => void; value: string; presets: string[]; onSave: (v: string) => void }) {
  const { L } = useT();
  const profile = useProfile();
  const [text, setText] = useState(value);
  useEffect(() => { if (open) setText(value); }, [open, value]);
  const parts = splitNote(text);
  const allergy = parts.some((p) => isAllergyNote(profile, p));
  return (
    <Dialog open={open} onClose={onClose} size="md" title={L("ملاحظة للطلب كله", "Order note")}
      description={L("بتطلع على طلبية المطبخ فوق الأصناف.", "Prints on the kitchen ticket above the items.")}
      footer={<div className="flex gap-2">
        <Button variant="brass" onClick={() => onSave(text.trim())}>{L("حفظ", "Save")}</Button>
        {value ? <Button variant="ghost" onClick={() => onSave("")}>{L("مسح الملاحظة", "Clear")}</Button> : null}
      </div>}>
      <div className="grid gap-3">
        {presets.length ? (
          <div className="flex flex-wrap gap-2">
            {presets.map((p) => {
              const on = parts.includes(p);
              const warn = isAllergyNote(profile, p);
              return (
                <button key={p} type="button" aria-pressed={on} onClick={() => setText((v) => toggleNotePart(v, p))}
                  className={cn("inline-flex min-h-10 items-center gap-1 rounded-full border px-3 text-[13px] transition-colors",
                    on ? (warn ? "border-danger bg-danger-soft text-danger" : "border-brass bg-brass-soft text-brass-text") : "border-line text-ink hover:bg-surface-2")}>
                  {on ? <Check className="size-4" /> : null}{p}
                </button>
              );
            })}
          </div>
        ) : null}
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={240}
          aria-label={L("نص الملاحظة", "Note text")}
          className="w-full rounded-xl border border-line bg-surface p-3 text-[14px] text-ink outline-none focus:border-brass" />
        {allergy ? <p className="text-[13px] font-medium text-danger">{L("تنبيه حساسية: المطبخ هيشوفها بالأحمر.", "Allergy alert: the kitchen sees it in red.")}</p> : null}
      </div>
    </Dialog>
  );
}

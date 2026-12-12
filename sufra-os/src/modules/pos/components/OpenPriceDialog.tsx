// صنف بسعر مفتوح: الكاشير بيكتب السعر وملاحظة (إجبارية لو ملف المطعم بيطلبها)، والموافقة حسب «تغيير السعر».
import { useEffect, useState } from "react";
import type { MenuItem } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { formatMoney, type Units } from "@/lib/money";
import { Button, Dialog } from "@/ui";
import { useProfile } from "@/modules/onboarding/useProfile";
import { openItemProblem } from "../tillRules";
import { MoneyKeypad } from "./bits";

export function OpenPriceDialog({ item, onClose, onConfirm }: { item: MenuItem | null; onClose: () => void; onConfirm: (price: Units, note: string) => void }) {
  const { L, lang, loc } = useT();
  const profile = useProfile();
  const [price, setPrice] = useState<Units>(0 as Units);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!item) return;
    setPrice((item.price || 0) as Units);
    setNote("");
  }, [item]);
  const problem = item ? openItemProblem(profile, price, note) : null;
  const msg = problem === "price" ? L("اكتب السعر", "Enter the price") : problem === "note" ? L("الملاحظة إجبارية للصنف بسعر مفتوح", "A note is required for an open-price item") : problem === "disabled" ? L("الأصناف بسعر مفتوح مقفولة في ملف المطعم", "Open-price items are off in the restaurant profile") : null;
  const name = item ? loc(item.name) : "";
  return (
    <Dialog open={!!item} onClose={onClose} size="md" title={L("سعر مفتوح", "Open price")} description={name}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{L("إلغاء", "Cancel")}</Button><Button variant="brass" disabled={!!problem} onClick={() => onConfirm(price, note.trim())}>{L("ضيف", "Add")} {formatMoney(price, { lang })}</Button></div>}>
      <div className="grid gap-3">
        <div className="num rounded-2xl border border-line bg-surface-2 px-4 py-3 text-[30px] font-semibold" dir="ltr">{formatMoney(price, { lang, bare: true })}</div>
        <MoneyKeypad value={price} onChange={setPrice} />
        <label className="grid gap-1 text-[13px] font-semibold text-muted">
          {profile.notes.requireNoteForOpenItem ? L("ملاحظة (إجبارية)", "Note (required)") : L("ملاحظة", "Note")}
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={L("مثلاً: وزن 750 جرام، طلب خاص", "e.g. 750 g, special order")} className="h-11 rounded-xl border border-line bg-surface px-3.5 text-[15px] text-ink outline-none focus:border-primary" />
        </label>
        {msg ? <p role="alert" className="rounded-xl bg-warn-soft px-3 py-2 text-[13px] font-semibold text-warn">{msg}</p> : null}
      </div>
    </Dialog>
  );
}

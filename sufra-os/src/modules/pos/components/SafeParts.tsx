/**
 * ترحيل نقود للخزينة / استلام نقود من الخزينة (Saqr 2026-12-08): شاشة المبلغ، وصل الترحيل المسلسل، والخطوات
 * (موافقة صاحب صلاحية «ترحيل نقود بين الصندوق والخزينة» برقمه السري ← تسجيل ← طباعة الوصل ← فتح الدرج).
 */
import { useEffect, useState } from "react";
import { useApproval } from "@/auth/approval";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { Localized, Shift, StaffRequest } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { formatMoney, type Units } from "@/lib/money";
import { printNode } from "@/lib/receipt";
import { formatStamp } from "@/lib/receipt/model";
import { AnimatedMoney, Button, Dialog, Input, useToast } from "@/ui";
import { listsOf } from "@/modules/cc/lib";
import { printOf } from "@/modules/cc/print/setup";
import { queueNodePrint, viaStation } from "@/modules/cc/print/station";
import { openCashDrawer } from "../drawer";
import { recordSafeMove, SAFE_LABEL, safeMoveOf, type SafeDir } from "../safeMoves";
import { MoneyKeypad } from "./bits";

const CSS = `
.sfs{background:#fff;color:#000;font-family:"IBM Plex Sans Arabic",system-ui,sans-serif;font-size:11px;line-height:1.35;width:80mm;padding:2mm 1.5mm;box-sizing:border-box}
.sfs .n{font-family:"IBM Plex Mono",ui-monospace,monospace;direction:ltr;unicode-bidi:isolate;white-space:nowrap}
.sfs h1{font-size:14px;margin:0;text-align:center}
.sfs .row{display:flex;justify-content:space-between;gap:2mm}
.sfs .big{font-weight:700;font-size:15px}
.sfs .hr{border-top:1px dashed #000;margin:1.5mm 0}
.sfs .sig{margin-top:6mm;display:flex;justify-content:space-between;gap:4mm}
.sfs .sig span{flex:1;border-top:1px solid #000;padding-top:.5mm;text-align:center}
`;

/** وصل الترحيل (مسلسل) */
export function SafeReceiptView({ row, restaurant, lang }: { row: StaffRequest; restaurant: Localized; lang: "ar" | "en" }) {
  const d = safeMoveOf(row);
  const L = (ar: string, en: string) => (lang === "ar" ? ar : en);
  const Row = ({ l, v }: { l: string; v: string }) => (
    <div className="row"><span>{l}</span><span className="n">{v}</span></div>
  );
  return (
    <div className="sfs" dir={lang === "ar" ? "rtl" : "ltr"}>
      <style>{CSS}</style>
      <h1>{restaurant[lang]}</h1>
      <h1>{SAFE_LABEL[d.dir]}</h1>
      <div className="hr" />
      <Row l={L("وصل رقم", "Receipt no.")} v={String(d.no)} />
      <Row l={L("التاريخ", "Date")} v={formatStamp(d.at)} />
      <Row l={L("الجهاز", "Device")} v={`${d.deviceName}${d.deviceCode ? ` (${d.deviceCode})` : ""}`} />
      {d.day ? <Row l={L("يوم الشغل", "Work day")} v={d.day} /> : null}
      {d.source === "dayclose" ? <div>{L("ترحيل إقفال اليوم", "Day close transfer")}</div> : null}
      {d.counted != null ? <Row l={L("المعدود في الصندوق", "Counted in box")} v={formatMoney(d.counted, { lang, bare: true })} /> : null}
      {d.kept != null ? <Row l={L("اللي فضل في الصندوق", "Kept in box")} v={formatMoney(d.kept, { lang, bare: true })} /> : null}
      <div className="hr" />
      <div className="row big"><span>{L("المبلغ", "Amount")}</span><span className="n">{formatMoney(d.amount, { lang, bare: true })}</span></div>
      {d.note ? <div>{L("ملاحظة", "Note")}: {d.note}</div> : null}
      <div className="hr" />
      <Row l={L("الكاشير", "Cashier")} v={d.byName} />
      <Row l={L("الموافقة", "Approved by")} v={d.approvedByName} />
      {row.status === "pending" ? <div>{L("في الطريق للخزينة: أمين الخزينة يأكد الاستلام", "On the way: the safe keeper confirms receipt")}</div> : null}
      <div className="sig"><span>{L("المسلّم", "Handed by")}</span><span>{L("المستلم", "Received by")}</span></div>
    </div>
  );
}

/** المبلغ والملاحظة */
export function SafeMoveDialog({ dir, max, onClose, onDone }: { dir: SafeDir | null; max?: Units | null; onClose: () => void; onDone: (amount: Units, note: string) => void }) {
  const { L, lang } = useT();
  const [amount, setAmount] = useState<Units>(0);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (dir) (setAmount(0), setNote(""));
  }, [dir]);
  const over = dir === "toSafe" && max != null && amount > max;
  return (
    <Dialog
      open={!!dir}
      onClose={onClose}
      size="sm"
      title={dir ? SAFE_LABEL[dir] : ""}
      footer={
        <Button size="lg" block disabled={!amount || over} onClick={() => onDone(amount, note)}>
          {`${L("سجّل واطبع الوصل", "Record & print")} ${formatMoney(amount, { lang })}`}
        </Button>
      }
    >
      <div className="grid gap-4">
        <div className="rounded-2xl bg-surface-2 px-4 py-2 text-center">
          <AnimatedMoney value={amount} className="text-[28px] font-semibold" />
        </div>
        {over ? <p className="text-center text-[13px] text-danger">{L("المبلغ أكبر من الكاش اللي في الصندوق", "More than the cash in the box")}</p> : null}
        <MoneyKeypad value={amount} onChange={setAmount} />
        <Input label={L("ملاحظة (اختياري)", "Note (optional)")} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </Dialog>
  );
}

/** approve → record → print the receipt → kick the drawer. Returns the row, or null when cancelled. */
export function useSafeMoveFlow() {
  const db = useDb();
  const approve = useApproval();
  const { toast } = useToast();
  const { L, lang } = useT();
  const { restaurant, staff, branchId: sessionBranch } = useSession();
  const mfgSettings = useLive("mfgSettings").data[0] ?? null;
  return async (x: { dir: SafeDir; amount: Units; device: StaffRequest; shift: Shift | null; source: "shift" | "dayclose"; day?: string | null; counted?: Units | null; kept?: Units | null; note: string; kick?: boolean; approver?: { id: string; name: string } }): Promise<StaffRequest | null> => {
    const who = x.approver ?? (await approve({ kind: "safe.move" }, `${SAFE_LABEL[x.dir]} ${formatMoney(x.amount, { lang })}`, undefined, x.note));
    if (!who) return null;
    const branchId = x.shift?.branchId ?? x.device.branchId ?? sessionBranch ?? null;
    try {
      const row = await recordSafeMove(db, { ...x, branchId, by: { id: staff?.id ?? null, name: staff?.name ?? "" }, approver: { id: who.id, name: who.name } });
      const setup = printOf(listsOf(mfgSettings), branchId);
      if (restaurant) {
        const node = <SafeReceiptView row={row} restaurant={restaurant.name} lang={lang} />;
        const printer = viaStation(setup, setup.receiptPrinterId);
        if (!printer) printNode(node, "80");
        else void queueNodePrint(db, printer, node, staff?.id ?? null).catch(() => printNode(node, printer.paper ?? "80"));
      }
      if (x.kick !== false) void openCashDrawer(db, setup, staff?.id ?? null).catch(() => undefined);
      toast({ tone: "success", title: L(`اتسجل وصل رقم ${safeMoveOf(row).no}`, `Receipt ${safeMoveOf(row).no} recorded`), description: row.status === "pending" ? L("في الطريق للخزينة لحد ما أمين الخزينة يأكد", "On the way until the safe keeper confirms") : undefined });
      return row;
    } catch (e) {
      toast({ tone: "error", title: L("تعذر التسجيل", "Could not record"), description: e instanceof Error ? e.message : String(e) });
      return null;
    }
  };
}

/**
 * إعدادات صندوق جهاز الكاشير (Saqr 2026-12-08): حساب الصندوق في الشجرة، المبلغ اللي يفضل في الصندوق عند إقفال اليوم،
 * حد التنبيه والحد الأقصى للكاش، الترحيل للحسابات مباشر أو يدوي، وتأكيد الاستلام في الخزينة.
 */
import { HelpLabel } from "../Help";
import { useState } from "react";
import { Wallet } from "lucide-react";
import { useDb, useLive, useRow } from "@/data/hooks";
import type { StaffRequest } from "@/data/types";
import { major, UNITS_PER_MAJOR, type Units } from "@/lib/money";
import { Button, Input, Segmented, Switch, useToast } from "@/ui";
import { Confirm } from "../finance/ui";
import { BOX_LINK } from "../finance/posSync";
import { boxOf, type BoxSettings } from "@/modules/pos/safeMoves";
import { setDevice } from "./model";

const toPounds = (u: Units | null | undefined) => (u ? String(u / UNITS_PER_MAJOR) : "");
const fromPounds = (v: string): Units | null => (v.trim() && Number(v) > 0 ? major(Number(v)) : null);

/** opens the device's box account under خزائن الفروع, linked to the device */
export async function openBoxAccount(db: ReturnType<typeof useDb>, r: StaffRequest) {
  const { addMoneyAccount } = await import("../finance/treasuryOps");
  const d = boxOf(r)!;
  const acc = await addMoneyAccount(db, { kind: "cash", name: `صندوق كاشير ${d.name}`, branchId: r.branchId, note: "صندوق جهاز الكاشير (اعدادات التشغيل > الكاشير)", link: { type: BOX_LINK, id: r.id }, parentKey: "cash.floats" });
  await setDevice(db, r, { boxAccountId: acc.id } as never);
  return acc;
}

/** «نعمل له حساب صندوق كاشير في شجرة الحسابات؟» after a cashier device is defined */
export function AskBoxAccount({ row, onDone }: { row: StaffRequest | null; onDone: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const d = boxOf(row);
  return (
    <Confirm
      open={!!row}
      onClose={onDone}
      confirmLabel="اعمل الحساب"
      title={`نعمل حساب صندوق كاشير لـ «${d?.name ?? ""}» في شجرة الحسابات؟`}
      description="الحساب بيتعمل تحت «عهد الكاشير» باسم الجهاز، وكاش كل وردية على الجهاز ده بيتقيد عليه. الترحيل للخزينة والاستلام منها بيبقى بين الصندوق ده وخزينة الفرع."
      onConfirm={() => {
        if (row)
          void openBoxAccount(db, row).then(
            (a) => toast({ tone: "success", title: `اتعمل حساب ${a.name.ar}`, description: `كود ${a.code}` }),
            (e) => toast({ tone: "error", title: "تعذر عمل الحساب", description: e instanceof Error ? e.message : String(e) }),
          );
        onDone();
      }}
    />
  );
}

export function BoxSettingsRow({ row: first, readOnly }: { row: StaffRequest; readOnly: boolean }) {
  const db = useDb();
  const { toast } = useToast();
  // the live row: the switches show what was just saved (Saqr 12-09: «الزر معلق»)
  const live = useRow("staffRequests", first.id).data;
  const row = live && live.id === first.id ? live : first;
  const d = boxOf(row)!;
  const accounts = useLive("finAccounts").data;
  const acc = accounts.find((a) => a.linkType === BOX_LINK && a.linkId === row.id) ?? null;
  const [busy, setBusy] = useState(false);
  const save = (patch: BoxSettings) => void setDevice(db, row, patch as never);
  const money = (key: "keepInBox" | "cashAlert" | "cashMax", label: string, hint: string) => (
    <Input label={label} hint={hint} type="number" inputMode="decimal" dir="ltr" className="num" defaultValue={toPounds(d[key])} disabled={readOnly}
      onBlur={(e) => { const v = fromPounds(e.target.value); if (v !== (d[key] ?? null)) save({ [key]: v }); }} />
  );
  return (
    <div className="grid gap-3 rounded-xl bg-surface-2 p-3">
      <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
        <Wallet className="size-4 text-primary" />
        <b>صندوق الجهاز:</b>
        {acc ? <span>{acc.code} · {acc.name.ar}</span> : <span className="text-warn">مفيش حساب صندوق في الشجرة (الكاش بيتقيد على خزينة الفرع)</span>}
        {!acc && !readOnly ? (
          <Button size="sm" variant="secondary" loading={busy} onClick={() => { setBusy(true); void openBoxAccount(db, row).then((a) => toast({ tone: "success", title: `اتعمل حساب ${a.name.ar}` }), (e) => toast({ tone: "error", title: "تعذر عمل الحساب", description: e instanceof Error ? e.message : String(e) })).finally(() => setBusy(false)); }}>
            اعمل حساب صندوق
          </Button>
        ) : null}
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {money("keepInBox", "المبلغ اللي يفضل في الصندوق", "القيمة التلقائية عند إقفال اليوم")}
        {money("cashAlert", "حد التنبيه للكاش", "الكاشير يشوف تنبيه «رحّل للخزينة»")}
        {money("cashMax", "الحد الأقصى للكاش", "تنبيه أحمر لازم يترحّل")}
      </div>
      <div className="grid gap-2 sm:grid-cols-2 sm:items-center">
        <div>
          <p className="mb-1 text-[13px] font-semibold">الترحيل للحسابات</p>
          <Segmented size="sm" label="الترحيل للحسابات" value={d.postMode === "manual" ? "manual" : "direct"} onChange={(v) => !readOnly && save({ postMode: v as "direct" | "manual" })}
            options={[{ value: "direct", label: "مباشر من مدير الكاشير" }, { value: "manual", label: "يدوي من المحاسبين" }]} />
        </div>
        <Switch checked={!!d.safeConfirm} disabled={readOnly} onChange={(on) => save({ safeConfirm: on })} label={<HelpLabel label="تأكيد الاستلام في الخزينة" help="الترحيل يفضل «في الطريق» لحد ما أمين الخزينة يأكد المبلغ برقمه السري، والفرق يتسجل فرق خزينة." />} />
      </div>
    </div>
  );
}

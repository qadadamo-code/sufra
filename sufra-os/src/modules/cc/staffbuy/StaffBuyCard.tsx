/** ملف الموظف > الشراء من المطعم (Saqr 2026-12-04): يقدر يشتري على حسابه، الخصم والفئات، الحد الشهري، ووجبة الوردية. */
import { useState } from "react";
import { Check, Save, ShoppingBag } from "lucide-react";
import { useDb } from "@/data/hooks";
import type { Membership } from "@/data/types";
import { cn } from "@/lib/cn";
import { major } from "@/lib/money";
import { Button, Card, CardHeader, Input, Switch, useToast } from "@/ui";
import { useMenu } from "@/modules/pos/usePos";
import type { FileData } from "../hr/model";
import { saveFile } from "../hr/ops";
import type { Hrx } from "../hr/useHrx";
import { rulesOf, type BuyRules } from "./model";
import { saveProfile } from "./ops";

const toEgp = (u: number) => (u ? String(u / 100_000) : "");

export function StaffBuyCard({ hrx, member, file, edit }: { hrx: Hrx; member: Membership; file: FileData; edit: boolean }) {
  const db = useDb();
  const { toast } = useToast();
  const menu = useMenu();
  const [r, setR] = useState<BuyRules>(rulesOf(file.buy));
  const [limit, setLimit] = useState(toEgp(r.limit));
  const [meal, setMeal] = useState(toEgp(r.meal));
  const [busy, setBusy] = useState(false);
  const put = (p: Partial<BuyRules>) => setR({ ...r, ...p });
  const phones = [member.phone ?? "", file.phone].filter((p) => p.trim());
  const save = async () => {
    const rules: BuyRules = { ...r, pct: Math.max(0, Math.min(100, Number(r.pct) || 0)), limit: major(Number(limit) || 0), meal: major(Number(meal) || 0) };
    if (rules.on && !phones.length) return toast({ tone: "warn", title: "حط رقم موبايل للموظف الأول", description: "الكاشير بيتعرف على الموظف من رقمه" });
    if (rules.on && !rules.allCats && !rules.catIds.length) return toast({ tone: "warn", title: "اختار فئة واحدة على الأقل للخصم، أو خلي الخصم على كل الفئات" });
    setBusy(true);
    try {
      await saveFile(db, hrx, member.id, { buy: rules });
      await saveProfile(db, member.id, { name: member.name, phones, finEmployeeId: file.finEmployeeId, branchId: member.branchIds[0] ?? null }, rules);
      toast({ tone: "success", title: "تم الحفظ" });
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحفظ", description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader icon={<ShoppingBag />} title="الشراء من المطعم" subtitle="الموظف يشتري على حسابه والمبلغ يتخصم من مرتبه. الكاشير بيختاره زي الزبون برقم موبايله أو بكلمة «موظف» واسمه، والموظف بيوافق بالرقم السري من جهازه." action={edit ? <Button size="sm" icon={<Save />} loading={busy} onClick={save}>حفظ</Button> : null} />
      <div className="grid gap-3 px-5 pb-5">
        <Switch label="يقدر يشتري على حسابه" checked={r.on} disabled={!edit} onChange={(on) => put({ on })} />
        {r.on ? (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <Input label="خصم الموظف %" inputMode="decimal" dir="ltr" disabled={!edit} value={String(r.pct || "")} onChange={(e) => put({ pct: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} />
              <Input label="حد الشراء في الشهر (جنيه)" inputMode="decimal" dir="ltr" disabled={!edit} value={limit} onChange={(e) => setLimit(e.target.value.replace(/[^\d.]/g, ""))} hint="فاضي = من غير حد" />
              <Input label="وجبة الوردية لحد (جنيه)" inputMode="decimal" dir="ltr" disabled={!edit} value={meal} onChange={(e) => setMeal(e.target.value.replace(/[^\d.]/g, ""))} hint="مجانية في اليوم لحد القيمة دي ومش عليها خصم. فاضي = مفيش" />
            </div>
            <Switch label="الخصم على كل الفئات" checked={r.allCats} disabled={!edit} onChange={(allCats) => put({ allCats })} />
            {!r.allCats ? (
              <div className="flex flex-wrap gap-2">
                {menu.cats.map((c) => {
                  const on = r.catIds.includes(c.id);
                  return (
                    <button key={c.id} type="button" disabled={!edit} onClick={() => put({ catIds: on ? r.catIds.filter((x) => x !== c.id) : [...r.catIds, c.id] })}
                      className={cn("inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-semibold", on ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface")}>
                      {on ? <Check className="size-4" /> : null}
                      {c.name.ar || c.name.en}
                    </button>
                  );
                })}
              </div>
            ) : null}
            <p className="text-[12.5px] text-muted">{phones.length ? `الكاشير هيتعرف عليه من: ${phones.join(" أو ")}` : "مفيش رقم موبايل للموظف: حطه في المستخدمين أو «تليفون إضافي» فوق."}</p>
            {/* Saqr 2026-12-09: يبان في بياناته إن فواتيره على حساب الراتب */}
            {file.finEmployeeId ? (
              <p className="rounded-xl bg-primary-soft px-3 py-2 text-[13px] font-semibold text-primary">
                الفواتير اللي على حسابه بتتسجل فوراً على حساب الراتب بتاعه «{hrx.finById.get(file.finEmployeeId)?.name ?? member.name}» (سلف وعهد الموظفين) وبتتخصم من مرتبه، وكمان العجز في وردياته.
              </p>
            ) : (
              <p className="rounded-xl bg-danger-soft px-3 py-2 text-[13px] font-semibold text-danger">
                الموظف مش مربوط بموظف في الرواتب: اربطه من تبويب الراتب («ربط بموظف في الرواتب») علشان فواتيره تتسجل على حساب راتبه وتتخصم من مرتبه.
              </p>
            )}
          </>
        ) : null}
      </div>
    </Card>
  );
}

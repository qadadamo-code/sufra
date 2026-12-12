/**
 * توزيع البقشيش على اللي اشتغلوا في الوردية: بالتساوي، بالساعات (من البصمة) × نقاط الدور، أو بالنقاط بس.
 * الإعدادات من ملف المطعم > الكاشير > البقشيش؛ الحساب كله في tillRules.poolTips.
 */
import { useMemo, useState } from "react";
import { HandCoins } from "lucide-react";
import { useDb, useLive } from "@/data/hooks";
import type { Shift } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { formatMoney, major, type Units } from "@/lib/money";
import { nowIso } from "@/lib/time";
import { Button, Card, CardHeader, useToast } from "@/ui";
import { useProfile } from "@/modules/onboarding/useProfile";
import { hoursFromPunches, poolTips } from "../tillRules";

const POOLING_AR = { none: "من غير توزيع", equal: "بالتساوي", hours: "بالساعات × نقاط الدور", points: "بنقاط الدور" } as const;

export function TipPoolCard({ shift, tips }: { shift: Shift; /** بقشيش الفيزا/المحافظ في الوردية (Z) */ tips: Units }) {
  const { L, lang } = useT();
  const db = useDb();
  const { toast } = useToast();
  const cfg = useProfile().pos.tips;
  const [jar, setJar] = useState("");
  const members = useLive("memberships").data;
  const punches = useLive("attendancePunches", { gte: { at: shift.openedAt } }).data;
  const to = shift.closedAt ?? nowIso();
  const total = (tips + major(Number(jar) || 0)) as Units;
  const res = useMemo(() => {
    const hours = hoursFromPunches(punches, shift.openedAt, to);
    const workers = members
      .filter((m) => m.active && (!m.branchIds?.length || !shift.branchId || m.branchIds.includes(shift.branchId)))
      // بالتساوي / بالنقاط: اللي بصم في الوردية بس لو فيه بصمة، وإلا كل الفريق
      .filter((m) => !hours.size || hours.has(m.id))
      .map((m) => ({ id: m.id, name: m.name, role: m.role, hours: hours.get(m.id) ?? 0 }));
    return poolTips(total, workers, cfg);
  }, [members, punches, shift.openedAt, shift.branchId, to, total, cfg]);
  if (!cfg.on || cfg.pooling === "none") return null;
  const save = async () => {
    await db.audit("tips.payout", "shifts", shift.id, { pooling: cfg.pooling, total, house: res.house, payouts: res.payouts.map((p) => ({ id: p.id, name: p.name, role: p.role, hours: p.hours, amount: p.amount })) });
    toast({ tone: "success", title: L("التوزيع اتسجل", "Tip payout recorded") });
  };
  return (
    <Card>
      <CardHeader icon={<HandCoins />} title={L("توزيع البقشيش", "Tip pooling")} subtitle={`${POOLING_AR[cfg.pooling]}${cfg.houseCutPct ? ` · ${L("نصيب المحل", "house")} ${cfg.houseCutPct}%` : ""}`} />
      <div className="grid gap-3 px-5 pb-5">
        <label className="flex items-center justify-between gap-3 text-[13.5px] font-semibold text-muted">
          <span>{L("بقشيش الفيزا والمحافظ", "Card & wallet tips")} <span className="num text-ink">{formatMoney(tips, { lang })}</span></span>
          <span className="flex items-center gap-2">
            {L("+ صندوق الكاش", "+ cash jar")}
            <input inputMode="decimal" dir="ltr" value={jar} onChange={(e) => setJar(e.target.value.replace(/[^0-9.]/g, ""))} aria-label={L("بقشيش الكاش", "Cash tips")} className="num h-10 w-24 rounded-xl border border-line bg-surface px-2 text-ink outline-none focus:border-primary" />
          </span>
        </label>
        {res.payouts.length ? (
          <table className="w-full text-[13.5px]">
            <thead className="text-muted">
              <tr><th className="text-start font-semibold">{L("الاسم", "Name")}</th><th className="text-start font-semibold">{L("الساعات", "Hours")}</th><th className="text-end font-semibold">{L("نصيبه", "Share")}</th></tr>
            </thead>
            <tbody>
              {res.payouts.map((p) => (
                <tr key={p.id} className="border-t border-line">
                  <td className="py-1.5">{p.name}</td>
                  <td className="num">{p.hours.toFixed(2)}</td>
                  <td className="num text-end font-semibold">{formatMoney(p.amount, { lang })}</td>
                </tr>
              ))}
              {res.house ? <tr className="border-t border-line text-muted"><td className="py-1.5">{L("نصيب المحل والكسور", "House & leftover")}</td><td /><td className="num text-end">{formatMoney(res.house, { lang })}</td></tr> : null}
            </tbody>
          </table>
        ) : (
          <p className="text-[13.5px] text-muted">{L("مفيش حد مستحق في الوردية دي (راجع الأدوار والبصمة).", "Nobody eligible in this shift (check roles and punches).")}</p>
        )}
        <Button variant="secondary" disabled={!total || !res.payouts.length} onClick={() => void save()}>{L("سجّل التوزيع", "Record payout")}</Button>
      </div>
    </Card>
  );
}

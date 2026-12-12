import { useMemo, useState } from "react";
import { Network, Scale, Store } from "lucide-react";
import { useSession } from "@/auth/session";
import type { NetworkSettings } from "@/data/loyaltyTypes";
import { useT } from "@/i18n/i18n";
import { formatMoney } from "@/lib/money";
import { Badge, Button, Segmented, Switch, useToast } from "@/ui";
import { MoneyInput, NumberInput, Section } from "@/modules/marketing/ui";
import { growthStore, useGrowth } from "../store";
import { nextMemberStatus, periodOf, poolSummary, settle } from "../network";
import { Kv, ReadOnlyNote } from "../bits";

export default function NetworkPage() {
  const { L, lang, loc } = useT();
  const { can } = useSession();
  const { toast } = useToast();
  const state = useGrowth();
  const editable = can("marketing.manage");
  const n = state.settings.network;
  const money = (u: number) => formatMoney(u, { lang });
  const set = (x: Partial<NetworkSettings>) => growthStore.update((s) => ({ ...s, settings: { ...s.settings, network: { ...s.settings.network, ...x } } }), { actor: "manager", action: "network.settings", detail: Object.keys(x).join(",") });

  const periods = useMemo(() => {
    const ps = new Set(state.txns.filter((t) => t.wallet === "network").map((t) => periodOf(t.at, n.settlementCadence)));
    return [...ps].sort().reverse().slice(0, 6);
  }, [state.txns, n.settlementCadence]);
  const [period, setPeriod] = useState<string | null>(null);
  const cur = period && periods.includes(period) ? period : periods[0] ?? periodOf(new Date().toISOString(), n.settlementCadence);
  const lines = useMemo(() => settle(state.txns, cur, n), [state.txns, cur, n]);
  const pool = poolSummary(lines);
  const nameOf = (rid: string) => {
    const m = state.networkMembers.find((x) => x.restaurantId === rid);
    return m ? loc(m.name) : rid === state.restaurantId ? L("مطعمك", "Your restaurant") : rid;
  };
  const memberAct = (rid: string, action: "accept" | "suspend" | "resume") => {
    try {
      growthStore.update((s) => ({ ...s, networkMembers: s.networkMembers.map((m) => (m.restaurantId === rid ? { ...m, status: nextMemberStatus(m.status, action) } : m)) }), { actor: "manager", action: `network.${action}`, detail: rid });
    } catch {
      toast({ title: L("مينفعش", "Not allowed"), tone: "error" });
    }
  };
  const mode = state.settings.points.network;

  return (
    <div className="grid gap-5">
      <ReadOnlyNote show={!editable} />
      {mode === "restaurant" ? <p className="rounded-xl bg-surface-2 px-3 py-2 text-[13px]">{L("النقاط شغالة على مطعمك بس — شغّل «الاتنين» أو «الشبكة» من صفحة النقاط.", "Points are restaurant-only — switch to “both” or “network” on the Points page.")}</p> : null}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Section title={L("التسوية بين المطاعم", "Inter-restaurant settlement")} subtitle={L("اللي اتكسب يتموّل، واللي اتصرف يتعوّض ناقص رسوم الشبكة", "Earned points are funded; burned points are reimbursed minus the network fee")} icon={<Scale />} action={
          <Segmented<string> label={L("الفترة", "Period")} value={cur} onChange={setPeriod} options={(periods.length ? periods : [cur]).map((p) => ({ value: p, label: p }))} />
        }>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-[13px]">
              <thead><tr className="text-muted"><th className="py-2 text-start font-medium">{L("المطعم", "Restaurant")}</th><th className="text-end font-medium">{L("نقاط اتكسبت", "Earned")}</th><th className="text-end font-medium">{L("نقاط اتصرفت", "Burned")}</th><th className="text-end font-medium">{L("تمويل", "Funding")}</th><th className="text-end font-medium">{L("تعويض", "Reimburse")}</th><th className="text-end font-medium">{L("رسوم", "Fee")}</th><th className="text-end font-medium">{L("الصافي", "Net")}</th></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.restaurantId} className="border-t border-line">
                    <td className="py-2 font-semibold">{nameOf(l.restaurantId)}</td>
                    <td className="num text-end">{l.earnedPoints.toLocaleString()}</td>
                    <td className="num text-end">{l.burnedPoints.toLocaleString()}</td>
                    <td className="num text-end">{money(l.earnedFunding)}</td>
                    <td className="num text-end">{money(l.burnedValue)}</td>
                    <td className="num text-end">{money(l.fee)}</td>
                    <td className={`num text-end font-bold ${l.net >= 0 ? "text-ok" : "text-danger"}`}>{money(l.net)}</td>
                  </tr>
                ))}
                {lines.length === 0 ? <tr><td colSpan={7} className="py-6 text-center text-muted">{L("مفيش حركة شبكة في الفترة دي", "No network activity in this period")}</td></tr> : null}
              </tbody>
            </table>
          </div>
          <div className="mt-3 grid gap-x-6 sm:grid-cols-2">
            <Kv k={L("قيمة نقاط اتصدرت", "Issued value")} v={money(pool.issuedValue)} />
            <Kv k={L("اتصرف للمطاعم", "Paid out")} v={money(pool.paidOutValue)} />
            <Kv k={L("رسوم سُفرة", "Sufra fees")} v={money(pool.fees)} />
            <Kv k={L("تغيّر الالتزام", "Liability change")} v={money(pool.liabilityChange)} />
          </div>
          <div className="mt-2"><Badge tone={pool.balanced ? "ok" : "danger"} dot>{pool.balanced ? L("الحسابات متوازنة", "Balanced") : L("في فرق — راجع", "Out of balance")}</Badge></div>
        </Section>

        <div className="grid content-start gap-5">
          <Section title={L("مطاعم الشبكة", "Network restaurants")} icon={<Store />}>
            <ul className="grid gap-2">
              {state.networkMembers.map((m) => (
                <li key={m.restaurantId} className="flex items-center gap-2 rounded-2xl border border-line p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{loc(m.name)}</p>
                    <p className="text-[12px] text-muted">{m.area} · {m.earn ? L("بيكسّب", "earn") : ""} {m.burn ? L("· بيصرف", "· burn") : ""}</p>
                  </div>
                  <Badge size="sm" tone={m.status === "active" ? "ok" : m.status === "invited" ? "info" : "warn"}>{m.status}</Badge>
                  {editable && m.status === "invited" ? <Button size="sm" onClick={() => memberAct(m.restaurantId, "accept")}>{L("قبول", "Accept")}</Button> : null}
                  {editable && m.status === "active" && m.restaurantId !== state.restaurantId ? <Button size="sm" variant="ghost" onClick={() => memberAct(m.restaurantId, "suspend")}>{L("إيقاف", "Suspend")}</Button> : null}
                  {editable && m.status === "suspended" ? <Button size="sm" variant="soft" onClick={() => memberAct(m.restaurantId, "resume")}>{L("رجوع", "Resume")}</Button> : null}
                </li>
              ))}
            </ul>
          </Section>
          <Section title={L("إعدادات الشبكة", "Network settings")} icon={<Network />}>
            <fieldset disabled={!editable} className="grid gap-3">
              <div className="grid grid-cols-2 gap-3">
                <NumberInput label={L("نقاط شبكة", "Network points")} value={n.networkEarnPoints} onChange={(x) => set({ networkEarnPoints: Math.max(0, Math.round(x)) })} />
                <MoneyInput label={L("لكل", "Per")} value={n.networkEarnSpend} onChange={(u) => set({ networkEarnSpend: u })} />
                <MoneyInput label={L("قيمة النقطة", "Point value")} value={n.networkPointValue} onChange={(u) => set({ networkPointValue: u })} />
                <NumberInput label={L("رسوم الشبكة", "Network fee")} suffix="%" step={0.5} value={n.networkFeeBp / 100} onChange={(x) => set({ networkFeeBp: Math.max(0, Math.round(x * 100)) })} />
              </div>
              <Segmented<NetworkSettings["settlementCadence"]> label={L("التسوية", "Settlement")} value={n.settlementCadence} onChange={(v) => set({ settlementCadence: v })} options={[{ value: "weekly", label: L("أسبوعي", "Weekly") }, { value: "monthly", label: L("شهري", "Monthly") }]} />
              <Switch checked={state.networkMembers.some((m) => m.restaurantId === state.restaurantId && m.burn)} onChange={(v) => growthStore.update((s) => ({ ...s, networkMembers: s.networkMembers.map((m) => (m.restaurantId === s.restaurantId ? { ...m, burn: v } : m)) }), { actor: "manager", action: "network.burn", detail: String(v) })} label={L("اقبل نقاط الشبكة عندي", "Accept network points here")} />
            </fieldset>
          </Section>
        </div>
      </div>
    </div>
  );
}

/** بيانات شاشة مشرف المندوبين وشاشة المندوب (Saqr 2026-12-02): طلبات التوصيل النهارده والمفتوحة، والمندوبين ومواقعهم، والقواعد. */
import { useEffect, useMemo, useState } from "react";
import { useLive } from "@/data/hooks";
import type { Check, Order, OrderItem } from "@/data/types";
import { useSession } from "@/auth/session";
import { startOfDay } from "@/lib/time";
import { DRIVER, driverOf } from "../finance/delivery";
import { listsOf } from "../lib";
import { printOf } from "../print/setup";
import { branchPoint, driverRulesOf, lateOf, readyAtOf, stageOf, type Late, type Stage } from "./rules";

export interface DRow { o: Order; c: Check | null; stage: Stage; readyAt: string | null; late: Late; mins: number; due: number; /** الفاتورة بالكامل (Saqr 2026-12-03) */ total: number; cust: string; phone: string }

export function useDispatch(days = 1) {
  const { branchId, branches } = useSession();
  const since = useMemo(() => new Date(startOfDay().getTime() - (days - 1) * 86_400_000).toISOString(), [days]);
  const br = branchId ? { branchId } : {};
  const recent = useLive("orders", { where: { mode: "delivery", ...br }, gte: { openedAt: since } }).data;
  const older = useLive("orders", { where: { mode: "delivery", status: "open", ...br } }).data;
  const orders = useMemo(() => {
    const m = new Map<string, Order>();
    for (const o of [...recent, ...older]) if (o.status !== "void") m.set(o.id, o);
    return [...m.values()];
  }, [recent, older]);
  const checkIds = [...new Set(orders.map((o) => o.checkId).filter((x): x is string => !!x))];
  const checks = useLive("checks", { where: { id: checkIds.length ? checkIds : ["-"] } }, { enabled: checkIds.length > 0 }).data;
  const items = useLive("orderItems", { where: { orderId: orders.length ? orders.map((o) => o.id) : ["-"] } }, { enabled: orders.length > 0 }).data;
  const customers = useLive("customers").data;
  const drivers = useLive("finDocs").data.filter((d) => d.kind === DRIVER && d.status === "active" && driverOf(d).role === "driver" && (!branchId || !d.branchId || d.branchId === branchId));
  const locations = useLive("driverLocations").data;
  const settings = useLive("mfgSettings").data[0];
  const rules = driverRulesOf(printOf(listsOf(settings), branchId).driverRules);
  // الفروع من الداتا مباشرة (الجلسة بتحتفظ بنسخة من وقت الدخول، فلوكيشن الفرع الجديد ما كانش بيظهر، Saqr 9:40)
  const liveBranches = useLive("branches").data;
  const branch = liveBranches.find((b) => b.id === branchId) ?? branches.find((b) => b.id === branchId) ?? liveBranches[0] ?? branches[0] ?? null;
  const origin = useLive("settings").data[0]?.delivery?.origin ?? null;
  const shop = branchPoint(branch) ?? origin;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);
  const rows = useMemo<DRow[]>(() => {
    const byCheck = new Map(checks.map((c) => [c.id, c]));
    const byCust = new Map(customers.map((c) => [c.id, c]));
    const byOrder = new Map<string, OrderItem[]>();
    for (const i of items) byOrder.set(i.orderId, [...(byOrder.get(i.orderId) ?? []), i]);
    return orders.map((o) => {
      const its = byOrder.get(o.id) ?? [];
      const stage = stageOf(o, its);
      const readyAt = readyAtOf(its);
      const c = (o.checkId ? byCheck.get(o.checkId) : null) ?? null;
      const cu = byCust.get(o.customerId ?? c?.customerId ?? "");
      const { late, mins } = lateOf(o, stage, readyAt, rules, now);
      return { o, c, stage, readyAt, late, mins, due: c ? Math.max(0, c.total - (c.paid ?? 0)) : 0, total: c?.total ?? 0, cust: cu?.name ?? "", phone: cu?.phone ?? "" };
    });
  }, [orders, checks, items, customers, rules.lateRoadMin, rules.latePickupMin, rules.unassignedMin, now]); // eslint-disable-line react-hooks/exhaustive-deps
  return { rows, drivers, locations, rules, shop, branch, now };
}

/** the location row of a driver (by the login user linked to him) */
export const locOf = <L extends { driverId: string }>(locations: L[], memberId: string | null | undefined) => (memberId ? locations.find((l) => l.driverId === memberId) ?? null : null);
export const STAGE_LABEL: Record<Stage, string> = { new: "لسه ما دخلش المطبخ", kitchen: "في المطبخ", pass: "جاهز للاستلام", road: "في الطريق", delivered: "اتسلم" };

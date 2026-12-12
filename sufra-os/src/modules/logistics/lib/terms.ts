/**
 * The terms & conditions engine: the platform's default terms, checks on a carrier's own version, late penalties
 * charged in tiers up to a cap, damage / loss / temperature liability, waiting time, no-shows, and the settlement lines
 * that follow from a finished shipment.
 *
 * The responsibility matrix in the terms says whose fault each event is by default. A dispute can decide otherwise.
 * Pure. Tested in logistics.test.ts.
 */
import type { Localized } from "@/data/types";
import type { EntryType, LateTier, LiabilityEvent, PartyKind, PartyRef, ShipmentData, TermsData } from "@/data/logisticsTypes";
import { major, pctOf, type Units } from "@/lib/money";

export const PARTY_LABEL: Record<PartyKind, Localized> = {
  carrier: { ar: "شركة الشحن", en: "Carrier" },
  supplier: { ar: "المورد", en: "Supplier" },
  restaurant: { ar: "المطعم", en: "Restaurant" },
  platform: { ar: "سُفرة", en: "Sufra" },
};

export const EVENT_LABEL: Record<LiabilityEvent, Localized> = {
  late_pickup: { ar: "تأخير الاستلام من المورد", en: "Late pickup" },
  late_delivery: { ar: "تأخير التسليم للمطعم", en: "Late delivery" },
  damage_in_transit: { ar: "تلف أثناء النقل", en: "Damage in transit" },
  packing_fault: { ar: "تغليف سيء من المورد", en: "Poor packing by supplier" },
  temperature_excursion: { ar: "كسر سلسلة التبريد", en: "Cold-chain break" },
  wrong_items: { ar: "أصناف غلط", en: "Wrong items" },
  short_delivery: { ar: "نقص في الكمية", en: "Short delivery" },
  loss: { ar: "فقد الشحنة", en: "Loss" },
  supplier_not_ready: { ar: "المورد مش جاهز", en: "Supplier not ready" },
  restaurant_closed: { ar: "المطعم مقفول وقت التسليم", en: "Restaurant closed at delivery" },
  waiting_at_dropoff: { ar: "انتظار عند المطعم", en: "Waiting at the restaurant" },
  refused_at_door: { ar: "رفض الاستلام بدون سبب", en: "Refused without cause" },
};

/** Sufra's default terms. Every carrier starts from these; a carrier's own version may not be less protective. */
export function defaultTerms(effectiveFrom = "2026-12-01"): TermsData {
  return {
    carrierId: null,
    owner: null,
    version: 1,
    title: { ar: "الشروط والأحكام الموحدة لمنصة سُفرة", en: "Sufra standard logistics terms" },
    effectiveFrom,
    sla: { pickupGraceMin: 15, deliveryGraceMin: 15, claimWindowHours: 24, disputeResponseHours: 48, minOnTimePct: 85 },
    late: {
      tiers: [
        { afterMin: 0, kind: "per_min", value: major(1) },      // 1 EGP a minute for the first half hour
        { afterMin: 30, kind: "per_min", value: major(2) },     // 2 EGP a minute after that
        { afterMin: 120, kind: "pct", value: 2500 },            // + 25 % of the freight once two hours late
      ],
      capBpOfFreight: 10_000, // never more than the freight itself
      capAbs: major(1500),
    },
    damage: { liabilityBp: 10_000, perKgCap: major(150), maxPerShipment: major(50_000) },
    loss: { basis: "declared", perKgCap: major(150), maxPerShipment: major(50_000) },
    noShow: { carrier: major(250), supplier: major(200), restaurant: major(200) },
    waiting: { freeMin: 20, perMin: major(3) },
    temperature: { chilledMaxC: 5, frozenMaxC: -15, liabilityBp: 10_000 },
    responsibility: {
      late_pickup: "carrier",
      late_delivery: "carrier",
      damage_in_transit: "carrier",
      packing_fault: "supplier",
      temperature_excursion: "carrier",
      wrong_items: "supplier",
      short_delivery: "supplier",
      loss: "carrier",
      supplier_not_ready: "supplier",
      restaurant_closed: "restaurant",
      waiting_at_dropoff: "restaurant",
      refused_at_door: "restaurant",
    },
    slaTiers: {
      express_2h: { pickupMin: 30, deliveryMin: 90 },
      same_day: { pickupMin: 120, deliveryMin: 360 },
      next_day: { pickupMin: 24 * 60, deliveryMin: 24 * 60 },
      scheduled: { pickupMin: 0, deliveryMin: 0 },
    },
    forceMajeure: {
      events: [
        { ar: "غلق طريق أو كمين بقرار رسمي", en: "Road closure by the authorities" },
        { ar: "عاصفة أو شبورة كثيفة على الطريق الصحراوي", en: "Storm or dense fog on the desert road" },
        { ar: "حظر تجول أو أحداث أمنية", en: "Curfew or security incident" },
        { ar: "أزمة وقود عامة", en: "Nationwide fuel shortage" },
      ],
      maxHours: 24,
    },
    waivers: { byVictimUpTo: major(1000), platformAbove: true },
    clauses: [
      { ar: "شركة الشحن مسؤولة عن البضاعة من لحظة التوقيع على الاستلام من المورد لحد توقيع المطعم على الاستلام.", en: "The carrier is responsible for the goods from the supplier's pickup signature until the restaurant's delivery signature." },
      { ar: "التلف الظاهر يتسجل في شاشة التسليم بصورة. التلف الخفي وكسر التبريد يتقدم عليهم شكوى خلال ٢٤ ساعة.", en: "Visible damage is recorded on the proof-of-delivery screen with a photo. Hidden damage and cold-chain breaks are claimed within 24 hours." },
      { ar: "البضاعة المبردة تتسلم في ٠–٥ درجة والمجمدة في −١٥ أو أقل، وقراءة الحرارة إجبارية عند الاستلام والتسليم.", en: "Chilled goods are handed over at 0–5 °C and frozen at −15 °C or colder; a reading is required at pickup and delivery." },
      { ar: "غرامة التأخير تتحسب تلقائي من نهاية فترة التسليم بعد مهلة السماح، ومتعديش أجرة الشحنة.", en: "Late penalties are calculated automatically from the end of the delivery window after the grace period and never exceed the freight." },
      { ar: "شركة الشحن ترد على أي شكوى خلال ٤٨ ساعة؛ السكوت يعتبر قبول للشكوى.", en: "The carrier answers a claim within 48 hours; silence counts as accepting it." },
      { ar: "الغرامات والتعويضات بتتخصم من كشف حساب شركة الشحن قبل التحويل.", en: "Penalties and compensation are deducted from the carrier's statement before payout." },
      { ar: "سُفرة بتاخد عمولة على كل حجز من أجرة الشحن، وبتظهر في كشف الحساب.", en: "Sufra charges a commission on each booking's freight, shown on the statement." },
    ],
    requiredFrom: ["carrier", "supplier", "restaurant"],
  };
}

/** Where a carrier's version gives less than the platform's minimum. Empty = acceptable. */
export function termsProblems(t: TermsData, platform: TermsData): Localized[] {
  const out: Localized[] = [];
  if (t.sla.claimWindowHours < platform.sla.claimWindowHours) out.push({ ar: "مدة تقديم الشكوى أقل من المنصة", en: "Claim window shorter than the platform's" });
  if (t.sla.deliveryGraceMin > platform.sla.deliveryGraceMin * 2) out.push({ ar: "مهلة السماح للتأخير كبيرة قوي", en: "Delivery grace too long" });
  if (t.damage.liabilityBp < platform.damage.liabilityBp / 2) out.push({ ar: "نسبة التعويض عن التلف أقل من نص المنصة", en: "Damage liability below half the platform's" });
  if (t.late.tiers.length === 0) out.push({ ar: "مفيش غرامة تأخير", en: "No late penalty" });
  if (t.temperature.chilledMaxC > platform.temperature.chilledMaxC) out.push({ ar: "حد حرارة المبرد أعلى من المنصة", en: "Chilled limit warmer than the platform's" });
  return out;
}

/** A readable form of a late tier. */
export function tierLabel(t: LateTier, lang: "ar" | "en"): string {
  const egp = (u: number) => (u / 100_000).toLocaleString(lang === "ar" ? "ar-EG" : "en-US");
  const after = lang === "ar" ? `بعد ${t.afterMin} دقيقة` : `after ${t.afterMin} min`;
  if (t.kind === "per_min") return lang === "ar" ? `${after}: ${egp(t.value)} ج للدقيقة` : `${after}: EGP ${egp(t.value)} / min`;
  if (t.kind === "per_hour") return lang === "ar" ? `${after}: ${egp(t.value)} ج للساعة` : `${after}: EGP ${egp(t.value)} / hour`;
  if (t.kind === "fixed") return lang === "ar" ? `${after}: ${egp(t.value)} ج مرة واحدة` : `${after}: EGP ${egp(t.value)} once`;
  return lang === "ar" ? `${after}: ${t.value / 100}% من الأجرة` : `${after}: ${t.value / 100}% of freight`;
}

/**
 * The late penalty for `minutesLate` (already past the grace), before the cap.
 * per_min / per_hour tiers charge the minutes inside their band [afterMin, next tier's afterMin);
 * fixed and pct tiers charge once when crossed.
 */
export function lateRaw(minutesLate: number, freight: Units, tiers: LateTier[]): Units {
  if (minutesLate <= 0) return 0;
  const sorted = [...tiers].sort((a, b) => a.afterMin - b.afterMin);
  const bands = sorted.filter((t) => t.kind === "per_min" || t.kind === "per_hour");
  let total = 0;
  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    if (minutesLate <= t.afterMin) continue;
    if (t.kind === "fixed") total += t.value;
    else if (t.kind === "pct") total += pctOf(freight, t.value);
    else {
      const next = bands.find((b) => b.afterMin > t.afterMin);
      const mins = Math.min(minutesLate, next ? next.afterMin : Infinity) - t.afterMin;
      total += t.kind === "per_min" ? t.value * mins : t.value * Math.ceil(mins / 60);
    }
  }
  return total;
}

/** The late penalty after the cap: the smaller of `capBpOfFreight` of the freight and `capAbs` (0 = no limit). */
export function latePenalty(minutesLate: number, freight: Units, late: TermsData["late"]): { raw: Units; amount: Units; capped: boolean } {
  const raw = lateRaw(minutesLate, freight, late.tiers);
  const caps = [late.capBpOfFreight > 0 ? pctOf(freight, late.capBpOfFreight) : Infinity, late.capAbs > 0 ? late.capAbs : Infinity];
  const cap = Math.min(...caps);
  const amount = Math.min(raw, cap);
  return { raw, amount, capped: amount < raw };
}

/** What a carrier owes for damaged goods: the % of the value, limited by the per-kg cap and the per-shipment cap. */
export function damageLiability(value: Units, kg: number, d: TermsData["damage"]): Units {
  let amount = pctOf(value, d.liabilityBp);
  if (d.perKgCap !== null && kg > 0) amount = Math.min(amount, Math.round(d.perKgCap * kg));
  return Math.min(amount, d.maxPerShipment);
}
export function lossLiability(declared: Units, kg: number, l: TermsData["loss"]): Units {
  const base = l.basis === "declared" ? declared : Math.round(l.perKgCap * kg);
  return Math.min(base, l.maxPerShipment, l.basis === "declared" && kg > 0 && l.perKgCap > 0 ? Math.max(declared, 0) : Infinity);
}

/** Minutes between two instants (b − a), never negative. */
export const minutesAfter = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60_000));

export interface Charge {
  type: EntryType;
  event: LiabilityEvent;
  from: PartyRef;
  to: PartyRef;
  amount: Units;
  memo: Localized;
  /** for the explanation on screen */
  detail?: string;
}

/**
 * The charges that follow from a finished (delivered / failed / returned) shipment under its terms:
 * late pickup and late delivery (tiers + cap), waiting at either end, a cold-chain break at delivery,
 * visible damage recorded on the POD, and the no-show of whoever made the trip fail.
 * Damage and loss beyond the POD go through a dispute (its decision adds its own charge).
 */
export function shipmentCharges(s: ShipmentData, t: TermsData, carrier: PartyRef, freight: Units): Charge[] {
  const out: Charge[] = [];
  const party = (k: PartyKind): PartyRef => (k === "carrier" ? carrier : k === "supplier" ? s.supplier : k === "restaurant" ? s.restaurant : { kind: "platform", id: "sufra", name: "Sufra" });
  // the one who suffers: lateness hurts the restaurant waiting for the goods; a failed pickup hurts the carrier
  const victimOf = (e: LiabilityEvent): PartyKind => {
    const liable = t.responsibility[e];
    if (e === "late_pickup") return liable === "carrier" ? "supplier" : "carrier";
    if (e === "supplier_not_ready" || e === "restaurant_closed" || e === "waiting_at_dropoff" || e === "refused_at_door") return liable === "carrier" ? "supplier" : "carrier";
    return liable === "restaurant" ? "supplier" : "restaurant";
  };
  const charge = (type: EntryType, e: LiabilityEvent, amount: Units, memo: Localized, detail?: string) => {
    if (amount <= 0) return;
    const fromKind = t.responsibility[e];
    const toKind = victimOf(e);
    if (fromKind === toKind || waived.has(e)) return;
    if (fm && (e === "late_pickup" || e === "late_delivery")) return;
    out.push({ type, event: e, from: party(fromKind), to: party(toKind), amount, memo, detail });
  };

  if (s.mode !== "carrier") return out;
  const waived = new Set((s.waivers ?? []).map((w) => w.event));
  const fm = s.forceMajeure?.status === "approved";
  const lateLabel = (n: number) => ({ ar: `تأخير ${n} دقيقة`, en: `${n} min late` });

  if (s.pickedUpAt) {
    const lateMin = minutesAfter(s.pickupWindow.to, s.pickedUpAt) - t.sla.pickupGraceMin;
    // a late pickup caused by the supplier being not ready is charged as waiting instead
    if (lateMin > 0 && s.waits.pickupMin <= t.waiting.freeMin) {
      const p = latePenalty(lateMin, freight, t.late);
      charge("penalty_late", "late_pickup", p.amount, { ar: `غرامة تأخير الاستلام (${lateLabel(lateMin).ar})`, en: `Late pickup penalty (${lateLabel(lateMin).en})` }, p.capped ? "capped" : undefined);
    }
  }
  if (s.deliveredAt) {
    const lateMin = minutesAfter(s.window.to, s.deliveredAt) - t.sla.deliveryGraceMin;
    if (lateMin > 0) {
      const p = latePenalty(lateMin, freight, t.late);
      charge("penalty_late", "late_delivery", p.amount, { ar: `غرامة تأخير التسليم (${lateLabel(lateMin).ar})`, en: `Late delivery penalty (${lateLabel(lateMin).en})` }, p.capped ? "capped" : undefined);
    }
  }
  const waitCharge = (min: number) => Math.max(0, min - t.waiting.freeMin) * t.waiting.perMin;
  charge("waiting", "supplier_not_ready", waitCharge(s.waits.pickupMin), { ar: `انتظار عند المورد ${s.waits.pickupMin} دقيقة`, en: `Waited ${s.waits.pickupMin} min at the supplier` });
  charge("waiting", "waiting_at_dropoff", waitCharge(s.waits.dropoffMin), { ar: `انتظار عند المطعم ${s.waits.dropoffMin} دقيقة`, en: `Waited ${s.waits.dropoffMin} min at the restaurant` });

  const chilledItems = s.items.filter((i) => i.chilled || i.frozen);
  if (s.pod && s.pod.tempC !== null && s.pod.tempC !== undefined && chilledItems.length) {
    const frozenOnly = chilledItems.every((i) => i.frozen);
    const limit = frozenOnly ? t.temperature.frozenMaxC : t.temperature.chilledMaxC;
    if (s.pod.tempC > limit) {
      const totalKg = s.items.reduce((a, i) => a + (i.weightKg ?? i.qty), 0) || 1;
      const coldKg = chilledItems.reduce((a, i) => a + (i.weightKg ?? i.qty), 0);
      const coldValue = Math.round((s.value * coldKg) / totalKg);
      charge("temperature", "temperature_excursion", pctOf(coldValue, t.temperature.liabilityBp), { ar: `كسر التبريد: ${s.pod.tempC}° عند التسليم`, en: `Cold-chain break: ${s.pod.tempC}° at delivery` });
    }
  }
  if (s.pod?.damaged) {
    const kg = s.items.reduce((a, i) => a + (i.weightKg ?? i.qty), 0);
    // visible damage on the POD: half the goods' value until a dispute settles the real amount
    charge("damage", "damage_in_transit", damageLiability(Math.round(s.value / 2), kg, t.damage), { ar: "تلف ظاهر عند التسليم (مبدئي)", en: "Visible damage at delivery (provisional)" });
  }
  if (s.failReason === "restaurant_closed") charge("no_show", "restaurant_closed", t.noShow.restaurant, { ar: "المطعم مقفول وقت التسليم", en: "Restaurant closed at delivery" });
  if (s.failReason === "refused") charge("no_show", "refused_at_door", t.noShow.restaurant, { ar: "رفض الاستلام", en: "Refused at the door" });
  if (s.failReason === "supplier_not_ready") charge("no_show", "supplier_not_ready", t.noShow.supplier, { ar: "المورد مكانش جاهز", en: "Supplier not ready" });
  if (s.failReason === "carrier_no_show") {
    out.push({ type: "no_show", event: "late_pickup", from: carrier, to: s.supplier, amount: t.noShow.carrier, memo: { ar: "شركة الشحن محضرتش", en: "Carrier did not show up" } });
  }
  return out;
}

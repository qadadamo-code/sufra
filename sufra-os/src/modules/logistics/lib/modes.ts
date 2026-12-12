/**
 * How an order should travel: which delivery modes the supplier may choose (I deliver / a Sufra carrier / the
 * restaurant picks up), and which vehicle class the load needs (rider, van, chilled, truck) under the settings.
 * Pure. Tested in logistics.test.ts.
 */
import type { Localized } from "@/data/types";
import type { CarrierKind, DeliveryMode, VehicleType } from "@/data/logisticsTypes";
import type { Units } from "@/lib/money";
import type { Load } from "./pricing";
import { flag, num, type LogisticsSettings } from "./settings";

export type VehicleClass = "rider" | "van" | "chilled" | "truck";
export const CLASS_LABEL: Record<VehicleClass, Localized> = {
  rider: { ar: "طيار (موتوسيكل / عربية)", en: "Rider (bike / car)" },
  van: { ar: "فان", en: "Van" },
  chilled: { ar: "عربية مبردة", en: "Chilled vehicle" },
  truck: { ar: "نقل", en: "Truck" },
};
export const CLASS_VEHICLES: Record<VehicleClass, VehicleType[]> = {
  rider: ["motorbike", "car"],
  van: ["van"],
  chilled: ["chilled_van", "motorbike"],
  truck: ["truck_1_5t", "truck_7t"],
};
export const CLASS_KINDS: Record<VehicleClass, CarrierKind[]> = {
  rider: ["last_mile", "independent", "customer_delivery", "national", "supplier_fleet"],
  van: ["last_mile", "national", "trucking", "supplier_fleet"],
  chilled: ["chilled", "supplier_fleet"],
  truck: ["trucking", "supplier_fleet"],
};

/** The class the load needs. Chilled wins; then weight; small and close and cheap enough goes by rider. */
export function vehicleClass(load: Load, km: number, value: Units, s: LogisticsSettings): VehicleClass {
  if (load.chilledM3 > 0) return "chilled";
  if (load.kg >= num(s, "trucks.minKg")) return "truck";
  if (load.kg <= num(s, "riders.maxKg") && km <= num(s, "riders.maxKm") && value <= num(s, "riders.maxValue") && load.m3 <= 0.8) return "rider";
  return "van";
}

export interface ModeOption {
  mode: DeliveryMode;
  label: Localized;
  hint: Localized;
  allowed: boolean;
  why?: Localized;
}
export const MODE_LABEL: Record<DeliveryMode, Localized> = {
  self: { ar: "هوصّل بنفسي", en: "I deliver myself" },
  carrier: { ar: "شركة شحن من شركاء سُفرة", en: "A Sufra partner carrier" },
  restaurant_pickup: { ar: "المطعم يستلم من عندي", en: "Restaurant picks up" },
};

/** The three choices the supplier sees for an order. */
export function modeOptions(s: LogisticsSettings, ctx: { supplierHasFleet: boolean; fleetFits: boolean; restaurantAllowsPickup: boolean }): ModeOption[] {
  const off = (ar: string, en: string): Localized => ({ ar, en });
  return [
    {
      mode: "carrier", label: MODE_LABEL.carrier, allowed: true,
      hint: off("قارن الأسعار والمواعيد وتقييم الشركات واحجز. الشروط والغرامات بتتطبق تلقائي.", "Compare price, ETA and rating, then book. Terms and penalties apply automatically."),
    },
    {
      mode: "self", label: MODE_LABEL.self,
      allowed: flag(s, "mode.allowSelf") && ctx.supplierHasFleet && (!flag(s, "mode.selfNeedsVehicle") || ctx.fleetFits),
      why: !flag(s, "mode.allowSelf") ? off("سُفرة قافلة التوصيل الذاتي", "Self delivery is off") : !ctx.supplierHasFleet ? off("سجّل عربياتك وسواقينك الأول", "Register your vehicles and drivers first") : !ctx.fleetFits ? off("عربياتك مش شايلة الحمولة دي", "Your vehicles cannot carry this load") : undefined,
      hint: off("سواقك وعربيتك. التتبع وإثبات التسليم زي شركات الشحن بالظبط.", "Your driver and vehicle, with the same tracking and proof of delivery."),
    },
    {
      mode: "restaurant_pickup", label: MODE_LABEL.restaurant_pickup,
      allowed: flag(s, "mode.allowPickup") && ctx.restaurantAllowsPickup,
      why: !flag(s, "mode.allowPickup") ? off("الاستلام من المورد مقفول", "Pickup is off") : !ctx.restaurantAllowsPickup ? off("المطعم مش بيستلم بنفسه", "This restaurant does not pick up") : undefined,
      hint: off(`المطعم بيجي ياخدها، وليه خصم ${num(s, "mode.pickupDiscountBp") / 100}٪. البضاعة بتستنى ${num(s, "mode.pickupHoldHours")} ساعة.`, `The restaurant collects it with a ${num(s, "mode.pickupDiscountBp") / 100}% discount. Goods are held ${num(s, "mode.pickupHoldHours")} h.`),
    },
  ];
}

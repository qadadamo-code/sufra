/**
 * The demo staff, slug and password. Kept apart from ./seed.ts so the sign-in screens do not pull the whole demo seed
 * (hundreds of KB) into the first download. Documented in README (Demo logins).
 */
import type { Role } from "@/auth/roles";

export const DEMO_SLUG = "sufra-zamalek";
export const DEMO_PASSWORD = "sufra2026";

/** Demo staff — documented in README. */
export const DEMO_STAFF: { key: string; name: string; role: Role; pin: string; email?: string; color: string; phone: string }[] = [
  { key: "owner", name: "كريم الشريف", role: "owner", pin: "1000", email: "owner@sufra.demo", color: "#0d5a53", phone: "01005550101" },
  { key: "admin", name: "منى عبد الحميد", role: "admin", pin: "2000", email: "admin@sufra.demo", color: "#6b4fa0", phone: "01005550102" },
  { key: "manager", name: "تامر فؤاد", role: "manager", pin: "3000", email: "manager@sufra.demo", color: "#a8700c", phone: "01005550103" },
  { key: "cashier1", name: "سارة حسني", role: "cashier", pin: "4000", color: "#c2412d", phone: "01005550104" },
  { key: "cashier2", name: "مصطفى عادل", role: "cashier", pin: "4100", color: "#2f6f9f", phone: "01005550105" },
  { key: "waiter1", name: "أحمد سمير", role: "waiter", pin: "5000", color: "#1d7f4a", phone: "01005550106" },
  { key: "waiter2", name: "يوسف محمود", role: "waiter", pin: "5100", color: "#b4531f", phone: "01005550107" },
  { key: "waiter3", name: "نورهان علي", role: "waiter", pin: "5200", color: "#9a3b6b", phone: "01005550108" },
  { key: "chef", name: "الشيف صابر", role: "chef", pin: "6000", color: "#7a5a12", phone: "01005550109" },
  { key: "kitchen", name: "محمد ربيع", role: "kitchen", pin: "7000", color: "#4b6b3a", phone: "01005550110" },
  { key: "delivery", name: "إسلام جمال", role: "delivery", pin: "8000", color: "#3a5f7a", phone: "01005550111" },
  { key: "delivery2", name: "محمود سعيد", role: "delivery", pin: "8100", color: "#7a3a5f", phone: "01005550113" },
  { key: "delivery3", name: "عمر خالد", role: "delivery", pin: "8200", color: "#5f7a3a", phone: "01005550114" },
  { key: "accountant", name: "هالة منصور", role: "accountant", pin: "9000", email: "accountant@sufra.demo", color: "#5b6a64", phone: "01005550112" },
  // Sufra staff (platform super-admin, not a restaurant role): the platform console at /platform
  { key: "platform", name: "فريق منصة سُفرة", role: "platform_admin", pin: "0000", email: "platform@sufra.demo", color: "#16211e", phone: "01005550199" },
  // a Sufra partner carrier (not restaurant staff): «النيل للنقل المبرد» — its office and one of its drivers (src/modules/logistics)
  { key: "carrier", name: "مكتب النيل للنقل المبرد", role: "carrier", pin: "3300", color: "#1f5f8b", phone: "01005550301" },
  { key: "carrierDriver", name: "حسن عبد الله (سواق النيل)", role: "carrier", pin: "3400", color: "#2b7a78", phone: "01005550302" },
];

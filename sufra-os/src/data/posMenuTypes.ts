/**
 * ملف المطعم (Restaurant profile) — the generic settings behind the cashier, the menu, notes & modifiers and the kitchen.
 * Westeros OS hard-coded these for one burger restaurant (its reasons, notes, stations, order types, approval rules);
 * Sufra keeps them as a per-restaurant profile that an onboarding preset fills (café, grill, pizza, fine dining, cloud
 * kitchen, juice bar, bakery, chain) and the owner edits in الإعدادات > ملف المطعم.
 *
 * Stored on `settings.profile` (jsonb, migration 0109_restaurant_profile.sql). Every field is optional on read:
 * `profileOf()` in src/modules/onboarding/profile.ts fills what is missing from the Egyptian defaults.
 */
import type { OrderMode } from "./types";

/** نوع النشاط: picks the onboarding preset */
export type BusinessType = "cafe" | "casual" | "grill" | "pizza" | "fine" | "cloud" | "juice" | "bakery" | "chain";
/** حجم المطعم: picks the user types and how strict the approvals are */
export type SizeTier = "small" | "medium" | "large" | "chain";

export type ApprovalWho = "none" | "reason" | "manager";
export type PayKind = "cash" | "card" | "wallet" | "instapay" | "credit" | "voucher" | "gift_card" | "staff";

export interface PayMethodPreset { id: string; name: string; kind: PayKind; on: boolean }
export interface CurrencyPreset { code: string; name: string; /** EGP per 1 unit of this currency */ rate: number }
export interface DayCloseStep { id: string; label: string; required: boolean }

/* ───────── 1. الكاشير ───────── */
export interface PosProfile {
  /** أنواع الطلبات المتاحة على الكاشير */
  orderTypes: { dineIn: boolean; takeaway: boolean; delivery: boolean; aggregator: boolean; pickupLater: boolean; driveThru: boolean };
  /** خدمة الصالة: كاملة (ترابيزة وجرسون)، كاونتر (بيجر/رقم)، أو من غير صالة */
  tableService: "full" | "counter" | "none";
  /** يسأل عن عدد الأفراد عند فتح ترابيزة */
  askGuests: boolean;
  /** رقم الكرسي على كل صنف */
  seats: boolean;
  /** الكورسات (مقبلات، رئيسي، حلو) مع «إمسك» و«ابعت» */
  courses: boolean;
  courseNames: string[];
  /** أول شاشة في الكاشير */
  startScreen: "menu" | "tables" | "channels";
  /** الخدمة: النسبة، أنواع الطلبات، أقل عدد أفراد، الكاشير يقدر يشيلها */
  serviceCharge: { rate: number; modes: OrderMode[]; minGuests: number; removable: boolean };
  /** البقشيش */
  tips: {
    on: boolean;
    presetsPct: number[];
    pooling: "none" | "equal" | "hours" | "points";
    /** نقاط كل دور في التوزيع بالنقاط (أو وزن الساعة في التوزيع بالساعات) */
    roleShares: Record<string, number>;
    /** الأدوار اللي ليها نصيب (فاضي = كل اللي اشتغل) */
    roles: string[];
    /** نسبة الإدارة من البقشيش قبل التوزيع ٪ */
    houseCutPct: number;
  };
  discountReasons: string[];
  voidReasons: string[];
  refundReasons: string[];
  compReasons: string[];
  /** أزرار الخصم السريعة ٪ */
  discountPresetsPct: number[];
  /** أزرار الكاش السريعة بالجنيه */
  quickCash: number[];
  /** تقريب الإجمالي لأقرب (جنيه): 0 = من غير تقريب */
  rounding: 0 | 0.5 | 1 | 5;
  /** تقريب لكل طريقة دفع (الكاش عادةً) — بيكسب على rounding */
  roundingByMethod: Partial<Record<PayKind, 0 | 0.5 | 1 | 5>>;
  roundingMode: "nearest" | "down" | "up";
  paymentMethods: PayMethodPreset[];
  multiCurrency: { on: boolean; currencies: CurrencyPreset[] };
  /** الآجل للزبائن */
  customerCredit: { on: boolean; defaultLimit: number };
  /** وجبة الموظف ومشتريات الموظفين */
  staffMeals: { on: boolean; discountPct: number; monthlyLimit: number; freeMealValue: number; perShiftLimit: number; perDayLimit: number; overLimit: "block" | "manager" };
  splitModes: ("items" | "seats" | "even" | "amount")[];
  /** إمسك الطلب ورجّعه */
  holdRecall: boolean;
  /** يشتغل من غير نت ويرفع لما النت يرجع */
  offlineQueue: boolean;
  /** الفاتورة تتطبع لوحدها بعد الدفع */
  autoPrintReceipt: boolean;
  /** صنف بسعر مفتوح (بإذن) */
  openPriceItems: boolean;
  /** قارئ الباركود والبحث بالكود */
  barcode: boolean;
  /** الولاء على الكاشير: ربط العميل ببرنامج النقاط واستبدالها كخصم (posBridge) */
  loyaltyAtPos: boolean;
  /** أصناف مفضلة (أزرار سريعة) — ids أصناف المنيو */
  favourites: string[];
  /** الموافقات */
  approvals: { maxDiscountPct: number; voidAfterSend: ApprovalWho; refund: ApprovalWho; reprint: ApprovalWho; noSale: ApprovalWho; priceOverride: ApprovalWho; ringSec: number; onTimeout: "owner" | "cancel" };
  /** إقفال اليوم */
  dayClose: { autoHour: number | null; blockOpen: boolean; perDevice: boolean; steps: DayCloseStep[] };
  /** أدوار الأجهزة المستخدمة */
  deviceRoles: ("main" | "entry" | "captain" | "callcenter" | "kitchen" | "kiosk" | "pass")[];
}

/* ───────── 2. المنيو والأصناف ───────── */
export interface CategoryPreset { key: string; name: string; nameEn: string; color: string; station: string; prepMin: number; notes: string[]; modifiers: string[] }
export interface DayPart { id: string; name: string; from: string; to: string }
export interface MenuProfile {
  categories: CategoryPreset[];
  sizes: string[];
  dayParts: DayPart[];
  showCalories: boolean;
  showAllergens: boolean;
  allergens: string[];
  photosOnPos: boolean;
  /** أسماء مستويات السعر ١/٢/٣ */
  priceLevels: [string, string, string];
  /** زيادة سعر تطبيقات التوصيل ٪ */
  aggregatorMarkupPct: number;
  autoSku: boolean;
  skuPrefix: string;
  /** صنف خلصان: يتخفي أو يفضل باهت */
  outOfStock: "hide" | "grey";
  /** نسبة التكلفة اللي فوقها تتلون أحمر */
  costWarnPct: number;
  combos: boolean;
}

/* ───────── 3. الملاحظات والإضافات ───────── */
export interface ModifierTemplate { key: string; name: string; min: number; max: number; required: boolean; options: { name: string; price: number; isDefault?: boolean }[] }
export interface NotesProfile {
  /** ملاحظات سريعة لكل الأصناف */
  general: string[];
  /** ملاحظات الطلب كله (تطلع فوق طلبية المطبخ) */
  orderNotes: string[];
  /** يتعلم من الملاحظات اللي بتتكتب كتير */
  learnFromHistory: boolean;
  maxChips: number;
  /** كلمات الحساسية: الملاحظة اللي فيها واحدة منها تطلع بالأحمر في المطبخ */
  allergyKeywords: string[];
  printItemNotes: boolean;
  printOrderNotes: boolean;
  notesOnReceipt: boolean;
  /** ملاحظة للمطبخ بس (مش على فاتورة الزبون) تبدأ بالعلامة دي */
  kitchenOnlyPrefix: string;
  /** صنف بسعر مفتوح لازم له ملاحظة */
  requireNoteForOpenItem: boolean;
  modifierTemplates: ModifierTemplate[];
}

/* ───────── 4. المطبخ ───────── */
export interface StationPreset { key: string; name: string; color: string }
export interface KitchenProfile {
  mode: "kds" | "printers" | "both";
  stations: StationPreset[];
  amberMin: number;
  redMin: number;
  sound: boolean;
  bump: "item" | "ticket";
  expo: boolean;
  recallMin: number;
  autoReady: boolean;
  reviewMin: number;
  pickupBoard: boolean;
  fireCourses: "auto" | "manual";
  sort: "entry" | "category";
}

export interface RolePreset { id: string; name: string; role: "admin" | "manager" | "chef" | "kitchen" | "cashier" }

export interface ReceiptPreset { paper: "58" | "80"; showLogo: boolean; showQr: boolean; itemNotes: boolean; modifiers: boolean; waiter: boolean; footer: string }

export interface RestaurantProfile {
  version: 1;
  businessType: BusinessType;
  size: SizeTier;
  appliedAt: string | null;
  pos: PosProfile;
  menu: MenuProfile;
  notes: NotesProfile;
  kitchen: KitchenProfile;
  roles: RolePreset[];
  receipt: ReceiptPreset;
  /** دليل الحسابات اللي يبدأ بيه: القالب المصري للمطاعم (يتعدل من الحسابات) */
  chartTemplate: "eg-restaurant" | "eg-cafe" | "none";
}

/** عضو الولاء المربوط بالشيك (checks.loyalty, 0117) */
export interface CheckLoyalty {
  customerId: string;
  name: string;
  burnPoints: number;
  /** Units the redemption takes off the bill (already a bill discount) */
  burnValue: number;
  rewardId: string | null;
  rewardName: string | null;
  otpVerified?: boolean;
  at: string;
  /** set once posCommit ran (idempotent anyway) */
  committedAt?: string | null;
}

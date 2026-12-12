/**
 * Onboarding presets: one sensible starting setup per kind of restaurant. Pure data + builders, no I/O.
 * Everything here is generic (no restaurant's own items, branches, staff or account codes): category templates,
 * quick notes, modifier templates, kitchen stations, order types, reasons, payment methods, approvals, day-close steps.
 */
import type { BusinessType, CategoryPreset, KitchenProfile, MenuProfile, ModifierTemplate, NotesProfile, PosProfile, RestaurantProfile, RolePreset, SizeTier, StationPreset } from "@/data/posMenuTypes";

export const BUSINESS_TYPES: { id: BusinessType; name: string; nameEn: string; hint: string }[] = [
  { id: "cafe", name: "كافيه", nameEn: "Café", hint: "مشروبات ساخنة وباردة وحلويات، كاونتر وصالة صغيرة" },
  { id: "casual", name: "مطعم عائلي", nameEn: "Casual dining", hint: "صالة وتيك أواي وتوصيل، منيو متنوع" },
  { id: "grill", name: "مشويات وبرجر", nameEn: "Grill & burgers", hint: "درجات الاستواء، إضافات بسعر، شواية ومقلاة" },
  { id: "pizza", name: "بيتزا ومعجنات", nameEn: "Pizza", hint: "مقاسات وعجينة وإضافات، فرن وتجهيز" },
  { id: "fine", name: "فاين داينينج", nameEn: "Fine dining", hint: "كراسي وكورسات، خدمة كاملة وبقشيش" },
  { id: "cloud", name: "مطبخ سحابي", nameEn: "Cloud kitchen", hint: "توصيل وتطبيقات بس، من غير صالة" },
  { id: "juice", name: "عصاير وكوكتيل", nameEn: "Juice bar", hint: "مقاسات وسكر وتلج، كاونتر سريع" },
  { id: "bakery", name: "مخبز وحلواني", nameEn: "Bakery", hint: "بيع بالقطعة والوزن، باركود، طلبات مسبقة" },
  { id: "chain", name: "سلسلة فروع", nameEn: "Chain", hint: "كل حاجة مفعلة، موافقات أشد، إقفال لكل جهاز" },
];

export const SIZE_TIERS: { id: SizeTier; name: string; hint: string }[] = [
  { id: "small", name: "صغير", hint: "١–٥ موظفين، المالك بيشتغل بنفسه" },
  { id: "medium", name: "متوسط", hint: "٦–٢٠ موظف، مدير وردية" },
  { id: "large", name: "كبير", hint: "أكتر من ٢٠ موظف، أقسام وشيفات" },
  { id: "chain", name: "سلسلة", hint: "أكتر من فرع، إدارة مركزية" },
];

/* ───── building blocks ───── */
const C = (key: string, name: string, nameEn: string, color: string, station: string, prepMin: number, notes: string[], modifiers: string[] = []): CategoryPreset => ({ key, name, nameEn, color, station, prepMin, notes, modifiers });
const S = (key: string, name: string, color: string): StationPreset => ({ key, name, color });

export const STATIONS = {
  hot: S("hot", "المطبخ السخن", "#E53935"),
  grill: S("grill", "الشواية", "#F4511E"),
  fryer: S("fryer", "المقلاة", "#F8BB18"),
  cold: S("cold", "السلطات والبارد", "#2E9E5B"),
  oven: S("oven", "الفرن", "#6D4C41"),
  bar: S("bar", "البار", "#039BE5"),
  pastry: S("pastry", "الحلويات", "#D81B60"),
  pack: S("pack", "التغليف", "#546E7A"),
} as const;

export const MODIFIERS: Record<string, ModifierTemplate> = {
  size: { key: "size", name: "الحجم", min: 1, max: 1, required: true, options: [{ name: "صغير", price: 0, isDefault: true }, { name: "وسط", price: 10 }, { name: "كبير", price: 20 }] },
  sugar: { key: "sugar", name: "السكر", min: 1, max: 1, required: true, options: [{ name: "سادة", price: 0 }, { name: "عالريحة", price: 0 }, { name: "مظبوط", price: 0, isDefault: true }, { name: "زيادة", price: 0 }] },
  milk: { key: "milk", name: "نوع اللبن", min: 0, max: 1, required: false, options: [{ name: "لبن عادي", price: 0, isDefault: true }, { name: "لبن خالي الدسم", price: 0 }, { name: "لبن نباتي", price: 15 }] },
  shots: { key: "shots", name: "شوت إسبريسو", min: 0, max: 2, required: false, options: [{ name: "شوت زيادة", price: 15 }] },
  doneness: { key: "doneness", name: "درجة الاستواء", min: 1, max: 1, required: true, options: [{ name: "ميديم ريير", price: 0 }, { name: "ميديم", price: 0, isDefault: true }, { name: "ميديم ويل", price: 0 }, { name: "ويل دن", price: 0 }] },
  sauce: { key: "sauce", name: "الصوص", min: 0, max: 2, required: false, options: [{ name: "صوص ثومية", price: 5 }, { name: "صوص حار", price: 5 }, { name: "باربكيو", price: 5 }, { name: "رانش", price: 5 }] },
  extras: { key: "extras", name: "إضافات", min: 0, max: 5, required: false, options: [{ name: "جبنة زيادة", price: 15 }, { name: "بيض", price: 10 }, { name: "مشروم", price: 15 }, { name: "هالبينو", price: 10 }] },
  side: { key: "side", name: "الطبق الجانبي", min: 1, max: 1, required: true, options: [{ name: "بطاطس", price: 0, isDefault: true }, { name: "أرز", price: 0 }, { name: "سلطة خضرا", price: 0 }] },
  pizzaSize: { key: "pizzaSize", name: "مقاس البيتزا", min: 1, max: 1, required: true, options: [{ name: "صغيرة", price: 0 }, { name: "وسط", price: 40, isDefault: true }, { name: "كبيرة", price: 80 }] },
  crust: { key: "crust", name: "العجينة", min: 1, max: 1, required: true, options: [{ name: "عادية", price: 0, isDefault: true }, { name: "رفيعة", price: 0 }, { name: "محشية جبنة", price: 35 }] },
  toppings: { key: "toppings", name: "التوبنج", min: 0, max: 6, required: false, options: [{ name: "زيتون", price: 10 }, { name: "فلفل ألوان", price: 10 }, { name: "سجق", price: 25 }, { name: "موتزاريلا زيادة", price: 25 }] },
  ice: { key: "ice", name: "التلج", min: 1, max: 1, required: true, options: [{ name: "تلج عادي", price: 0, isDefault: true }, { name: "تلج قليل", price: 0 }, { name: "من غير تلج", price: 0 }] },
  weight: { key: "weight", name: "الوزن", min: 1, max: 1, required: true, options: [{ name: "ربع كيلو", price: 0, isDefault: true }, { name: "نص كيلو", price: 0 }, { name: "كيلو", price: 0 }] },
};

const GENERAL_NOTES = ["تيك أواي", "بسرعة لو سمحت", "حساسية", "منفصل", "بدون ملح"];
const ORDER_NOTES = ["عيد ميلاد", "زبون VIP", "طلب جماعي: يطلع مع بعض", "الطلب يستنى لحد ما نقول", "حساسية في الطاولة"];

const BASE_POS: PosProfile = {
  orderTypes: { dineIn: true, takeaway: true, delivery: true, aggregator: true, pickupLater: true, driveThru: false },
  tableService: "full",
  askGuests: true,
  seats: false,
  courses: false,
  courseNames: ["مقبلات", "رئيسي", "حلو"],
  startScreen: "menu",
  serviceCharge: { rate: 12, modes: ["dine_in"], minGuests: 0, removable: true },
  tips: { on: true, presetsPct: [5, 10, 15], pooling: "equal", roleShares: { manager: 2, waiter: 3, cashier: 2, chef: 2, kitchen: 1 }, roles: [], houseCutPct: 0 },
  discountReasons: ["زبون دايم", "تعويض عن تأخير", "عرض اليوم", "موظف", "إدارة"],
  voidReasons: ["الزبون غيّر رأيه", "اتسجل غلط", "اتأخر كتير", "الصنف خلص", "مشكلة في الجودة"],
  refundReasons: ["الزبون مش راضي", "صنف غلط", "صنف ناقص", "الطلب اتأخر", "اتحاسب مرتين"],
  compReasons: ["ضيافة", "تعويض", "تجربة صنف جديد", "إدارة"],
  discountPresetsPct: [5, 10, 15, 20],
  quickCash: [50, 100, 200, 500],
  rounding: 0,
  // تقريب الكاش في الدرج: مقفول لحد ما المالك يختاره (ما يغيرش حسابات مطعم شغال)
  roundingByMethod: {},
  roundingMode: "nearest",
  paymentMethods: [
    { id: "cash", name: "كاش", kind: "cash", on: true },
    { id: "card", name: "فيزا", kind: "card", on: true },
    { id: "wallet", name: "محفظة موبايل", kind: "wallet", on: true },
    { id: "instapay", name: "إنستاباي", kind: "instapay", on: true },
    { id: "credit", name: "آجل", kind: "credit", on: false },
    { id: "gift_card", name: "كارت هدية", kind: "gift_card", on: false },
    { id: "staff", name: "حساب موظف", kind: "staff", on: true },
  ],
  multiCurrency: { on: false, currencies: [{ code: "USD", name: "دولار", rate: 50 }, { code: "EUR", name: "يورو", rate: 54 }, { code: "SAR", name: "ريال سعودي", rate: 13.3 }] },
  customerCredit: { on: false, defaultLimit: 2000 },
  staffMeals: { on: true, discountPct: 30, monthlyLimit: 1500, freeMealValue: 100, perShiftLimit: 0, perDayLimit: 300, overLimit: "manager" },
  splitModes: ["items", "seats", "even", "amount"],
  holdRecall: true,
  offlineQueue: true,
  autoPrintReceipt: true,
  openPriceItems: false,
  barcode: false,
  loyaltyAtPos: true,
  favourites: [],
  approvals: { maxDiscountPct: 10, voidAfterSend: "manager", refund: "manager", reprint: "reason", noSale: "reason", priceOverride: "manager", ringSec: 30, onTimeout: "owner" },
  dayClose: {
    autoHour: 5,
    blockOpen: false,
    perDevice: false,
    steps: [
      { id: "open", label: "كل الفواتير المفتوحة اتقفلت أو اترحّلت", required: true },
      { id: "shifts", label: "كل الورديات اتقفلت وعدّ الدرج اتسجل", required: true },
      { id: "cards", label: "إقفال ماكينة الفيزا ومطابقة التسوية", required: false },
      { id: "safe", label: "ترحيل الكاش للخزينة", required: false },
      { id: "waste", label: "تسجيل الهالك والوجبات", required: false },
      { id: "z", label: "طباعة تقرير Z النهائي", required: true },
    ],
  },
  deviceRoles: ["main", "kitchen"],
};

const BASE_MENU: MenuProfile = {
  categories: [],
  sizes: ["صغير", "وسط", "كبير"],
  dayParts: [{ id: "breakfast", name: "فطار", from: "07:00", to: "12:00" }, { id: "all", name: "طول اليوم", from: "12:00", to: "02:00" }],
  showCalories: false,
  showAllergens: true,
  allergens: ["جلوتين", "ألبان", "مكسرات", "بيض", "سمسم", "صويا", "سمك", "قشريات"],
  photosOnPos: true,
  priceLevels: ["سعر الصالة", "سعر التوصيل", "سعر التطبيقات"],
  aggregatorMarkupPct: 15,
  autoSku: true,
  skuPrefix: "",
  outOfStock: "grey",
  costWarnPct: 35,
  combos: true,
};

const BASE_NOTES: NotesProfile = {
  general: GENERAL_NOTES,
  orderNotes: ORDER_NOTES,
  learnFromHistory: true,
  maxChips: 10,
  allergyKeywords: ["حساسية", "allergy", "جلوتين", "مكسرات", "سوداني", "لاكتوز"],
  printItemNotes: true,
  printOrderNotes: true,
  notesOnReceipt: false,
  kitchenOnlyPrefix: "!",
  requireNoteForOpenItem: true,
  modifierTemplates: [],
};

const BASE_KITCHEN: KitchenProfile = {
  mode: "kds",
  stations: [],
  amberMin: 10,
  redMin: 20,
  sound: true,
  bump: "item",
  expo: true,
  recallMin: 30,
  autoReady: false,
  reviewMin: 0,
  pickupBoard: false,
  fireCourses: "auto",
  sort: "category",
};

/* ───── per business type ───── */
type Shape = { pos?: Partial<PosProfile>; menu?: Partial<MenuProfile>; notes?: Partial<NotesProfile>; kitchen?: Partial<KitchenProfile>; categories: CategoryPreset[]; stations: StationPreset[]; modifiers: string[]; chart?: RestaurantProfile["chartTemplate"] };

const SHAPES: Record<BusinessType, Shape> = {
  cafe: {
    pos: { tableService: "counter", askGuests: false, serviceCharge: { rate: 0, modes: [], minGuests: 0, removable: true }, orderTypes: { dineIn: true, takeaway: true, delivery: true, aggregator: true, pickupLater: true, driveThru: false }, quickCash: [20, 50, 100, 200], deviceRoles: ["main", "pass"] },
    kitchen: { mode: "printers", pickupBoard: true, amberMin: 5, redMin: 10 },
    categories: [
      C("hot", "مشروبات ساخنة", "Hot drinks", "#6D4C41", "bar", 4, ["لبن على جنب", "سخن جداً", "في كوباية ورق"], ["sugar", "milk", "shots", "size"]),
      C("cold", "مشروبات باردة", "Cold drinks", "#039BE5", "bar", 5, ["تلج قليل", "من غير شفاط"], ["ice", "size", "milk"]),
      C("dessert", "حلويات", "Desserts", "#D81B60", "pastry", 3, ["سخن", "مع آيس كريم", "علبة هدية"]),
      C("bakery", "مخبوزات", "Bakery", "#F8BB18", "pastry", 3, ["مسخن", "مقطع"]),
      C("breakfast", "فطار", "Breakfast", "#7CB342", "hot", 10, ["بيض مستوي كويس", "من غير بصل"], ["extras"]),
    ],
    stations: [STATIONS.bar, STATIONS.pastry, STATIONS.hot],
    modifiers: ["sugar", "milk", "shots", "size", "ice", "extras"],
    chart: "eg-cafe",
  },
  casual: {
    categories: [
      C("starters", "مقبلات", "Starters", "#2E9E5B", "cold", 8, ["من غير بصل", "صوص على جنب"]),
      C("mains", "أطباق رئيسية", "Mains", "#E53935", "hot", 18, ["من غير بصل", "حراق", "صوص على جنب", "بدون ملح"], ["side"]),
      C("sandwiches", "ساندوتشات", "Sandwiches", "#F4511E", "hot", 10, ["عيش سن", "من غير مايونيز", "مقطع نصين"], ["extras", "sauce"]),
      C("salads", "سلطات", "Salads", "#7CB342", "cold", 6, ["الدريسنج على جنب", "من غير طماطم"]),
      C("drinks", "مشروبات", "Drinks", "#039BE5", "bar", 3, ["تلج قليل", "من غير سكر"], ["ice"]),
      C("desserts", "حلويات", "Desserts", "#D81B60", "pastry", 5, ["سخن", "مع آيس كريم"]),
    ],
    stations: [STATIONS.hot, STATIONS.cold, STATIONS.bar, STATIONS.pastry],
    modifiers: ["side", "extras", "sauce", "ice"],
  },
  grill: {
    pos: { serviceCharge: { rate: 12, modes: ["dine_in"], minGuests: 0, removable: true } },
    kitchen: { mode: "both" },
    categories: [
      C("burgers", "برجر", "Burgers", "#F4511E", "grill", 12, ["من غير بصل", "من غير مخلل", "الصوص على جنب", "عيش سن"], ["doneness", "extras", "sauce"]),
      C("grills", "مشويات", "Grills", "#E53935", "grill", 20, ["مستوي كويس", "حراق", "من غير دهن"], ["doneness", "side"]),
      C("chicken", "فراخ", "Chicken", "#F8BB18", "fryer", 14, ["حراق", "مقرمش زيادة"], ["sauce", "side"]),
      C("sides", "أطباق جانبية", "Sides", "#7CB342", "fryer", 6, ["ملح قليل", "مقرمشة زيادة"]),
      C("drinks", "مشروبات", "Drinks", "#039BE5", "bar", 2, ["تلج قليل"], ["ice"]),
    ],
    stations: [STATIONS.grill, STATIONS.fryer, STATIONS.cold, STATIONS.bar],
    modifiers: ["doneness", "extras", "sauce", "side", "ice"],
  },
  pizza: {
    kitchen: { mode: "both" },
    categories: [
      C("pizza", "بيتزا", "Pizza", "#E53935", "oven", 15, ["مستوية كويس", "مقطعة ٨", "من غير زيتون", "صوص قليل"], ["pizzaSize", "crust", "toppings"]),
      C("pasta", "مكرونة", "Pasta", "#F8BB18", "hot", 12, ["صوص زيادة", "حراق", "من غير مشروم"], ["extras"]),
      C("pies", "فطاير ومعجنات", "Pies", "#6D4C41", "oven", 12, ["مستوية كويس", "سكر بودرة على جنب"]),
      C("salads", "سلطات", "Salads", "#7CB342", "cold", 5, ["الدريسنج على جنب"]),
      C("drinks", "مشروبات", "Drinks", "#039BE5", "bar", 2, ["تلج قليل"], ["ice"]),
    ],
    stations: [STATIONS.oven, STATIONS.hot, STATIONS.cold, STATIONS.bar],
    modifiers: ["pizzaSize", "crust", "toppings", "extras", "ice"],
  },
  fine: {
    pos: { seats: true, courses: true, startScreen: "tables", serviceCharge: { rate: 12, modes: ["dine_in"], minGuests: 0, removable: false }, tips: { ...BASE_POS.tips, presetsPct: [10, 12, 15], pooling: "hours" }, orderTypes: { dineIn: true, takeaway: true, delivery: false, aggregator: false, pickupLater: false, driveThru: false }, deviceRoles: ["main", "captain", "kitchen"], approvals: { ...BASE_POS.approvals, maxDiscountPct: 5 } },
    kitchen: { fireCourses: "manual", expo: true, amberMin: 15, redMin: 25 },
    categories: [
      C("amuse", "مقبلات باردة", "Cold starters", "#2E9E5B", "cold", 8, ["حساسية", "من غير مكسرات"]),
      C("hotstarters", "مقبلات سخنة", "Hot starters", "#F4511E", "hot", 12, ["حساسية", "من غير زبدة"]),
      C("mains", "أطباق رئيسية", "Mains", "#E53935", "hot", 22, ["حساسية", "الصوص على جنب", "من غير جلوتين"], ["doneness", "side"]),
      C("desserts", "حلويات", "Desserts", "#D81B60", "pastry", 10, ["شمعة عيد ميلاد", "من غير مكسرات"]),
      C("drinks", "مشروبات", "Drinks", "#039BE5", "bar", 4, ["من غير تلج"]),
    ],
    stations: [STATIONS.cold, STATIONS.hot, STATIONS.pastry, STATIONS.bar],
    modifiers: ["doneness", "side"],
  },
  cloud: {
    pos: { tableService: "none", askGuests: false, serviceCharge: { rate: 0, modes: [], minGuests: 0, removable: true }, tips: { ...BASE_POS.tips, on: false, presetsPct: [], pooling: "none" }, orderTypes: { dineIn: false, takeaway: true, delivery: true, aggregator: true, pickupLater: true, driveThru: false }, startScreen: "channels", deviceRoles: ["main", "callcenter", "kitchen", "pass"] },
    menu: { aggregatorMarkupPct: 20, photosOnPos: false },
    kitchen: { pickupBoard: false, amberMin: 8, redMin: 15 },
    categories: [
      C("meals", "وجبات", "Meals", "#E53935", "hot", 15, ["حراق", "من غير بصل", "صوص على جنب"], ["side", "extras"]),
      C("sandwiches", "ساندوتشات", "Sandwiches", "#F4511E", "hot", 10, ["مقطع نصين", "من غير مايونيز"], ["extras", "sauce"]),
      C("boxes", "بوكسات وعروض", "Boxes", "#8E24AA", "pack", 15, ["أدوات أكل زيادة"]),
      C("drinks", "مشروبات", "Drinks", "#039BE5", "pack", 1, []),
    ],
    stations: [STATIONS.hot, STATIONS.fryer, STATIONS.pack],
    modifiers: ["side", "extras", "sauce"],
  },
  juice: {
    pos: { tableService: "counter", askGuests: false, serviceCharge: { rate: 0, modes: [], minGuests: 0, removable: true }, quickCash: [20, 50, 100, 200], deviceRoles: ["main", "pass"] },
    kitchen: { mode: "printers", pickupBoard: true, amberMin: 4, redMin: 8 },
    categories: [
      C("fresh", "عصير فريش", "Fresh juice", "#7CB342", "bar", 4, ["من غير سكر", "سكر قليل", "تلج قليل"], ["size", "sugar", "ice"]),
      C("smoothies", "سموذي", "Smoothies", "#D81B60", "bar", 5, ["لبن نباتي", "من غير سكر"], ["size", "milk"]),
      C("cocktails", "كوكتيلات", "Cocktails", "#8E24AA", "bar", 5, ["من غير آيس كريم", "تلج زيادة"], ["size"]),
      C("salads", "فروت سلاط", "Fruit salad", "#F8BB18", "cold", 4, ["من غير قشطة", "عسل زيادة"]),
    ],
    stations: [STATIONS.bar, STATIONS.cold],
    modifiers: ["size", "sugar", "ice", "milk"],
  },
  bakery: {
    pos: { tableService: "none", askGuests: false, barcode: true, serviceCharge: { rate: 0, modes: [], minGuests: 0, removable: true }, tips: { ...BASE_POS.tips, on: false, presetsPct: [], pooling: "none" }, orderTypes: { dineIn: false, takeaway: true, delivery: true, aggregator: true, pickupLater: true, driveThru: false }, openPriceItems: true },
    menu: { photosOnPos: true, outOfStock: "hide" },
    kitchen: { mode: "printers", amberMin: 10, redMin: 30 },
    categories: [
      C("bread", "عيش ومخبوزات", "Breads", "#6D4C41", "oven", 2, ["مقطع شرايح", "مسخن"], ["weight"]),
      C("oriental", "حلويات شرقية", "Oriental sweets", "#F8BB18", "pastry", 2, ["علبة هدية", "شربات على جنب"], ["weight"]),
      C("cakes", "تورت وجاتوه", "Cakes", "#D81B60", "pastry", 5, ["الكتابة على التورتة", "شمع", "علبة هدية"]),
      C("savory", "معجنات حادقة", "Savory", "#F4511E", "oven", 6, ["مسخن"]),
    ],
    stations: [STATIONS.oven, STATIONS.pastry, STATIONS.pack],
    modifiers: ["weight"],
  },
  chain: {
    pos: { approvals: { ...BASE_POS.approvals, maxDiscountPct: 5, reprint: "manager", noSale: "manager" }, dayClose: { ...BASE_POS.dayClose, perDevice: true, blockOpen: true }, deviceRoles: ["main", "entry", "callcenter", "kitchen", "kiosk", "pass"], customerCredit: { on: true, defaultLimit: 5000 } },
    menu: { aggregatorMarkupPct: 15, autoSku: true },
    categories: [
      C("mains", "أطباق رئيسية", "Mains", "#E53935", "hot", 15, ["من غير بصل", "حراق", "صوص على جنب"], ["side", "extras"]),
      C("sandwiches", "ساندوتشات", "Sandwiches", "#F4511E", "hot", 10, ["من غير مايونيز", "مقطع نصين"], ["extras", "sauce"]),
      C("sides", "أطباق جانبية", "Sides", "#F8BB18", "fryer", 6, ["مقرمشة زيادة"]),
      C("drinks", "مشروبات", "Drinks", "#039BE5", "bar", 2, ["تلج قليل"], ["ice"]),
      C("desserts", "حلويات", "Desserts", "#D81B60", "pastry", 4, []),
    ],
    stations: [STATIONS.hot, STATIONS.fryer, STATIONS.bar, STATIONS.pastry],
    modifiers: ["side", "extras", "sauce", "ice"],
  },
};

/** user types per size: the names restaurants use, on the five system levels */
export function rolesFor(size: SizeTier, type: BusinessType): RolePreset[] {
  const kitchenName = type === "cafe" || type === "juice" ? "باريستا" : type === "bakery" ? "خباز" : "شيف";
  const base: RolePreset[] = [
    { id: "owner", name: "المالك", role: "admin" },
    { id: "cashier", name: "كاشير", role: "cashier" },
    { id: "kitchen", name: kitchenName, role: "chef" },
  ];
  if (size === "small") return base;
  const mid: RolePreset[] = [...base, { id: "shift", name: "مدير وردية", role: "manager" }, { id: "helper", name: "مساعد مطبخ", role: "kitchen" }];
  if (type !== "cloud" && type !== "bakery") mid.push({ id: "captain", name: "كابتن صالة", role: "cashier" });
  if (size === "medium") return mid;
  const large: RolePreset[] = [...mid, { id: "headchef", name: "شيف رئيسي", role: "chef" }, { id: "accountant", name: "محاسب", role: "manager" }, { id: "callcenter", name: "كول سنتر", role: "cashier" }];
  if (size === "large") return large;
  return [...large, { id: "area", name: "مدير منطقة", role: "admin" }, { id: "auditor", name: "مراجع", role: "manager" }];
}

const deep = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** the full profile of a business type and size */
export function buildPreset(type: BusinessType, size: SizeTier = "medium"): RestaurantProfile {
  const sh = SHAPES[type];
  const pos: PosProfile = { ...deep(BASE_POS), ...deep(sh.pos ?? {}) };
  // the bigger the restaurant, the stricter: chains and large ones close per device and ask a manager for more
  if (size === "chain" || size === "large") pos.dayClose = { ...pos.dayClose, perDevice: true };
  if (size === "small") pos.approvals = { ...pos.approvals, voidAfterSend: "reason", refund: "reason", maxDiscountPct: Math.max(pos.approvals.maxDiscountPct, 20) };
  if (size === "chain") pos.approvals = { ...pos.approvals, maxDiscountPct: Math.min(pos.approvals.maxDiscountPct, 5), reprint: "manager", noSale: "manager" };
  if (!pos.orderTypes.dineIn) pos.tableService = "none";
  const menu: MenuProfile = { ...deep(BASE_MENU), ...deep(sh.menu ?? {}), categories: deep(sh.categories) };
  const notes: NotesProfile = { ...deep(BASE_NOTES), ...deep(sh.notes ?? {}), modifierTemplates: sh.modifiers.map((k) => deep(MODIFIERS[k])).filter(Boolean) };
  const kitchen: KitchenProfile = { ...deep(BASE_KITCHEN), ...deep(sh.kitchen ?? {}), stations: deep(sh.stations) };
  if (pos.courses) kitchen.fireCourses = kitchen.fireCourses ?? "manual";
  return {
    version: 1,
    businessType: type,
    size,
    appliedAt: null,
    pos,
    menu,
    notes,
    kitchen,
    roles: rolesFor(size, type),
    receipt: { paper: "80", showLogo: true, showQr: true, itemNotes: false, modifiers: true, waiter: pos.tableService === "full", footer: "شكراً لزيارتكم" },
    chartTemplate: sh.chart ?? "eg-restaurant",
  };
}

/** the default profile of a restaurant that never ran the onboarding: a medium casual restaurant */
export const DEFAULT_PROFILE: RestaurantProfile = buildPreset("casual", "medium");

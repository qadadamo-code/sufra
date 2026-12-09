/**
 * Central-kitchen manufacturing (التصنيع) — the "Cost Control System" document as a system
 * (supabase/migrations/0015_production.sql; src/modules/production). Nothing here names a product: categories, meat
 * cuts, storage methods and the raw materials the methods use are all defined by the restaurant in the constants.
 *
 *  - A manufactured product (MfgProduct) is made in batches (MfgBatch, "تشغيلة") by a chef, with one of the
 *    manufacturing methods of the Cost Control document: by weight, by portion, from one raw material, burger.
 *  - Every batch is signed by the chef who made it and carries a batch number
 *    `<category code>-<DDMMYYYY>#<run of the day>(<chef code>)`, production and expiry dates (the sticker).
 *  - Quantities are in the stock item's base unit (g / ml / pc); money is Units (0.00001 EGP).
 */
import type { Units } from "@/lib/money";

interface Row {
  id: string;
  createdAt: string;
  updatedAt: string;
  restaurantId: string;
}
interface Loc {
  ar: string;
  en: string;
}

/** طريقة التصنيع */
export type MfgMethod =
  /** 1 · تصنيع مباشر يخزن بالوزن (صوصات باردة، خلطات ساخنة) */
  | "weight"
  /** 2 · تصنيع مباشر يخزن بحصة محددة "بورشن" */
  | "portion"
  /** 3 · منتجات من مادة خام واحدة (مثل الدجاج) — the id stays "chicken", the raw material is chosen per batch */
  | "chicken"
  /** 4 · البرجر (لحم / دجاج) */
  | "burger";

/** Chicken products only: how the piece is weighed against its marinade. */
export type MfgChickenMode =
  /** تصنيع مباشر لمنتج بالوزن (فرم، بايتس) */
  | "weight"
  /** متبل قبل العد (ناجيتس، كوردن بلو) */
  | "pre_count"
  /** متبل بعد العد (كرسبي، ستيك) */
  | "post_count";

/** id of a category defined in the constants (MfgSettings.productCategories) */
export type MfgCategory = string;
/** فئة الأصناف المصنعة: defined by the restaurant, with the code that starts the batch number. */
export interface MfgCategoryDef {
  id: string;
  name: Loc;
  code: number;
  /**
   * فيها برجر؟ (Saqr 2026-11-28): non-null = the category holds burger products. Each product says whether it is meat or
   * chicken (MfgMethodSetup.burger); this value is only what a product saved before that inherits.
   */
  burger: "beef" | "chicken" | null;
}
/** طبيعة فئة الخام (Saqr 2026-11-28): fixed kinds the system needs to know a category by */
export type RawCatKind = "meat" | "chicken" | "packaging";
/** a meat cut of a beef burger product: its raw material and the fat it takes per kilo */
export interface MfgCut { id: string; stockItemId: string | null; fatGramsPerKg: number }
/**
 * أسئلة طريقة التصنيع (Saqr 2026-11-28): asked on the product instead of the old system constants. A missing field
 * means the product still follows the old constants (meat types, fat, minced chicken, the one raw material).
 */
export interface MfgMethodSetup {
  /** مادة خام واحدة: the raw material the product is cut from */
  rawItemId?: string | null;
  /** البرجر: meat or chicken */
  burger?: "beef" | "chicken";
  /** برجر لحم: the cuts the chef picks from on the batch, each with its fat grams per kilo */
  cuts?: MfgCut[];
  /** برجر لحم: the fat added (raw or manufactured), costed at its price */
  fatItemId?: string | null;
  /** برجر دجاج: the minced chicken (raw or manufactured) */
  minceItemId?: string | null;
}
export type MfgStorageTemp = "chilled" | "frozen" | "room";

/** One ingredient of a recipe: `qty` base units of a stock item. */
export interface MfgRecipeLine {
  itemId: string;
  qty: number;
  /** sale items only: "dine" = only on a dine-in order (ورق صواني), "pickup" = only on takeaway/delivery (علبة، شنطة). Missing = both. */
  use?: LineUse;
}
/** محلي / استلام (Saqr 2026-11-25): the packaging that goes with one kind of order only */
export type LineUse = "dine" | "pickup";

export interface MfgProduct extends Row {
  code: string;
  name: Loc;
  category: MfgCategory;
  /** numeric category code — the first part of the batch number */
  categoryCode: number;
  method: MfgMethod;
  chickenMode: MfgChickenMode | null;
  /** the recipe was saved in الوصفات (it may have no ingredients yet) */
  recipeDefined?: boolean;
  /** ملاحظات التصنيع: written with the recipe, shown when the product is manufactured */
  mfgNotes?: string;
  /** وصفة رئيسية / فرعية / تتبيلة */
  recipeType: "main" | "sub" | "marinade";
  /** stored and costed per kilo or per piece */
  unit: "kg" | "pc";
  /** وزن الحصة (جم) */
  portionGrams: number | null;
  /** طريقة التخزين (كيس صغير، نايلون مكبس، GN 1/1 …) */
  storageMethod: string;
  storageTemp: MfgStorageTemp;
  /** نوع المخزن (STORE_TYPES id); unset = read from storageTemp */
  storeType?: string | null;
  /** صلاحية المنتج بالأيام */
  shelfLifeDays: number;
  /** شرح مبسط للمكونات — يطبع على ستيكر الصلاحية */
  ingredientsText: string;
  /**
   * Recipe. weight / portion methods: quantities for ONE meal (عدد الوجبات multiplies them).
   * single raw material / burger: quantities per 1 kg of the net raw material or meat.
   */
  lines: MfgRecipeLine[];
  /** باكيج التخزين, scaled like `lines`: costed on the batch, never part of the product's weight */
  packaging: MfgRecipeLine[];
  /** the stock item this product is held as (kind "prep") */
  stockItemId: string;
  /* Cost Control 3.2 — optional so older rows stay valid */
  imageUrl?: string | null;
  /** وحدة التصنيع, from the constants */
  mfgUnit?: string;
  /** كمية وحدة التخزين: how much of the product one storage unit holds */
  storageQty?: number | null;
  /** 0068: the answers to its method's questions (MfgMethodSetup) */
  setup?: MfgMethodSetup | null;
  active: boolean;
  sort: number;
}

export type MfgInputRole = "main" | "fat" | "ingredient" | "packaging";
export interface MfgBatchInput {
  itemId: string;
  name: Loc;
  role: MfgInputRole;
  /** base units taken out of stock */
  qty: number;
  /** grams this line adds to the mix (0 for packaging and piece items) */
  weightG: number;
  unitCost: Units;
  cost: Units;
  /** chicken batches: which output this line belongs to */
  outputIndex: number | null;
}

export interface MfgBatchOutput {
  /** the warehouse chosen for this product when the batch was saved (absent on older batches) */
  locationId?: string | null;
  productId: string;
  stockItemId: string;
  name: Loc;
  unit: "kg" | "pc";
  weightKg: number | null;
  count: number | null;
  portionGrams: number | null;
  /** هدر / فرق الميزان بالجرام لهذا المنتج */
  scaleDiffG: number;
  totalCost: Units;
  /** سعر الكيلو أو سعر القطعة */
  unitCost: Units;
  shelfLifeDays: number;
  expiresAt: string;
  storageTemp: MfgStorageTemp;
  storageMethod: string;
  ingredientsText: string;
}

export interface MfgBatch extends Row {
  branchId: string;
  locationId: string;
  /** رقم التشغيلة: 2-21102026#1(5) */
  number: string;
  seq: number;
  method: MfgMethod;
  category: MfgCategory;
  categoryCode: number;
  madeAt: string;
  /** business day "YYYY-MM-DD" (Cairo) */
  day: string;
  /** the chef who made it: membership id + a snapshot of the name and code */
  chefId: string;
  chefName: string;
  chefCode: number;
  /** عدد الوجبات (weight / portion) */
  meals: number | null;
  /** main raw material: the one the batch was cut from, or the meat cut */
  mainItemId: string | null;
  /** وزن المادة الخام / اللحم قبل التشغيل */
  mainWeightKg: number | null;
  /** الوزن الصافي: sauce after cooking, meat after trimming */
  netWeightKg: number | null;
  /** الوزن الإجمالي للمكونات قبل التجهيز */
  grossWeightKg: number | null;
  fatWeightKg: number | null;
  suggestedFatKg: number | null;
  meatTypeId: string | null;
  /** portion method */
  expectedCount: number | null;
  /** الهدر: grams (weight) or pieces (portion) */
  waste: number | null;
  debrisKg: number | null;
  /** نسبة الدوبريه، basis points */
  debrisBp: number | null;
  scaleDiffG: number | null;
  inputs: MfgBatchInput[];
  outputs: MfgBatchOutput[];
  totalCost: Units;
  status: "done" | "void";
  voidedBy: string | null;
  voidedAt: string | null;
  voidReason: string;
  note: string;
  labelsPrinted: number;
  /** stock moves of this batch share this group id */
  moveGroupId: string;
}

export interface MfgMeatType {
  id: string;
  name: Loc;
  /** the raw stock item this cut is bought as */
  stockItemId: string | null;
  /** وزن الدهن المقترح: grams of fat per kilo of trimmed meat */
  fatGramsPerKg: number;
}

/** ثوابت التصنيع — one row per restaurant. */
export interface MfgSettings extends Row {
  /** membership id → chef code printed in the batch number */
  chefCodes: Record<string, number>;
  meatTypes: MfgMeatType[];
  storageMethods: string[];
  /** فئات الأصناف المصنعة; absent on rows saved before categories became constants */
  productCategories?: MfgCategoryDef[];
  /** the raw material the single-raw-material method offers first (the chef can pick another per batch) */
  chickenItemId: string | null;
  /** the fat raw material used in meat burgers, costed at its purchase price */
  rawFatItemId: string | null;
  /** no longer used (kept for rows saved earlier) */
  burgerFatItemId?: string | null;
  /** minced chicken used in chicken burgers */
  mincedChickenItemId: string | null;
  /** where finished products are stored */
  productLocationId: string | null;
  /** the remaining constants of the Cost Control document (section 4) */
  lists?: MfgLists | null;
}

export interface MfgUnitDef { name: string; base: "g" | "ml" | "pc"; factor: number }
export interface StoreTypeDef {
  id: string;
  name: string;
  temp: number | null;
}
export interface MfgLists {
  /** الكاشير والكول سنتر بيفتحوا على الأجهزة المسجلة بس (Saqr 2026-12-04, اعدادات التشغيل > الكاشير) */
  posDevicesOnly?: boolean;
  /** شاشة المطبخ تفتح على أجهزة المطبخ المسجلة بس (Saqr 2026-12-04) */
  kitchenDevicesOnly?: boolean;
  /** الكول سنتر يفتح على أجهزته المسجلة بس (Saqr 2026-12-04); undefined = same as posDevicesOnly */
  ccDevicesOnly?: boolean;
  /** الكول سنتر شغال (Saqr 2026-12-04); undefined = on */
  callCenterOn?: boolean;
  /** أنواع مخازن مضافة (Saqr 2026-11-28), after the four fixed ones; each with its temperature */
  storeTypes?: StoreTypeDef[];
  /** المنيو: الخيارات الجانبية (زي Side Options في Bonbell), the names a group's options are picked from; price in pounds */
  /** عدد الوجبات في تصنيع صنف: the ready buttons (Saqr 2026-11-25), default 0.5 · 1 · 2 · 4 · 8 */
  mealOptions?: number[];
  /** اللاسلكي (Saqr 2026-11-25): who may use it, with whom, and the group chats */
  radio?: RadioSetup;
  /** الطابعات وشكل الفاتورة وطلبية المطبخ (Saqr 2026-11-25, التشغيل > اعدادات التشغيل) */
  printing?: PrintSetup;
  /** اعدادات التشغيل لكل فرع (Saqr 2026-11-25); a branch without its own uses `printing` */
  printingByBranch?: Record<string, PrintSetup>;
  /** مجموعات خيارات مخفية عن كل الأصناف المربوطة بيها (Saqr 2026-12-04 21:01) */
  offGroups?: string[];
  /** اعدادات تكلفة المنيو (Saqr 2026-12-06): نسبة التكلفة من السعر اللي فوقها بتتلون بالأحمر (افتراضي 40) */
  menuCostWarnPct?: number;
  /** خيارات مخفية عن صنف واحد (Saqr 2026-12-04 23:05): itemId → ids of options of its linked groups it doesn't offer */
  itemOffMods?: Record<string, string[]>;
  /** أصناف اتحذفت بعد ما اتباع منها (Saqr 2026-12-05): الصف بيفضل علشان الفواتير القديمة، ومخفي من كل الشاشات */
  deletedItems?: string[];
  sideOptions?: { id: string; name: string; nameAr?: string; price: number; /** سعر 2 و3 (Saqr 2026-12-04): حسب مستوى سعر قناة البيع، فاضي = سعر 1 */ price2?: number; price3?: number; available?: boolean; menuItemId?: string | null; /** صورة الخيار الإضافي اللي مش صنف رئيسي (Saqr 2026-12-02) */ image?: string | null; /** مكونات الخيار (Saqr 2026-12-03): أصناف المنيو اللي جوه الخيار وكمية كل صنف، لتكلفته وخصم مخزونه */ parts?: { itemId: string; qty: number }[] | null }[];
  /** الإضافات لكل فرع (Saqr 2026-11-28): another branch's own side options (same ids, its own names, prices and on/off); the main branch keeps `sideOptions`. A branch with none yet starts from the main branch's list */
  sideOptionsByBranch?: Record<string, NonNullable<MfgLists["sideOptions"]>>;
  /** وحدة التخزين لمواد الخام */
  storageUnits: string[];
  /** وحدة التصنيع لمواد الخام */
  mfgUnits: MfgUnitDef[];
  /** فئات مواد الخام */
  rawCategories: string[];
  /** طبيعة كل فئة خام (Saqr 2026-11-28): category name → kind. A category not listed is a plain one. */
  rawCategoryKinds?: Record<string, RawCatKind>;
  /** فئة الخام that holds the meats: تعريف اللحوم offers only its raw materials. Unset = the category named لحوم. */
  meatCategory?: string;
  /** فئة الخام that holds storage packaging: باكيج التخزين offers only its raw materials. Unset = the category named تغليف. */
  packagingCategory?: string;
  /** فئة الأصناف المصنعة whose products دجاج الفرم may pick (id of a product category). Unset = the category named دجاج. */
  chickenProductCategory?: string;
  /** أنواع المخازن */
  /** the removed "تعريف أنواع المخازن" list: kept only as saved, no screen reads it */
  warehouseTypes?: { id: string; name: string; holds: "raw" | "products" | "branch" }[];
  /** أنواع البرجر */
  burgerTypes: { id: "beef" | "chicken"; name: string }[];
  /** اسماء الوصفات */
  recipeNames: { main: string; sub: string; marinade: string };
  /** sticker sizes added by the restaurant (mm), offered next to the built-in ones */
  labelSizes?: MfgLabelSize[];
  /** مدى أكواد كل فئة: raw by category name, sale and product by category id. Ranges of one kind never overlap. */
  codeRanges?: { raw?: Record<string, CodeRange>; sale?: Record<string, CodeRange>; product?: Record<string, CodeRange> };
  /** أنواع المستخدمين (طبيعة المستخدم): the name the restaurant uses and the permissions it gives */
  userTypes?: MfgUserType[];
  /** membership id → user type id */
  userTypeOf?: Record<string, string>;
}
/**
 * طبيعة المستخدم. Its users take their codes from one range: `from` … `from + count − 1`. Ranges of two types never overlap.
 * (`code` is the first shape of this, kept so rows saved with it still read.)
 */
/** Codes `from` … `from + count − 1` */
export interface CodeRange { from: number; count: number }
/** مقاس ستيكر مضاف من شاشة الطباعة، بالمليمتر */
export interface MfgLabelSize { w: number; h: number }
export interface MfgUserType { id: string; name: string; from?: number; count?: number; code?: number; role: "admin" | "manager" | "chef" | "kitchen" | "cashier"; /** the screens its users may open (module ids); missing = what the role allows */ screens?: string[]; /** may see prices and costs (الأمور المالية); unset = only the level that manages users */ seePrices?: boolean; /** may take changes back from السجل والاسترجاع; unset = only the level that manages users */ restore?: boolean; /** what its users may do in الحسابات (finance/perms.ts); unset = what the level allows */ finance?: string[]; /** the other permissions ticked on the role (cc/perms.ts: supply.branch, supply.handle, purchase.handle); unset = what the level allows */ perms?: string[]; /** the detailed permissions, "area:act" (cc/access.ts); unset = every action on the tabs of its screens */ access?: string[]; /** 2 = `access` saved after the ملخص tabs were added (2026-11-22) */ accessVer?: number; /** طلب موافقة المدير من موبايله لمستخدمين الدور ده (Saqr 2026-12-04): يرن كام ثانية، ولو محدش رد يتبعت للمالك أو يتلغي */ approval?: { ringSec?: number; onTimeout?: "owner" | "cancel" } }

/* ───────── قوائم فتح وقفل الوردية (0016_checklists.sql; src/modules/checklists) ───────── */

export type ChecklistKind = "opening" | "closing" | "other";
export type ChecklistArea = "kitchen" | "cashier" | "floor" | "all";

export interface ChecklistTask {
  id: string;
  text: Loc;
}

/** A list of tasks done every day by one department (kitchen opening, cashier closing …). */
export interface ChecklistTemplate extends Row {
  name: Loc;
  kind: ChecklistKind;
  area: ChecklistArea;
  /** roles that do this list; empty = everyone */
  roles: string[];
  items: ChecklistTask[];
  active: boolean;
  sort: number;
}

export interface ChecklistRunItem {
  taskId: string;
  text: Loc;
  /** membership id of who ticked it, with a snapshot of the name */
  doneBy: string | null;
  doneByName: string;
  doneAt: string | null;
  note: string;
}

/** One list on one business day in one branch: who ticked what and when. */
export interface ChecklistRun extends Row {
  branchId: string;
  templateId: string;
  templateName: Loc;
  kind: ChecklistKind;
  area: ChecklistArea;
  /** business day "YYYY-MM-DD" (Cairo) */
  day: string;
  items: ChecklistRunItem[];
  startedBy: string | null;
  startedByName: string;
  startedAt: string;
  completedAt: string | null;
}

/** اللاسلكي: per employee (membership id) allowed or not and the people they may talk to; named groups. */
export interface RadioSetup {
  access: Record<string, { on: boolean; peers: "all" | string[]; /** مباشر: hears messages at once and talks from the floating mic, like a walkie-talkie */ live?: boolean }>;
  groups: { id: string; name: string; memberIds: string[]; /** مين يقدر يتكلم فيها (الباقي بيسمع بس); none = everyone */ sendIds?: string[] }[];
}

/** a printer of the system: a name and its paper; it prints from the device set as that printer (see cc/print) */
export interface PrinterDef { id: string; name: string; paper: "58" | "80"; /** عنوان الطابعة على الشبكة */ ip?: string; /** فواتير الكاشير، طلبيات المطبخ (ESC/POS) أو ستيكرات (TSPL); none = فواتير (older printers did both) */ kind?: "receipt" | "kitchen" | "label"; /** طابعة احتياطية (Saqr 2026-12-09): الشغل يتحول عليها لو دي ما طبعتش بعد backupAfterSec ثانية */ backupId?: string | null; backupAfterSec?: number }
export interface KitchenTicketDesign {
  fontSize: number;
  header: string;
  channel: boolean;
  table: boolean;
  customer: boolean;
  modifiers: boolean;
  notes: boolean;
  time: boolean;
  cashier: boolean;
  /** كود الطلب في تطبيق التوصيل (Saqr 2026-11-25) */
  appCode?: boolean;
  /** ترتيب البيانات ومكانها: keys in print order; keys in `bottom` print under the items */
  layout?: { order: string[]; bottom: string[] };
  /** الهامش فوق الطلبية بالمليمتر (Saqr 2026-11-26) */
  topMarginMm?: number;
}
export interface PrintSetup {
  printers: PrinterDef[];
  receiptPrinterId: string | null;
  /** طابعة المطبخ مفعلة: tickets print; off = the kitchen works on the internal kitchen screen only */
  kitchenPrint: boolean;
  /** where a category with no printer of its own prints */
  kitchenDefaultPrinterId: string | null;
  /** menu category id → printer ids (more than one allowed) */
  categoryPrinters: Record<string, string[]>;
  kitchen: KitchenTicketDesign;
  /** محطة الطباعة: a Windows PC with the station program prints every job by IP */
  stationOn?: boolean;
  /** طابعة ستيكرات الصلاحية (التصنيع) */
  stickerPrinterId?: string | null;
  /** ترتيب الأصناف في طلبية وشاشة المطبخ (Saqr 2026-11-26): as entered, or by the menu category order */
  kitchenSort?: "entry" | "category" | "custom";
  /** ترتيب خاص (Saqr 2026-11-28): menu category ids in the order the kitchen shows them; a category not listed goes after, by the menu order */
  kitchenCatOrder?: string[];
  /** ترتيب فئات الكاشير (Saqr 2026-11-28): menu category ids in the order the cashier shows them; empty = the menu order */
  posCatOrder?: string[];
  /** قفل عهدة المندوبين عند تسليم الوردية (Saqr 2026-11-29): close_all = لازم كل الفواتير المفتوحة تتقفل الأول؛ carry = تترحل مفتوحة بإجماليها */
  deliveryClose?: "close_all" | "carry";
  /** إقفال اليوم (Saqr 2026-12-05): الساعة (0-23، توقيت القاهرة) اللي اليوم بيتقفل فيها تلقائي لو محدش قفله؛ null = من غير إقفال تلقائي */
  dayAutoHour?: number | null;
  /** ممنوع إقفال اليوم لو فيه فواتير مفتوحة؛ من غيره الفواتير المفتوحة بتترحل لليوم اللي بعده */
  dayBlockOpen?: boolean;
  /** جهاز محطة الطباعة في الفرع (Saqr 2026-12-09): الجهاز ده بس بيطلب تنزيل المحطة */
  stationHostId?: string | null;
  /** تنبيه وقوف المحطة (Saqr 2026-12-09): بعد كام دقيقة، ولمين (موبايلات المستخدمين دول) */
  stationAlert?: { on: boolean; minutes: number; to: string[] } | null;
  /** أسباب حركات الدرج (Saqr 2026-12-03): الإيداع والصرف وفتح الصندوق بدون بيع */
  drawerReasons?: { in: string[]; out: string[]; no_sale: string[] };
  /** شاشة المندوب والمشرف (Saqr 2026-12-02): اعدادات التشغيل > التوصيل */
  driverRules?: Partial<DriverRules>;
  /** نظام الصالة (Saqr 2026-11-29): اعدادات التشغيل > الصالة */
  hall?: Partial<HallSetup>;
  /** الكشك (Saqr 2026-12-03): اعدادات التشغيل > الكشك */
  kiosk?: Partial<KioskSetup>;
  /** وقت الأوردر في نظام الطابعات (Saqr 2026-11-26): the first `baseOrders` orders in the kitchen take `baseMin`, each order past them `perOrder` more, plus `perCategory` per distinct category */
  kitchenTime?: KitchenTime;
  /** مراجعة (Saqr 2026-11-27, شاشة المطبخ التفاعلية): minutes after send before a line not made ready goes to «مراجعة»; 0 = off */
  kitchenReviewMin?: number;
}

export interface DriverRules {
  /** الاستلام مسموح بس لو المندوب في حدود كام متر من الفرع (0 = من غير شرط) */
  pickupM: number;
  /** التسليم مسموح بس لو المندوب في حدود كام متر من الزبون (0 = من غير شرط) */
  dropM: number;
  /** الطلب جاهز والمندوب ما استلمش بعد كام دقيقة = متأخر في الاستلام */
  latePickupMin: number;
  /** المندوب في الطريق أكتر من كام دقيقة = متأخر في التسليم */
  lateRoadMin: number;
  /** آخر موقع أقدم من كام دقيقة = الموقع مقطوع */
  staleGpsMin: number;
  /** الطلب من غير مندوب بعد كام دقيقة من فتحه = تنبيه للمشرف */
  unassignedMin: number;
}

export interface KitchenTime {
  baseMin: number;
  baseOrders: number;
  perOrder: number;
  perCategory: number;
}

/** نظام الصالة (Saqr 2026-11-29): خدمة ذاتية، شبه ذاتية، أو خدمة كاملة */
export type HallSystem = "self" | "semi" | "full";
/** الكشك (Saqr 2026-12-03): the customer orders on a touch screen in the restaurant; an extra channel tied to the cashier */
export interface KioskSetup {
  on: boolean;
  /** صالة / تيك أواي: which the customer may pick */
  dineIn: boolean;
  takeaway: boolean;
  /** sales channel of each (empty = the channel of that order type) */
  dineChannelId: string | null;
  takeawayChannelId: string | null;
  /** cashier = يدفع عند الكاشير; card = بالكارت على الكشك (needs a payment provider); both = the customer picks */
  pay: "cashier" | "card" | "both";
  /** after_pay = the kitchen gets it once paid; now = at once */
  kitchen: "after_pay" | "now";
  /** menu categories shown (empty = all of the cashier's) */
  catIds: string[];
  /** ask the customer's phone: off / optional */
  phone: "off" | "optional";
  /** back to the welcome screen after this many seconds without a touch */
  idleSec: number;
  welcome: string;
  /** the code that takes the device out of kiosk mode */
  exitPin: string;
  /** prints the customer's order number slip on the receipt printer */
  printSlip: boolean;
}

export interface HallSetup {
  system: HallSystem;
  /** أجهزة الاستدعاء (بيجر): أرقامها، والكاشير بيختار واحد لطلب الصالة */
  pagers: { on: boolean; numbers: string[] };
  /** شاشة الاستدعاء (كيو) */
  queue: {
    on: boolean; title: string; sound: "bell" | "chime" | "none"; theme: "dark" | "light"; info: string;
    /** صور وفيديوهات الوجبات (لينكات؛ الفيديو بامتداده mp4/webm/mov) */
    images: string[];
    /** مكان الصور والفيديوهات على الشاشة وحجمها (Saqr 2026-11-30) */
    mediaAt?: "end" | "start" | "top" | "bottom";
    mediaSize?: "s" | "m" | "l";
  };
  /** الاستدعاء من غير بيجر: QR على الفاتورة يفتح شاشة الزبون */
  qr: {
    on: boolean;
    title: string;
    welcome: string;
    survey: { on: boolean; questions: string[] };
    googleUrl: string;
    /** مكافأة على الاستطلاع بس (جوجل بتمنع المكافأة على التقييم) */
    reward: { on: boolean; kind: "pct" | "amount"; value: number; days: number; note: string };
  };
  /** المرافق اللي الويتر يقدر ينادي الخدمات ليها (حمامات، مدخل، منطقة أطفال…) */
  facilities: string[];
  /** مهام الموظفين الدورية: كل مهمة كل كام دقيقة، والموظف بيدوس «تم» */
  tasks: StaffTask[];
}
export interface StaffTask {
  id: string;
  title: string;
  place: string;
  /** كل كام دقيقة */
  everyMin: number;
  /** from/to "HH:MM" (empty = all day) */
  from?: string;
  to?: string;
  /** مهام الموظفين (Saqr 2026-12-02): every = كل كام دقيقة، at = في مواعيد محددة، shift = مرة خلال الدوام */
  mode?: "every" | "at" | "shift";
  /** mode "at": "HH:MM" */
  at?: string[];
  /** الموظفين المسؤولين (فاضي = مهمة عامة لأي موظف) */
  memberIds?: string[];
  /** يطلب صورة النتيجة عند الانتهاء (default true) */
  photo?: boolean;
}

/**
 * The back-office settings catalogue — every setting of every headline, with its type, default and scope. The settings
 * centre (control panel) lists, searches and edits these; `resolveSetting` (control.ts) picks the value that applies.
 * Open owner decisions are settings with a sensible default (see docs/spec/back-office.md).
 */
import type { Headline, Scope, SettingDef, SettingType } from "@/data/backOfficeTypes";

const S = (headline: Headline, key: string, ar: string, en: string, type: SettingType, def: unknown, scope: Scope, extra: Partial<SettingDef> = {}): SettingDef => ({ key, headline, label: { ar, en }, type, default: def, scope, ...extra });

export const SETTINGS: SettingDef[] = [
  // ── finance ──
  S("finance", "fin.vatRate", "نسبة ضريبة القيمة المضافة", "VAT rate", "percent", 14, "org", { min: 0, max: 30 }),
  S("finance", "fin.serviceRate", "نسبة الخدمة", "Service charge rate", "percent", 12, "branch", { min: 0, max: 20 }),
  S("finance", "fin.pricesIncludeVat", "أسعار المنيو شاملة الضريبة", "Menu prices include VAT", "boolean", true, "org"),
  S("finance", "fin.vatOnService", "الضريبة على الخدمة", "VAT charged on service", "boolean", true, "org"),
  S("finance", "fin.serviceTreatment", "معالجة الخدمة", "Service charge treatment", "enum", "revenue", "org", { options: ["revenue", "liability"] }),
  S("finance", "fin.perpetualCogs", "تكلفة المبيعات مع كل بيع", "Post COGS with each sale", "boolean", true, "org"),
  S("finance", "fin.backdateDays", "أقصى أيام للقيد بتاريخ سابق", "Max back-dating days", "days", 7, "role", { min: 0, max: 90 }),
  S("finance", "fin.manualJournalApprovalAbove", "موافقة على القيد اليدوي فوق", "Manual journal approval above", "money", 500000, "org"),
  S("finance", "fin.budgetFlagPct", "تنبيه تجاوز الموازنة عند %", "Budget overrun flag %", "percent", 10, "org"),
  S("finance", "fin.autoSoftCloseDay", "إقفال مبدئي تلقائي يوم", "Auto soft-close on day", "number", 5, "org", { min: 0, max: 28 }),
  S("finance", "fin.costCentreMode", "مراكز التكلفة", "Cost centre per", "enum", "branch", "org", { options: ["branch", "branch_department", "none"] }),
  S("finance", "fin.allocationDriver", "أساس توزيع المصروفات المشتركة", "Shared cost driver", "enum", "sales", "org", { options: ["sales", "headcount", "area", "equal"] }),
  S("finance", "fin.etaEnvironment", "بيئة الفاتورة الإلكترونية", "ETA environment", "enum", "preprod", "org", { options: ["preprod", "prod"] }),
  S("finance", "fin.etaMode", "نوع المستند الإلكتروني", "ETA document type", "enum", "receipt", "branch", { options: ["off", "receipt", "invoice", "both"] }),
  S("finance", "fin.consolidationCurrency", "عملة التجميع", "Consolidation currency", "enum", "EGP", "org", { options: ["EGP", "USD"] }),

  // ── cash ──
  S("cash", "cash.floatAmount", "عهدة الدرج الافتتاحية", "Opening float", "money", 100000, "device"),
  S("cash", "cash.blindCount", "جرد أعمى عند الإقفال", "Blind count at close", "boolean", true, "branch"),
  S("cash", "cash.tolerance", "سماحية الفرق", "Over/short tolerance", "money", 1000, "branch"),
  S("cash", "cash.recountAbove", "إعادة العد إذا تجاوز الفرق", "Recount when difference above", "money", 5000, "branch"),
  S("cash", "cash.dropAbove", "ترحيل للخزينة عند تجاوز", "Cash drop when drawer above", "money", 500000, "device"),
  S("cash", "cash.dropKeep", "المتبقي بعد الترحيل", "Keep in drawer after drop", "money", 100000, "device"),
  S("cash", "cash.payoutApprovalAbove", "موافقة على الصرف من الدرج فوق", "Pay-out approval above", "money", 20000, "role"),
  S("cash", "cash.payInApprovalAbove", "موافقة على الإيداع في الدرج فوق", "Pay-in approval above", "money", 100000, "role"),
  S("cash", "cash.payoutReasons", "أسباب الصرف", "Pay-out reason codes", "text", "supplier,petty,refund,tip,other", "org"),
  S("cash", "cash.safeLimit", "الحد الأقصى في الخزينة", "Safe limit", "money", 5000000, "branch"),
  S("cash", "cash.witnessAbove", "شاهد ثاني على حركة الخزينة فوق", "Second witness on safe moves above", "money", 1000000, "branch"),
  S("cash", "cash.depositTransitDays", "أيام الإيداع في الطريق قبل التنبيه", "Deposit in-transit alert after (days)", "days", 2, "org"),
  S("cash", "cash.pettyLimit", "سقف صندوق النثرية", "Petty-cash imprest limit", "money", 300000, "branch"),
  S("cash", "cash.shortageDeduct", "خصم العجز من الكاشير", "Deduct shortages from cashier", "enum", "above_tolerance", "org", { options: ["never", "above_tolerance", "always"] }),

  // ── custody ──
  S("custody", "cust.maxOpenPerEmployee", "أقصى عهدة نقدية مفتوحة للموظف", "Max open cash custody per employee", "money", 500000, "role"),
  S("custody", "cust.defaultDueDays", "مدة التسوية الافتراضية (أيام)", "Default settlement period (days)", "days", 7, "org"),
  S("custody", "cust.graceDays", "أيام السماح بعد الاستحقاق", "Grace days after due", "days", 2, "org"),
  S("custody", "cust.photoAbove", "صورة الفاتورة إلزامية فوق", "Receipt photo required above", "money", 20000, "org"),
  S("custody", "cust.signatureRequired", "توقيع المستلم إلزامي", "Holder signature required", "boolean", true, "org"),
  S("custody", "cust.witnessOnAssets", "شاهد على تسليم الأصول", "Witness on asset handover", "boolean", false, "org"),
  S("custody", "cust.deductFair", "خصم الأصل المرتجع بحالة مقبولة %", "Deduction for fair condition %", "percent", 10, "org"),
  S("custody", "cust.deductDamaged", "خصم الأصل التالف %", "Deduction for damaged %", "percent", 50, "org"),
  S("custody", "cust.deductLost", "خصم الأصل المفقود %", "Deduction for lost %", "percent", 100, "org"),
  S("custody", "cust.blockExit", "منع إخلاء الطرف بعهدة مفتوحة", "Block exit clearance with open custody", "boolean", true, "org"),
  S("custody", "cust.reminderChannel", "قناة تذكير المتأخر", "Overdue reminder channel", "enum", "whatsapp", "org", { options: ["in_app", "whatsapp", "sms", "email"] }),

  // ── stores ──
  S("stores", "stk.valuation", "طريقة تقييم المخزون", "Inventory valuation", "enum", "wac", "org", { options: ["fifo", "wac"] }),
  S("stores", "stk.nearExpiryDays", "قرب انتهاء الصلاحية (أيام)", "Near-expiry window (days)", "days", 3, "org"),
  S("stores", "stk.fefoEnforced", "إلزام السحب بالأقدم صلاحية", "Enforce FEFO picking", "boolean", true, "branch"),
  S("stores", "stk.blindCounts", "جرد أعمى", "Blind stock counts", "boolean", true, "branch"),
  S("stores", "stk.countVariancePct", "تنبيه فرق الجرد %", "Count variance flag %", "percent", 5, "org"),
  S("stores", "stk.countVarianceValue", "تنبيه فرق الجرد بقيمة", "Count variance flag value", "money", 50000, "org"),
  S("stores", "stk.adjustApprovalAbove", "موافقة على التسوية فوق", "Adjustment approval above", "money", 20000, "role"),
  S("stores", "stk.poQtyTolerancePct", "سماحية كمية الاستلام %", "Receiving quantity tolerance %", "percent", 5, "org"),
  S("stores", "stk.poPriceTolerancePct", "سماحية سعر الاستلام %", "Receiving price tolerance %", "percent", 3, "org"),
  S("stores", "stk.tempEveryHours", "قراءة الحرارة كل (ساعات)", "Temperature reading every (hours)", "number", 4, "branch"),
  S("stores", "stk.tempCriticalMinutes", "دقائق الخروج عن الحرارة الحرجة", "Critical excursion minutes", "number", 120, "org"),
  S("stores", "stk.cycleCountMax", "أصناف الجرد الدوري يومياً", "Cycle-count items per day", "number", 15, "branch"),
  S("stores", "stk.negativeStock", "السماح بالرصيد السالب", "Allow negative stock", "boolean", false, "branch"),
  S("stores", "stk.marketGrnHook", "ربط استلام سوق سُفرة بأوامر الشراء", "Link Sufra Market GRN to POs", "boolean", true, "org"),

  // ── recipes ──
  S("recipes", "rcp.targetFoodCostPct", "نسبة تكلفة الأكل المستهدفة", "Target food cost %", "percent", 30, "org", { min: 10, max: 60 }),
  S("recipes", "rcp.targetBeverageCostPct", "نسبة تكلفة المشروبات المستهدفة", "Target beverage cost %", "percent", 22, "org"),
  S("recipes", "rcp.priceStep", "تقريب السعر المقترح لأقرب", "Round suggested price to", "money", 500, "org"),
  S("recipes", "rcp.charmEnding", "نهاية السعر", "Charm price ending", "enum", "none", "org", { options: ["none", "9", "5"] }),
  S("recipes", "rcp.costBasis", "أساس تكلفة الخامة", "Ingredient cost basis", "enum", "last", "org", { options: ["last", "wac", "standard"] }),
  S("recipes", "rcp.driftAlertPct", "تنبيه زيادة تكلفة الطبق %", "Dish cost drift alert %", "percent", 5, "org"),
  S("recipes", "rcp.avtFlagPct", "تنبيه فرق الفعلي عن النظري %", "Actual-vs-theoretical flag %", "percent", 8, "org"),
  S("recipes", "rcp.includePackaging", "إضافة التغليف لتكلفة التيك أواي", "Include packaging in takeaway cost", "boolean", true, "org"),
  S("recipes", "rcp.defaultYield", "نسبة الصافي الافتراضية", "Default yield", "percent", 100, "org"),
  S("recipes", "rcp.maxDepth", "أقصى عمق للوصفات الفرعية", "Max sub-recipe depth", "number", 4, "platform"),
  S("recipes", "rcp.showCostTo", "من يرى التكلفة", "Who sees recipe costs", "enum", "manager", "org", { options: ["owner", "manager", "chef"] }),

  // ── printing ──
  S("printing", "prt.receiptCopies", "نسخ فاتورة الكاشير", "Receipt copies", "number", 1, "device", { min: 0, max: 3 }),
  S("printing", "prt.kitchenCopies", "نسخ طلبية المطبخ", "Kitchen ticket copies", "number", 1, "device", { min: 1, max: 3 }),
  S("printing", "prt.arabicMode", "طريقة طباعة العربي", "Arabic print mode", "enum", "raster", "device", { options: ["raster", "cp864", "cp1256"] }),
  S("printing", "prt.logo", "شعار على الفاتورة", "Logo on receipt", "boolean", true, "branch"),
  S("printing", "prt.qr", "QR على الفاتورة", "QR on receipt", "enum", "eta", "branch", { options: ["none", "eta", "feedback", "menu"] }),
  S("printing", "prt.failover", "تحويل تلقائي لطابعة بديلة", "Auto failover printer", "boolean", true, "branch"),
  S("printing", "prt.stuckSeconds", "اعتبار المهمة عالقة بعد (ثانية)", "Job stuck after (s)", "number", 30, "org"),
  S("printing", "prt.maxAttempts", "أقصى محاولات إعادة", "Max retry attempts", "number", 5, "org"),
  S("printing", "prt.reprintReason", "سبب إلزامي لإعادة الطباعة", "Reason required to reprint", "boolean", true, "org"),
  S("printing", "prt.maxReprints", "أقصى عدد إعادة طباعة", "Max reprints per document", "number", 2, "org"),
  S("printing", "prt.reprintWatermark", "علامة النسخة المكررة", "Reprint watermark", "text", "نسخة مكررة — COPY", "org"),
  S("printing", "prt.paperWidth", "عرض الورق", "Paper width (mm)", "enum", "80", "device", { options: ["58", "80"] }),
  S("printing", "prt.labelExpiry", "تاريخ الصلاحية على الملصق", "Expiry on stock labels", "boolean", true, "org"),

  // ── control panel ──
  S("control", "ctl.backupRpoHours", "أقصى عمر لآخر نسخة احتياطية (ساعات)", "Backup RPO (hours)", "number", 24, "platform"),
  S("control", "ctl.auditRetentionDays", "مدة حفظ سجل المراجعة (يوم)", "Audit retention (days)", "days", 730, "org"),
  S("control", "ctl.approvalExpiryMin", "انتهاء طلب الموافقة بعد (دقيقة)", "Approval request expires after (min)", "number", 15, "org"),
  S("control", "ctl.approvalEscalateMin", "تصعيد الطلب بعد (دقيقة)", "Escalate pending approval after (min)", "number", 5, "org"),
  S("control", "ctl.pinLength", "طول الرقم السري", "PIN length", "number", 4, "org", { min: 4, max: 8 }),
  S("control", "ctl.sessionIdleMin", "خروج تلقائي بعد خمول (دقيقة)", "Auto sign-out after idle (min)", "number", 30, "role"),
  S("control", "ctl.importDryRun", "تجربة الاستيراد قبل الحفظ", "Dry-run imports first", "boolean", true, "org"),
  S("control", "ctl.exportWatermark", "اسم المستخدم على ملفات التصدير", "Stamp exporter on exports", "boolean", true, "org"),
  S("control", "ctl.language", "اللغة الافتراضية", "Default language", "enum", "ar", "user", { options: ["ar", "en"] }),
  S("control", "ctl.timezone", "المنطقة الزمنية", "Time zone", "enum", "Africa/Cairo", "org", { options: ["Africa/Cairo"] }),
  S("control", "ctl.businessDayStart", "بداية يوم العمل", "Business day starts at", "time", "06:00", "branch"),
  S("control", "ctl.ownerApprovesPermChanges", "موافقة المالك على تغيير الصلاحيات", "Owner approves permission changes", "boolean", true, "org"),

  // ── smart layer ──
  S("smart", "ai.cashZ", "حساسية تنبيه فروق الكاشير (z)", "Cash variance anomaly z", "number", 2, "org"),
  S("smart", "ai.fraudVoids", "عدد الإلغاءات قبل الاشتباه", "Voids before a fraud flag", "number", 3, "org"),
  S("smart", "ai.fraudRepeats", "تكرار النمط قبل التنبيه", "Pattern repeats before alert", "number", 2, "org"),
  S("smart", "ai.parLeadDays", "مدة التوريد (أيام)", "Supplier lead time (days)", "days", 2, "branch"),
  S("smart", "ai.parCoverDays", "أيام التغطية", "Cover days", "days", 3, "branch"),
  S("smart", "ai.serviceLevel", "مستوى الخدمة للمخزون", "Stock service level", "enum", "95", "org", { options: ["90", "95", "98"] }),
  S("smart", "ai.expiryPushDays", "اقتراح طبق لخامة تنتهي خلال (أيام)", "Push dishes for items expiring in (days)", "days", 2, "branch"),
  S("smart", "ai.channel", "قناة التنبيهات الذكية", "Smart alert channel", "enum", "in_app", "user", { options: ["in_app", "whatsapp", "push"] }),
  S("smart", "ai.digestTime", "موعد ملخص التنبيهات", "Daily digest time", "time", "08:30", "user"),
  S("smart", "ai.enabled", "الطبقة الذكية مفعّلة", "Smart layer on", "boolean", true, "org"),
];

export const settingByKey = (key: string) => SETTINGS.find((s) => s.key === key) ?? null;
export const settingsOf = (h: Headline) => SETTINGS.filter((s) => s.headline === h);

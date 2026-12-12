/**
 * Reference data for applications & review: governorates, wizard steps per kind, supply categories, vehicles,
 * the driver quiz and the reviewer checklist per kind. Pure.
 */
import type { LatLng, Localized } from "@/data/types";
import type { CheckId, PartnerKind, VehicleType } from "@/data/partnerTypes";

export interface Governorate {
  id: string;
  /** the two digits in the national id */
  code: string;
  name: Localized;
  center: LatLng;
}

export const GOVERNORATES: Governorate[] = [
  { id: "cairo", code: "01", name: { ar: "القاهرة", en: "Cairo" }, center: { lat: 30.0444, lng: 31.2357 } },
  { id: "alexandria", code: "02", name: { ar: "الإسكندرية", en: "Alexandria" }, center: { lat: 31.2001, lng: 29.9187 } },
  { id: "port_said", code: "03", name: { ar: "بورسعيد", en: "Port Said" }, center: { lat: 31.2653, lng: 32.3019 } },
  { id: "suez", code: "04", name: { ar: "السويس", en: "Suez" }, center: { lat: 29.9668, lng: 32.5498 } },
  { id: "damietta", code: "11", name: { ar: "دمياط", en: "Damietta" }, center: { lat: 31.4165, lng: 31.8133 } },
  { id: "dakahlia", code: "12", name: { ar: "الدقهلية", en: "Dakahlia" }, center: { lat: 31.0409, lng: 31.3785 } },
  { id: "sharqia", code: "13", name: { ar: "الشرقية", en: "Sharqia" }, center: { lat: 30.5877, lng: 31.502 } },
  { id: "qalyubia", code: "14", name: { ar: "القليوبية", en: "Qalyubia" }, center: { lat: 30.4101, lng: 31.2045 } },
  { id: "kafr_el_sheikh", code: "15", name: { ar: "كفر الشيخ", en: "Kafr El Sheikh" }, center: { lat: 31.1107, lng: 30.9388 } },
  { id: "gharbia", code: "16", name: { ar: "الغربية", en: "Gharbia" }, center: { lat: 30.7865, lng: 31.0004 } },
  { id: "monufia", code: "17", name: { ar: "المنوفية", en: "Monufia" }, center: { lat: 30.5972, lng: 30.9876 } },
  { id: "beheira", code: "18", name: { ar: "البحيرة", en: "Beheira" }, center: { lat: 31.0341, lng: 30.4682 } },
  { id: "ismailia", code: "19", name: { ar: "الإسماعيلية", en: "Ismailia" }, center: { lat: 30.5965, lng: 32.2715 } },
  { id: "giza", code: "21", name: { ar: "الجيزة", en: "Giza" }, center: { lat: 30.0131, lng: 31.2089 } },
  { id: "beni_suef", code: "22", name: { ar: "بني سويف", en: "Beni Suef" }, center: { lat: 29.0661, lng: 31.0994 } },
  { id: "fayoum", code: "23", name: { ar: "الفيوم", en: "Fayoum" }, center: { lat: 29.3084, lng: 30.8428 } },
  { id: "minya", code: "24", name: { ar: "المنيا", en: "Minya" }, center: { lat: 28.0871, lng: 30.7618 } },
  { id: "asyut", code: "25", name: { ar: "أسيوط", en: "Asyut" }, center: { lat: 27.1809, lng: 31.1837 } },
  { id: "sohag", code: "26", name: { ar: "سوهاج", en: "Sohag" }, center: { lat: 26.5591, lng: 31.6957 } },
  { id: "qena", code: "27", name: { ar: "قنا", en: "Qena" }, center: { lat: 26.1551, lng: 32.716 } },
  { id: "aswan", code: "28", name: { ar: "أسوان", en: "Aswan" }, center: { lat: 24.0889, lng: 32.8998 } },
  { id: "luxor", code: "29", name: { ar: "الأقصر", en: "Luxor" }, center: { lat: 25.6872, lng: 32.6396 } },
  { id: "red_sea", code: "31", name: { ar: "البحر الأحمر", en: "Red Sea" }, center: { lat: 27.2579, lng: 33.8116 } },
  { id: "new_valley", code: "32", name: { ar: "الوادي الجديد", en: "New Valley" }, center: { lat: 25.4515, lng: 30.5464 } },
  { id: "matrouh", code: "33", name: { ar: "مطروح", en: "Matrouh" }, center: { lat: 31.3543, lng: 27.2373 } },
  { id: "north_sinai", code: "34", name: { ar: "شمال سيناء", en: "North Sinai" }, center: { lat: 31.1316, lng: 33.7984 } },
  { id: "south_sinai", code: "35", name: { ar: "جنوب سيناء", en: "South Sinai" }, center: { lat: 28.2366, lng: 33.6254 } },
];
export const governorate = (id: string) => GOVERNORATES.find((g) => g.id === id) ?? null;
export const GOVERNORATE_CODES = new Set([...GOVERNORATES.map((g) => g.code), "88"]);

/** Egypt's bounding box (generous) */
export const EGYPT_BBOX = { minLat: 21.9, maxLat: 31.8, minLng: 24.6, maxLng: 37.0 };
export const inEgypt = (p: LatLng) => p.lat >= EGYPT_BBOX.minLat && p.lat <= EGYPT_BBOX.maxLat && p.lng >= EGYPT_BBOX.minLng && p.lng <= EGYPT_BBOX.maxLng;

export function km(a: LatLng, b: LatLng): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* ───────── wizard steps ───────── */

export type StepId = "profile" | "documents" | "areas" | "catalog" | "fleet" | "bank" | "quiz" | "terms" | "review";
export const STEP_LABEL: Record<StepId, Localized> = {
  profile: { ar: "البيانات", en: "Details" },
  documents: { ar: "المستندات", en: "Documents" },
  areas: { ar: "مناطق الخدمة", en: "Service areas" },
  catalog: { ar: "الأصناف", en: "Categories" },
  fleet: { ar: "المركبات", en: "Vehicles" },
  bank: { ar: "البنك", en: "Payout" },
  quiz: { ar: "اختبار قصير", en: "Short quiz" },
  terms: { ar: "الشروط", en: "Terms" },
  review: { ar: "مراجعة وإرسال", en: "Review & send" },
};

export function stepsFor(kind: PartnerKind): StepId[] {
  switch (kind) {
    case "supplier":
      return ["profile", "catalog", "areas", "documents", "bank", "terms", "review"];
    case "shipping_company":
    case "delivery_company":
      return ["profile", "fleet", "areas", "documents", "bank", "terms", "review"];
    case "driver":
      return ["profile", "fleet", "areas", "documents", "quiz", "bank", "terms", "review"];
    case "restaurant":
      return ["profile", "areas", "documents", "bank", "terms", "review"];
  }
}

/* ───────── categories & vehicles ───────── */

export const SUPPLY_CATEGORIES: { id: string; name: Localized; chilled?: boolean }[] = [
  { id: "vegetables", name: { ar: "خضار وفاكهة", en: "Fruit & vegetables" } },
  { id: "meat", name: { ar: "لحوم", en: "Meat" }, chilled: true },
  { id: "poultry", name: { ar: "دواجن", en: "Poultry" }, chilled: true },
  { id: "seafood", name: { ar: "أسماك", en: "Seafood" }, chilled: true },
  { id: "dairy", name: { ar: "ألبان وجبن", en: "Dairy & cheese" }, chilled: true },
  { id: "frozen", name: { ar: "مجمدات", en: "Frozen" }, chilled: true },
  { id: "dry", name: { ar: "بقالة وتموين", en: "Dry goods" } },
  { id: "bakery", name: { ar: "مخبوزات", en: "Bakery" } },
  { id: "beverages", name: { ar: "مشروبات", en: "Beverages" } },
  { id: "packaging", name: { ar: "تغليف وأكياس", en: "Packaging" } },
  { id: "cleaning", name: { ar: "منظفات", en: "Cleaning" } },
  { id: "equipment", name: { ar: "معدات مطابخ", en: "Kitchen equipment" } },
];
export const needsChilled = (cats: string[]) => cats.some((c) => SUPPLY_CATEGORIES.find((x) => x.id === c)?.chilled);

export const VEHICLE_LABEL: Record<VehicleType, Localized> = {
  bicycle: { ar: "عجلة", en: "Bicycle" },
  motorbike: { ar: "موتوسيكل", en: "Motorbike" },
  car: { ar: "عربية ملاكي", en: "Car" },
  van: { ar: "فان", en: "Van" },
  pickup: { ar: "نص نقل", en: "Pickup" },
  truck: { ar: "نقل", en: "Truck" },
  chilled_van: { ar: "فان مبرّد", en: "Chilled van" },
};
export function vehicleTypesFor(kind: PartnerKind): VehicleType[] {
  if (kind === "driver" || kind === "delivery_company") return ["bicycle", "motorbike", "car"];
  if (kind === "shipping_company") return ["van", "pickup", "truck", "chilled_van"];
  if (kind === "supplier") return ["van", "pickup", "truck", "chilled_van"];
  return [];
}

/** loose Egyptian plate: Arabic letters + up to 4 digits (e.g. «ن ب ص 1234») or the Latin transliteration */
export function plateOk(plate: string): boolean {
  const s = plate.replace(/\s+/g, "");
  return /^[ء-ي]{1,3}\d{1,4}$/.test(s) || /^\d{1,4}[ء-ي]{1,3}$/.test(s) || /^[A-Za-z]{1,3}\d{1,4}$/.test(s);
}
export const normPlate = (plate: string) => plate.replace(/\s+/g, "").toUpperCase();

/* ───────── driver quiz ───────── */

export interface QuizQuestion {
  q: Localized;
  options: Localized[];
  answer: number;
  topic: "safety" | "food" | "customer" | "cash";
}
export const DRIVER_QUIZ: QuizQuestion[] = [
  { topic: "food", q: { ar: "الأكل السخن والبارد في نفس الشنطة؟", en: "Hot and cold food in the same bag?" }, options: [{ ar: "عادي", en: "Fine" }, { ar: "كل واحد في جزء معزول", en: "Each in its own insulated section" }, { ar: "البارد فوق السخن", en: "Cold on top of hot" }], answer: 1 },
  { topic: "safety", q: { ar: "الخوذة وانت سايق الموتوسيكل؟", en: "Helmet while riding?" }, options: [{ ar: "دايماً", en: "Always" }, { ar: "في الطرق السريعة بس", en: "Highways only" }, { ar: "مش لازم", en: "Not needed" }], answer: 0 },
  { topic: "customer", q: { ar: "العميل مش بيرد والطلب وصل؟", en: "Customer not answering on arrival?" }, options: [{ ar: "أمشي بالطلب", en: "Leave with the order" }, { ar: "أكلّمه مرتين وأبلّغ الدعم من التطبيق", en: "Call twice, then report in the app" }, { ar: "أسيب الطلب على الباب", en: "Leave it at the door" }], answer: 1 },
  { topic: "food", q: { ar: "الشنطة الحرارية بتتنضف إمتى؟", en: "When is the thermal bag cleaned?" }, options: [{ ar: "كل يوم", en: "Every day" }, { ar: "كل أسبوع", en: "Weekly" }, { ar: "لما تتوسخ", en: "When dirty" }], answer: 0 },
  { topic: "cash", q: { ar: "العميل دفع زيادة؟", en: "The customer overpaid?" }, options: [{ ar: "أرجّع الباقي وأسجّل في التطبيق", en: "Give change and record it" }, { ar: "بقشيش", en: "It's a tip" }, { ar: "أسلّمه للمطعم", en: "Hand it to the restaurant" }], answer: 0 },
  { topic: "safety", q: { ar: "التليفون وانت سايق؟", en: "Phone while driving?" }, options: [{ ar: "ماسك في إيدي", en: "In my hand" }, { ar: "على حامل وبالصوت بس", en: "On a mount, voice only" }, { ar: "في الجيب وأبص عليه", en: "In the pocket, glance at it" }], answer: 1 },
  { topic: "food", q: { ar: "الختم على الشنطة مفتوح؟", en: "The order seal is broken?" }, options: [{ ar: "أكمّل عادي", en: "Carry on" }, { ar: "أرجع للمطعم وأبلّغ", en: "Go back to the restaurant and report" }, { ar: "أقفله تاني", en: "Reseal it" }], answer: 1 },
  { topic: "customer", q: { ar: "العميل اشتكى من التأخير؟", en: "The customer complains about delay?" }, options: [{ ar: "أعتذر بهدوء وأسجّل السبب", en: "Apologise calmly and log the reason" }, { ar: "أتخانق", en: "Argue" }, { ar: "أتجاهل", en: "Ignore" }], answer: 0 },
];

export function gradeQuiz(answers: number[], passPct: number): { score: number; passed: boolean; weak: QuizQuestion["topic"][] } {
  let right = 0;
  const weak = new Set<QuizQuestion["topic"]>();
  DRIVER_QUIZ.forEach((q, i) => (answers[i] === q.answer ? right++ : weak.add(q.topic)));
  const score = Math.round((right / DRIVER_QUIZ.length) * 100);
  return { score, passed: score >= passPct, weak: [...weak] };
}

/* ───────── reviewer checklist ───────── */

export interface ChecklistItem {
  id: string;
  label: Localized;
  required: boolean;
  /** pre-ticked when this automatic check passed */
  auto?: CheckId;
}

const COMMON: ChecklistItem[] = [
  { id: "phone", label: { ar: "الموبايل متأكد بكود", en: "Phone verified by code" }, required: true, auto: "otp" },
  { id: "docs", label: { ar: "كل المستندات مرفوعة وسارية", en: "All documents uploaded and valid" }, required: true, auto: "docs_complete" },
  { id: "dups", label: { ar: "مفيش تكرار مع شريك تاني", en: "No duplicate with another partner" }, required: true, auto: "duplicate_phone" },
];

export function checklistFor(kind: PartnerKind): ChecklistItem[] {
  switch (kind) {
    case "supplier":
      return [...COMMON,
        { id: "tax", label: { ar: "الرقم الضريبي مطابق للبطاقة الضريبية", en: "Tax id matches the tax card" }, required: true, auto: "tax_format" },
        { id: "health", label: { ar: "الشهادة الصحية سارية", en: "Health certificate valid" }, required: true },
        { id: "visit", label: { ar: "زيارة أو فيديو للمخزن", en: "Warehouse visit or video" }, required: false },
        { id: "chilled", label: { ar: "تبريد مناسب للأصناف المبرّدة", en: "Cold chain fits chilled categories" }, required: false },
        { id: "bank", label: { ar: "الحساب البنكي باسم الشركة", en: "Bank account in the company's name" }, required: true, auto: "bank_format" },
      ];
    case "shipping_company":
    case "delivery_company":
      return [...COMMON,
        { id: "tax", label: { ar: "الرقم الضريبي مطابق", en: "Tax id matches" }, required: true, auto: "tax_format" },
        { id: "fleet", label: { ar: "عدد المركبات يطابق الكشف", en: "Fleet size matches the list" }, required: true, auto: "fleet_size" },
        { id: "insurance", label: { ar: "التأمين يغطي البضاعة", en: "Insurance covers goods" }, required: kind === "shipping_company" },
        { id: "call", label: { ar: "مكالمة مع مسؤول التشغيل", en: "Call with the operations lead" }, required: false },
        { id: "bank", label: { ar: "الحساب البنكي باسم الشركة", en: "Bank account in the company's name" }, required: true, auto: "bank_format" },
      ];
    case "driver":
      return [...COMMON,
        { id: "nid", label: { ar: "الرقم القومي سليم ومطابق للبطاقة", en: "National id valid and matches the card" }, required: true, auto: "national_id" },
        { id: "photo", label: { ar: "الصورة الشخصية مطابقة للبطاقة", en: "Photo matches the id" }, required: true },
        { id: "record", label: { ar: "الفيش والتشبيه حديث ونظيف", en: "Recent, clean criminal record" }, required: true },
        { id: "licence", label: { ar: "رخصة القيادة والمركبة ساريين", en: "Driving & vehicle licences valid" }, required: true, auto: "doc_validity" },
        { id: "quiz", label: { ar: "نجح في الاختبار", en: "Passed the quiz" }, required: true, auto: "quiz" },
      ];
    case "restaurant":
      return [...COMMON,
        { id: "tax", label: { ar: "الرقم الضريبي مطابق", en: "Tax id matches" }, required: true, auto: "tax_format" },
        { id: "licence", label: { ar: "رخصة المحل سارية", en: "Operating licence valid" }, required: true, auto: "doc_validity" },
        { id: "geo", label: { ar: "العنوان على الخريطة منطقي", en: "Map location makes sense" }, required: false, auto: "geo_sanity" },
      ];
  }
}

/** suggest the partner kind from free text («عندي عربية نص نقل» → driver/shipping) */
export function suggestKind(text: string): PartnerKind | null {
  const t = text.toLowerCase();
  if (/مطعم|كافيه|كافية|restaurant|cafe/.test(t)) return "restaurant";
  if (/طيارين|طيار|دليفري|riders?|delivery/.test(t)) return /شركة|company|طيارين/.test(t) ? "delivery_company" : "driver";
  if (/أسطول|اسطول|شحن|نقل|عربيات|fleet|shipping|trucks?/.test(t)) return /شركة|company|أسطول|اسطول|عربيات/.test(t) ? "shipping_company" : "driver";
  if (/موتوسيكل|موتسيكل|عجلة|سواق|سوّاق|motorbike|driver/.test(t)) return "driver";
  if (/خضار|لحوم|مورد|مورّد|توريد|جملة|supplier|wholesale/.test(t)) return "supplier";
  return null;
}

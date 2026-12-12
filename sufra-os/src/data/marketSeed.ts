/**
 * Demo rows for السوق (the B2B supplier marketplace, 0111_market.sql) — local demo only (not in supabase/seed.sql):
 *
 *  - 12 verified Egyptian suppliers around Cairo & Giza (poultry, meat, vegetables & fruit, dairy, spices, bakery,
 *    packaging, cleaning, beverages, oils & grocery) + one applicant waiting for verification;
 *  - ~200 offers with 2026 EGP prices, packs, quantity tiers, grades and origins, keyed like the restaurant's stock items
 *    (StockItem.marketKey) so receiving maps lines to stock;
 *  - supplier users (owner / sales / warehouse / driver) that sign in at /supplier/login with email + PIN;
 *  - two more branches for the demo restaurant (المعادي, المطبخ المركزي – العبور) with their stores, a little stock and
 *    per-branch purchasing rules (the owner's multi-branch sourcing);
 *  - open RFQs (sealed, open auction, consolidated) with bids, an awarded RFQ, orders in every state, a dispute.
 * Everything is fictional and deterministic (seedId).
 */
import { seedId } from "@/lib/id";
import type { Branch, Localized } from "./types";
import type {
  BranchPurchaseRule, MarketBid, MarketCategory, MarketDispute, MarketEvent, MarketOrder, MarketOrderLine, MarketOrderStatus, MarketPack, MarketPrefs,
  MarketPriceList, MarketProduct, MarketRfq, MarketSettings, MarketSupplier, MarketSupplierUser, RfqLine, ServiceZone, SupplierRole,
} from "./marketTypes";
import type { StockLevel, StockMove, StorageLocation } from "./inventoryTypes";
import type { SeedData } from "./seed";
import { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID, staffId } from "./seedIds";
import { AREAS, areaById } from "@/modules/market/lib/geo";
import { commission, egp, orderTotals, packPrice } from "@/modules/market/lib/pricing";
import { supplierPinHash } from "@/modules/supplier/pin";

const id = (k: string) => seedId(`market:${k}`);
const R = DEMO_RESTAURANT_ID;
const B = DEMO_BRANCH_ID;
export const MARKET_BRANCH = { maadi: seedId("sufra-zamalek:branch:maadi"), central: seedId("sufra-zamalek:branch:central-obour") };
export const supplierSeedId = (n: number) => id(`sup:${n}`);
const L = (ar: string, en: string): Localized => ({ ar, en });
const pt = (area: string) => areaById(area)!.point;

/* ───────────── suppliers ───────────── */

interface SupSpec {
  n: number; slug: string; ar: string; en: string; cats: MarketCategory[]; area: string; addr: [string, string];
  zone: ServiceZone; days: number[]; cutoff: string; lead: number; slots: [string, string][]; minOrder: number; minLines: number;
  credit: [boolean, number, number]; fleet: boolean; plan: MarketSupplier["plan"]; rating: number; count: number; onTime: number; fill: number;
  certified: string[]; featured?: boolean; color: string; bio: [string, string]; status?: MarketSupplier["status"];
}
const ALL_WEEK = [0, 1, 2, 3, 4, 6];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const CG: ServiceZone = { areas: [], radiusKm: 0, governorates: ["cairo", "giza"] };
const SUPS: SupSpec[] = [
  { n: 1, slug: "elwadi-poultry", ar: "دواجن الوادي", en: "El-Wadi Poultry", cats: ["poultry"], area: "obour", addr: ["المنطقة الصناعية الأولى، العبور", "Industrial Zone 1, Obour"], zone: CG, days: EVERY_DAY, cutoff: "15:00", lead: 0, slots: [["07:00", "11:00"], ["16:00", "18:00"]], minOrder: 1500, minLines: 1, credit: [true, 7, 30000], fleet: true, plan: "growth", rating: 4.6, count: 128, onTime: 94, fill: 97, certified: ["هيئة سلامة الغذاء", "مجزر آلي"], color: "#c2410c", bio: ["فراخ بيضاء وبلدي مذبوحة في مجزر آلي معتمد، مبردة وليست مجمدة. توصيل بعربيات مبردة.", "Machine-slaughtered white & baladi chicken, chilled not frozen, delivered in refrigerated trucks."] },
  { n: 2, slug: "elnokhba", ar: "لحوم ودواجن النخبة", en: "El-Nokhba Meat & Poultry", cats: ["meat", "poultry"], area: "nasr-city", addr: ["شارع مكرم عبيد، مدينة نصر", "Makram Ebeid St, Nasr City"], zone: { areas: ["zamalek", "downtown", "garden-city", "heliopolis", "new-cairo", "katameya", "maadi"], radiusKm: 18, governorates: [] }, days: ALL_WEEK, cutoff: "13:00", lead: 0, slots: [["08:00", "12:00"], ["16:00", "18:00"]], minOrder: 3000, minLines: 2, credit: [true, 14, 60000], fleet: true, plan: "distributor", rating: 4.4, count: 86, onTime: 89, fill: 95, certified: ["ISO 22000", "هيئة سلامة الغذاء"], featured: true, color: "#9f1239", bio: ["لحوم بلدي ومستوردة ودواجن، تقطيع حسب طلب المطبخ.", "Local & imported meat and poultry, cut to the kitchen's spec."] },
  { n: 3, slug: "elamana-butchery", ar: "جزارة الأمانة بالجملة", en: "Al-Amana Wholesale Butchery", cats: ["meat"], area: "shubra", addr: ["شارع شبرا الرئيسي", "Shubra Main St"], zone: { areas: ["zamalek", "downtown", "garden-city", "shubra", "heliopolis", "mohandessin", "dokki"], radiusKm: 12, governorates: [] }, days: ALL_WEEK, cutoff: "12:00", lead: 0, slots: [["07:00", "10:00"], ["14:00", "17:00"]], minOrder: 2000, minLines: 1, credit: [true, 14, 40000], fleet: true, plan: "growth", rating: 4.7, count: 212, onTime: 92, fill: 98, certified: ["هيئة سلامة الغذاء"], color: "#7f1d1d", bio: ["ذبح يومي، بتلو وضاني وكندوز. فرم وتتبيل حسب الطلب.", "Daily slaughter: veal, lamb, beef. Mincing & marinating on request."] },
  { n: 4, slug: "wadi-elnil", ar: "خضار وفاكهة وادي النيل", en: "Wadi El-Nil Produce", cats: ["produce"], area: "obour", addr: ["سوق العبور للجملة، عنبر 12", "Obour Wholesale Market, Hall 12"], zone: { areas: [], radiusKm: 0, governorates: ["cairo", "giza", "qalyubia"] }, days: EVERY_DAY, cutoff: "14:00", lead: 0, slots: [["06:00", "10:00"], ["16:00", "18:00"]], minOrder: 1000, minLines: 3, credit: [true, 7, 25000], fleet: true, plan: "growth", rating: 4.5, count: 304, onTime: 91, fill: 93, certified: ["GlobalG.A.P"], featured: true, color: "#15803d", bio: ["من سوق العبور لمطبخك قبل الضهر. فرز درجة أولى وتانية.", "From Obour market to your kitchen by noon. First & second grade sorting."] },
  { n: 5, slug: "fresh-obour", ar: "فرش العبور", en: "Fresh Obour", cats: ["produce"], area: "obour", addr: ["سوق العبور، بوابة 3", "Obour Market, Gate 3"], zone: { areas: ["nasr-city", "heliopolis", "new-cairo", "katameya", "shorouk", "obour", "maadi"], radiusKm: 0, governorates: [] }, days: EVERY_DAY, cutoff: "16:00", lead: 0, slots: [["07:00", "11:00"], ["15:00", "19:00"]], minOrder: 800, minLines: 2, credit: [false, 0, 0], fleet: true, plan: "starter", rating: 4.2, count: 57, onTime: 87, fill: 90, certified: [], color: "#65a30d", bio: ["خضار وفاكهة شرق القاهرة، أسعار السوق يوم بيوم.", "East-Cairo vegetables & fruit at the day's market price."] },
  { n: 6, slug: "elwaha-dairy", ar: "ألبان الواحة", en: "El-Waha Dairy", cats: ["dairy"], area: "october", addr: ["المنطقة الصناعية الثالثة، 6 أكتوبر", "3rd Industrial Zone, 6th of October"], zone: { areas: ["zamalek", "downtown", "garden-city", "maadi", "heliopolis", "nasr-city"], radiusKm: 0, governorates: ["giza"] }, days: [0, 1, 2, 3, 4], cutoff: "18:00", lead: 1, slots: [["07:00", "11:00"]], minOrder: 1500, minLines: 2, credit: [true, 30, 50000], fleet: true, plan: "growth", rating: 4.8, count: 141, onTime: 97, fill: 99, certified: ["ISO 22000", "حلال"], color: "#0369a1", bio: ["لبن وزبادي وجبن من مزارعنا، سلسلة تبريد كاملة.", "Milk, yogurt & cheese from our farms with a full cold chain."] },
  { n: 7, slug: "beit-elbaharat", ar: "بيت البهارات", en: "Beit El-Baharat Spices", cats: ["spices", "dry"], area: "downtown", addr: ["حارة العطارين، الأزهر", "Attarin Lane, Al-Azhar"], zone: CG, days: [0, 1, 2, 3, 4], cutoff: "15:00", lead: 1, slots: [["10:00", "14:00"]], minOrder: 700, minLines: 3, credit: [true, 30, 15000], fleet: false, plan: "starter", rating: 4.6, count: 73, onTime: 90, fill: 96, certified: [], color: "#b45309", bio: ["عطارة من 1962: بهارات مطحونة طازة وبقوليات.", "Spice merchants since 1962: fresh-ground spices and pulses."] },
  { n: 8, slug: "shorouk-bakery", ar: "مخبز الشروق الآلي", en: "El-Shorouk Automatic Bakery", cats: ["bakery"], area: "shorouk", addr: ["الحي الثالث، الشروق", "District 3, Shorouk"], zone: { areas: ["new-cairo", "katameya", "nasr-city", "heliopolis", "shorouk", "obour", "maadi", "zamalek", "downtown"], radiusKm: 25, governorates: [] }, days: EVERY_DAY, cutoff: "20:00", lead: 1, slots: [["05:30", "08:00"]], minOrder: 500, minLines: 1, credit: [true, 7, 10000], fleet: true, plan: "starter", rating: 4.3, count: 66, onTime: 95, fill: 94, certified: [], color: "#a16207", bio: ["عيش وبرجر وتوست طازة كل يوم الفجر.", "Bread, buns & toast fresh every dawn."] },
  { n: 9, slug: "pack-plus", ar: "تغليف بلس", en: "Pack Plus", cats: ["packaging", "cleaning"], area: "nasr-city", addr: ["المنطقة الحرة، مدينة نصر", "Free Zone, Nasr City"], zone: CG, days: [0, 1, 2, 3, 4], cutoff: "16:00", lead: 1, slots: [["10:00", "16:00"]], minOrder: 2000, minLines: 2, credit: [true, 30, 40000], fleet: false, plan: "growth", rating: 4.4, count: 92, onTime: 88, fill: 97, certified: ["ملامسة الغذاء FDA"], color: "#475569", bio: ["علب ألومنيوم وبلاستيك وورق وأكياس كرافت بلوجو المطعم.", "Aluminium, plastic & paper packaging, kraft bags with your logo."] },
  { n: 10, slug: "clean-max", ar: "كلين ماكس", en: "Clean Max", cats: ["cleaning"], area: "haram", addr: ["شارع الهرم، الطالبية", "Al-Haram St, Talbeya"], zone: CG, days: [0, 1, 2, 3, 4, 6], cutoff: "14:00", lead: 1, slots: [["11:00", "17:00"]], minOrder: 1000, minLines: 2, credit: [true, 30, 20000], fleet: true, plan: "starter", rating: 4.1, count: 38, onTime: 85, fill: 92, certified: [], color: "#0e7490", bio: ["منظفات ومطهرات للمطابخ التجارية، تركيزات اقتصادية.", "Commercial-kitchen detergents & sanitisers, economical concentrates."] },
  { n: 11, slug: "cairo-beverages", ar: "مشروبات القاهرة للتوزيع", en: "Cairo Beverages Distribution", cats: ["beverages"], area: "heliopolis", addr: ["شارع الحجاز، مصر الجديدة", "Hegaz St, Heliopolis"], zone: CG, days: [0, 1, 2, 3, 4, 6], cutoff: "13:00", lead: 1, slots: [["09:00", "15:00"]], minOrder: 2500, minLines: 2, credit: [true, 21, 50000], fleet: true, plan: "distributor", rating: 4.5, count: 119, onTime: 93, fill: 96, certified: [], color: "#be123c", bio: ["موزع معتمد للمياه الغازية والمياه والعصائر والبن والشاي.", "Authorised distributor of soft drinks, water, juice, coffee & tea."] },
  { n: 12, slug: "elsafwa-oils", ar: "زيوت الصفوة وبقالة الجملة", en: "El-Safwa Oils & Wholesale Grocery", cats: ["oils", "dry"], area: "shubra", addr: ["روض الفرج، شبرا", "Rod El-Farag, Shubra"], zone: CG, days: [0, 1, 2, 3, 4, 6], cutoff: "15:00", lead: 0, slots: [["10:00", "14:00"], ["16:00", "19:00"]], minOrder: 1500, minLines: 2, credit: [true, 14, 30000], fleet: true, plan: "growth", rating: 4.3, count: 97, onTime: 90, fill: 95, certified: [], color: "#ca8a04", bio: ["زيوت وسمن وأرز ومكرونة وسكر بأسعار الجملة.", "Oils, ghee, rice, pasta & sugar at wholesale prices."] },
  { n: 13, slug: "elreef-farms", ar: "مزارع الريف للخضار", en: "El-Reef Farms", cats: ["produce"], area: "october", addr: ["طريق الواحات، 6 أكتوبر", "Wahat Rd, 6th of October"], zone: { areas: [], radiusKm: 0, governorates: ["giza"] }, days: [0, 2, 4], cutoff: "12:00", lead: 1, slots: [["08:00", "12:00"]], minOrder: 1500, minLines: 3, credit: [false, 0, 0], fleet: false, plan: "starter", rating: 0, count: 0, onTime: 0, fill: 0, certified: [], color: "#4d7c0f", bio: ["خضار عضوي من مزارعنا على طريق الواحات.", "Organic vegetables from our farms on the Wahat road."], status: "pending" },
];

/* ───────────── product templates (EGP per pack, before VAT) ───────────── */

type PackSpec = [id: string, ar: string, en: string, base: number, price: number];
interface Tpl { k: string; ar: string; en: string; cat: MarketCategory; unit: "g" | "ml" | "pc"; packs: PackSpec[]; vat: number; syn?: string[]; tier?: [number, number] }
const KG = (price: number, big?: [string, string, string, number, number]): PackSpec[] => [["kg", "كيلو", "1 kg", 1000, price], ...(big ? [big as PackSpec] : [])];
const T: Tpl[] = [
  // poultry
  { k: "chicken-whole", ar: "فراخ بيضاء كاملة", en: "Whole white chicken", cat: "poultry", unit: "g", packs: KG(105, ["box10", "كرتونة 10 كجم", "10 kg box", 10000, 1020]), vat: 0, syn: ["فرخة", "دجاج"], tier: [10, 3] },
  { k: "chicken-baladi", ar: "فراخ بلدي", en: "Baladi chicken", cat: "poultry", unit: "g", packs: KG(150), vat: 0 },
  { k: "chicken-breast", ar: "صدور فراخ فيليه", en: "Chicken breast fillet", cat: "poultry", unit: "g", packs: KG(210, ["box5", "كرتونة 5 كجم", "5 kg box", 5000, 1020]), vat: 0, syn: ["بانيه", "فيليه"], tier: [10, 4] },
  { k: "chicken-thigh", ar: "أوراك فراخ", en: "Chicken thighs", cat: "poultry", unit: "g", packs: KG(95), vat: 0, syn: ["وراك"] },
  { k: "chicken-wings", ar: "أجنحة فراخ", en: "Chicken wings", cat: "poultry", unit: "g", packs: KG(75), vat: 0, syn: ["جوانح"] },
  { k: "chicken-liver", ar: "كبدة فراخ", en: "Chicken livers", cat: "poultry", unit: "g", packs: KG(90), vat: 0 },
  { k: "duck", ar: "بط مسكوفي", en: "Muscovy duck", cat: "poultry", unit: "g", packs: KG(180), vat: 0 },
  // meat
  { k: "beef-mince", ar: "لحم بقري مفروم", en: "Minced beef", cat: "meat", unit: "g", packs: KG(390), vat: 0, syn: ["مفروم", "كفتة"], tier: [10, 3] },
  { k: "beef-topside", ar: "لحم بتلو (وش فخدة)", en: "Veal topside", cat: "meat", unit: "g", packs: KG(450), vat: 0, syn: ["بتلو", "لحمة"] },
  { k: "lamb", ar: "لحم ضاني", en: "Lamb", cat: "meat", unit: "g", packs: KG(480), vat: 0, syn: ["ضاني", "خروف"] },
  { k: "beef-steak", ar: "ستيك فيليه بقري", en: "Beef tenderloin", cat: "meat", unit: "g", packs: KG(620), vat: 0, syn: ["فيليه", "ستيك"] },
  { k: "beef-liver", ar: "كبدة بقري", en: "Beef liver", cat: "meat", unit: "g", packs: KG(420), vat: 0, syn: ["كبدة"] },
  { k: "ossobuco", ar: "موزة بتلو", en: "Veal shank", cat: "meat", unit: "g", packs: KG(430), vat: 0, syn: ["موزة"] },
  { k: "sausage", ar: "سجق بلدي", en: "Baladi sausage", cat: "meat", unit: "g", packs: KG(360), vat: 1400, syn: ["سجق"] },
  { k: "lamb-chops", ar: "ريش ضاني", en: "Lamb chops", cat: "meat", unit: "g", packs: KG(650), vat: 0, syn: ["ريش"] },
  // produce
  { k: "tomato", ar: "طماطم", en: "Tomatoes", cat: "produce", unit: "g", packs: [["crate", "قفص 20 كجم", "20 kg crate", 20000, 340], ["kg", "كيلو", "1 kg", 1000, 19]], vat: 0, syn: ["بندورة", "قوطة"], tier: [10, 5] },
  { k: "onion", ar: "بصل أحمر", en: "Red onions", cat: "produce", unit: "g", packs: [["sack25", "شيكارة 25 كجم", "25 kg sack", 25000, 450]], vat: 0, syn: ["بصل"] },
  { k: "potato", ar: "بطاطس", en: "Potatoes", cat: "produce", unit: "g", packs: [["sack25", "شيكارة 25 كجم", "25 kg sack", 25000, 425]], vat: 0, syn: ["بطاطا"], tier: [10, 4] },
  { k: "cucumber", ar: "خيار", en: "Cucumbers", cat: "produce", unit: "g", packs: KG(22, ["crate10", "قفص 10 كجم", "10 kg crate", 10000, 205]), vat: 0 },
  { k: "pepper", ar: "فلفل رومي ألوان", en: "Bell peppers", cat: "produce", unit: "g", packs: KG(60), vat: 0, syn: ["فلفل الوان"] },
  { k: "green-pepper", ar: "فلفل أخضر رومي", en: "Green peppers", cat: "produce", unit: "g", packs: KG(28), vat: 0 },
  { k: "chili", ar: "فلفل حامي", en: "Hot chillies", cat: "produce", unit: "g", packs: KG(40), vat: 0, syn: ["شطة خضرا"] },
  { k: "lemon", ar: "ليمون بلدي", en: "Baladi lemons", cat: "produce", unit: "g", packs: KG(45, ["box8", "صندوق 8 كجم", "8 kg box", 8000, 340]), vat: 0, syn: ["لمون"] },
  { k: "garlic", ar: "ثوم بلدي", en: "Garlic", cat: "produce", unit: "g", packs: KG(95), vat: 0, syn: ["توم"] },
  { k: "carrot", ar: "جزر", en: "Carrots", cat: "produce", unit: "g", packs: KG(15), vat: 0 },
  { k: "zucchini", ar: "كوسة", en: "Zucchini", cat: "produce", unit: "g", packs: KG(25), vat: 0 },
  { k: "eggplant", ar: "باذنجان رومي", en: "Eggplant", cat: "produce", unit: "g", packs: KG(18), vat: 0, syn: ["بتنجان"] },
  { k: "parsley", ar: "بقدونس", en: "Parsley", cat: "produce", unit: "pc", packs: [["bunch10", "10 ربطات", "10 bunches", 10, 40]], vat: 0, syn: ["بقدونس", "خضرة"] },
  { k: "coriander", ar: "كزبرة خضرا", en: "Coriander", cat: "produce", unit: "pc", packs: [["bunch10", "10 ربطات", "10 bunches", 10, 35]], vat: 0, syn: ["كسبرة"] },
  { k: "dill", ar: "شبت", en: "Dill", cat: "produce", unit: "pc", packs: [["bunch10", "10 ربطات", "10 bunches", 10, 35]], vat: 0 },
  { k: "mint", ar: "نعناع", en: "Fresh mint", cat: "produce", unit: "pc", packs: [["bunch10", "10 ربطات", "10 bunches", 10, 50]], vat: 0 },
  { k: "lettuce", ar: "خس بلدي", en: "Romaine lettuce", cat: "produce", unit: "pc", packs: [["carton12", "كرتونة 12 رأس", "12 heads", 12, 150]], vat: 0 },
  { k: "molokhia", ar: "ملوخية خضرا", en: "Fresh molokhia", cat: "produce", unit: "g", packs: KG(30), vat: 0 },
  { k: "cabbage", ar: "كرنب", en: "Cabbage", cat: "produce", unit: "pc", packs: [["pc", "رأس", "1 head", 1, 20]], vat: 0, syn: ["ملفوف"] },
  { k: "okra", ar: "بامية", en: "Okra", cat: "produce", unit: "g", packs: KG(60), vat: 0 },
  { k: "green-beans", ar: "فاصوليا خضرا", en: "Green beans", cat: "produce", unit: "g", packs: KG(45), vat: 0 },
  { k: "mango", ar: "مانجو عويس", en: "Awees mango", cat: "produce", unit: "g", packs: KG(70), vat: 0 },
  { k: "strawberry", ar: "فراولة", en: "Strawberries", cat: "produce", unit: "g", packs: KG(50, ["tray2", "صينية 2 كجم", "2 kg tray", 2000, 95]), vat: 0 },
  { k: "orange", ar: "برتقال بلدي للعصير", en: "Juicing oranges", cat: "produce", unit: "g", packs: [["box15", "صندوق 15 كجم", "15 kg box", 15000, 330]], vat: 0, syn: ["برتقان"] },
  { k: "banana", ar: "موز", en: "Bananas", cat: "produce", unit: "g", packs: KG(35), vat: 0 },
  { k: "apple", ar: "تفاح أحمر مستورد", en: "Red apples (imported)", cat: "produce", unit: "g", packs: KG(80), vat: 0 },
  // dairy
  { k: "milk", ar: "لبن كامل الدسم", en: "Full-cream milk", cat: "dairy", unit: "ml", packs: [["carton12L", "كرتونة 12 × 1 لتر", "12 × 1 L", 12000, 540]], vat: 0, syn: ["حليب"], tier: [10, 3] },
  { k: "butter", ar: "زبدة بلدي", en: "Butter", cat: "dairy", unit: "g", packs: [["carton10kg", "كرتونة 10 كجم", "10 kg carton", 10000, 2700]], vat: 1400, syn: ["زبده"] },
  { k: "cooking-cream", ar: "كريمة طبخ", en: "Cooking cream", cat: "dairy", unit: "ml", packs: [["carton12L", "كرتونة 12 × 1 لتر", "12 × 1 L", 12000, 1450]], vat: 1400, syn: ["كريمة"] },
  { k: "yogurt", ar: "زبادي 105 جم", en: "Yogurt 105 g", cat: "dairy", unit: "pc", packs: [["carton24", "كرتونة 24 علبة", "24 cups", 24, 192]], vat: 0, syn: ["زبادى"] },
  { k: "roumi", ar: "جبنة رومي", en: "Roumi cheese", cat: "dairy", unit: "g", packs: KG(380), vat: 1400 },
  { k: "white-cheese", ar: "جبنة بيضاء دمياطي", en: "Domiati white cheese", cat: "dairy", unit: "g", packs: KG(160, ["tin", "صفيحة 17 كجم", "17 kg tin", 17000, 2600]), vat: 1400, syn: ["جبنه بيضا", "دمياطي"] },
  { k: "mozzarella", ar: "جبنة موتزاريلا", en: "Mozzarella", cat: "dairy", unit: "g", packs: [["block2", "بلوك 2 كجم", "2 kg block", 2000, 640]], vat: 1400, syn: ["موزاريلا"] },
  { k: "cheddar", ar: "جبنة شيدر", en: "Cheddar slices", cat: "dairy", unit: "g", packs: KG(420), vat: 1400, syn: ["شيدر"] },
  { k: "eggs", ar: "بيض أبيض", en: "White eggs", cat: "dairy", unit: "pc", packs: [["tray30", "طبق 30 بيضة", "30 eggs", 30, 165], ["box360", "كرتونة 12 طبق", "12 trays", 360, 1930]], vat: 0, syn: ["بيض"] },
  { k: "labneh", ar: "لبنة", en: "Labneh", cat: "dairy", unit: "g", packs: KG(120), vat: 1400 },
  // spices
  { k: "cumin", ar: "كمون مطحون", en: "Ground cumin", cat: "spices", unit: "g", packs: KG(380), vat: 1400, syn: ["كمون"] },
  { k: "black-pepper", ar: "فلفل أسود", en: "Black pepper", cat: "spices", unit: "g", packs: KG(520), vat: 1400, syn: ["فلفل اسود"] },
  { k: "paprika", ar: "بابريكا", en: "Paprika", cat: "spices", unit: "g", packs: KG(300), vat: 1400, syn: ["فلفل احمر"] },
  { k: "coriander-seed", ar: "كزبرة ناشفة", en: "Ground coriander", cat: "spices", unit: "g", packs: KG(160), vat: 1400 },
  { k: "turmeric", ar: "كركم", en: "Turmeric", cat: "spices", unit: "g", packs: KG(220), vat: 1400 },
  { k: "cinnamon", ar: "قرفة", en: "Cinnamon", cat: "spices", unit: "g", packs: KG(400), vat: 1400 },
  { k: "cardamom", ar: "حبهان", en: "Cardamom", cat: "spices", unit: "g", packs: [["pack250", "كيس 250 جم", "250 g bag", 250, 480]], vat: 1400, syn: ["هيل"] },
  { k: "chili-flakes", ar: "شطة مجروشة", en: "Chilli flakes", cat: "spices", unit: "g", packs: KG(260), vat: 1400, syn: ["شطه"] },
  { k: "mixed-spices", ar: "بهارات مشكلة", en: "Mixed spices", cat: "spices", unit: "g", packs: KG(350), vat: 1400, syn: ["بهارات", "توابل"] },
  { k: "bay-leaves", ar: "ورق لورا", en: "Bay leaves", cat: "spices", unit: "g", packs: [["pack500", "كيس 500 جم", "500 g bag", 500, 125]], vat: 1400 },
  // dry
  { k: "rice", ar: "أرز مصري", en: "Egyptian rice", cat: "dry", unit: "g", packs: [["sack25", "شيكارة 25 كجم", "25 kg sack", 25000, 850]], vat: 1400, syn: ["رز"], tier: [10, 3] },
  { k: "pasta", ar: "مكرونة قلم", en: "Penne pasta", cat: "dry", unit: "g", packs: [["carton20", "كرتونة 20 كيس", "20 × 400 g", 8000, 360]], vat: 1400, syn: ["مكرونه", "باستا"] },
  { k: "vermicelli", ar: "شعرية", en: "Vermicelli", cat: "dry", unit: "g", packs: [["carton20", "كرتونة 20 كيس", "20 × 400 g", 8000, 330]], vat: 1400 },
  { k: "flour", ar: "دقيق فاخر", en: "Premium flour", cat: "dry", unit: "g", packs: [["sack50", "شيكارة 50 كجم", "50 kg sack", 50000, 1350]], vat: 1400, syn: ["طحين"] },
  { k: "semolina", ar: "سميد", en: "Semolina", cat: "dry", unit: "g", packs: [["sack25", "شيكارة 25 كجم", "25 kg sack", 25000, 900]], vat: 1400 },
  { k: "sugar", ar: "سكر أبيض", en: "White sugar", cat: "dry", unit: "g", packs: [["sack50", "شيكارة 50 كجم", "50 kg sack", 50000, 1700]], vat: 1400, syn: ["سكر"] },
  { k: "salt", ar: "ملح طعام", en: "Table salt", cat: "dry", unit: "g", packs: [["carton25", "كرتونة 25 كيس كيلو", "25 × 1 kg", 25000, 175]], vat: 1400 },
  { k: "fava", ar: "فول مدشوش للطعمية", en: "Split fava (taameya)", cat: "dry", unit: "g", packs: [["sack25", "شيكارة 25 كجم", "25 kg sack", 25000, 1000]], vat: 1400, syn: ["فول", "طعمية"] },
  { k: "chickpeas", ar: "حمص الشام", en: "Chickpeas", cat: "dry", unit: "g", packs: [["sack25", "شيكارة 25 كجم", "25 kg sack", 25000, 1375]], vat: 1400, syn: ["حمص"] },
  { k: "lentils", ar: "عدس أصفر", en: "Yellow lentils", cat: "dry", unit: "g", packs: [["sack25", "شيكارة 25 كجم", "25 kg sack", 25000, 1200]], vat: 1400, syn: ["عدس"] },
  { k: "tahini", ar: "طحينة", en: "Tahini", cat: "dry", unit: "g", packs: [["tub10", "جردل 10 كجم", "10 kg tub", 10000, 1350]], vat: 1400, syn: ["طحينه"] },
  { k: "tomato-paste", ar: "صلصة طماطم", en: "Tomato paste", cat: "dry", unit: "g", packs: [["carton24", "كرتونة 24 علبة 360 جم", "24 × 360 g", 8640, 650]], vat: 1400, syn: ["صلصه", "معجون طماطم"] },
  { k: "nuts", ar: "مكسرات مشكلة", en: "Mixed nuts", cat: "dry", unit: "g", packs: KG(720), vat: 1400, syn: ["مكسرات"] },
  // bakery
  { k: "baladi-bread", ar: "عيش بلدي", en: "Baladi bread", cat: "bakery", unit: "pc", packs: [["bag100", "شوال 100 رغيف", "100 loaves", 100, 200]], vat: 0, syn: ["عيش", "خبز"] },
  { k: "burger-bun", ar: "عيش برجر بالسمسم", en: "Sesame burger buns", cat: "bakery", unit: "pc", packs: [["tray48", "صاج 48 قطعة", "48 buns", 48, 260]], vat: 1400, syn: ["برجر"] },
  { k: "shami-bread", ar: "عيش شامي", en: "Shami bread", cat: "bakery", unit: "pc", packs: [["bag50", "كيس 50 رغيف", "50 loaves", 50, 200]], vat: 0 },
  { k: "fino", ar: "عيش فينو", en: "Fino rolls", cat: "bakery", unit: "pc", packs: [["bag60", "كيس 60 قطعة", "60 rolls", 60, 180]], vat: 0 },
  { k: "toast", ar: "توست أبيض", en: "White toast", cat: "bakery", unit: "pc", packs: [["loaf", "رغيف 600 جم", "600 g loaf", 1, 45]], vat: 1400 },
  { k: "kunafa", ar: "كنافة شعر", en: "Kunafa dough", cat: "bakery", unit: "g", packs: KG(70), vat: 1400, syn: ["كنافه"] },
  { k: "puff-pastry", ar: "عجينة بف باستري", en: "Puff pastry", cat: "bakery", unit: "g", packs: KG(120), vat: 1400, syn: ["بف"] },
  // packaging
  { k: "alu-8389", ar: "علب ألومنيوم 8389", en: "Aluminium trays 8389", cat: "packaging", unit: "pc", packs: [["carton1000", "كرتونة 1000", "1,000 pcs", 1000, 1500]], vat: 1400, syn: ["علب الومنيوم", "اطباق"], tier: [5, 4] },
  { k: "cups-8", ar: "أكواب ورق 8 أونصة", en: "Paper cups 8 oz", cat: "packaging", unit: "pc", packs: [["carton1000", "كرتونة 1000", "1,000 pcs", 1000, 1100]], vat: 1400, syn: ["اكواب"] },
  { k: "kraft-bags", ar: "أكياس كرافت", en: "Kraft bags", cat: "packaging", unit: "pc", packs: [["carton500", "كرتونة 500", "500 pcs", 500, 750]], vat: 1400, syn: ["شنط ورق"] },
  { k: "plastic-500", ar: "علب بلاستيك 500 مل بغطاء", en: "Plastic tubs 500 ml", cat: "packaging", unit: "pc", packs: [["carton500", "كرتونة 500", "500 pcs", 500, 850]], vat: 1400, syn: ["علب بلاستيك"] },
  { k: "pizza-box", ar: "علب بيتزا 30 سم", en: "Pizza boxes 30 cm", cat: "packaging", unit: "pc", packs: [["bundle100", "ربطة 100", "100 boxes", 100, 650]], vat: 1400 },
  { k: "cling-film", ar: "رول سلوفان 300 م", en: "Cling film 300 m", cat: "packaging", unit: "pc", packs: [["roll", "رول", "1 roll", 1, 380]], vat: 1400, syn: ["سلوفان", "استرتش"] },
  { k: "foil", ar: "رول ألومنيوم فويل", en: "Aluminium foil roll", cat: "packaging", unit: "pc", packs: [["roll", "رول", "1 roll", 1, 220]], vat: 1400, syn: ["فويل"] },
  { k: "napkins", ar: "مناديل سفرة", en: "Dinner napkins", cat: "packaging", unit: "pc", packs: [["carton50", "كرتونة 50 باكو", "50 packs", 50, 600]], vat: 1400, syn: ["مناديل", "فوط"] },
  { k: "gloves", ar: "جوانتي نيتريل", en: "Nitrile gloves", cat: "packaging", unit: "pc", packs: [["box100", "علبة 100", "100 gloves", 100, 90]], vat: 1400, syn: ["جوانتي", "قفازات"] },
  // cleaning
  { k: "dish-soap", ar: "سائل غسيل أطباق", en: "Dish soap", cat: "cleaning", unit: "ml", packs: [["jerry20", "جركن 20 لتر", "20 L", 20000, 650]], vat: 1400, syn: ["صابون مواعين"] },
  { k: "floor-cleaner", ar: "منظف أرضيات", en: "Floor cleaner", cat: "cleaning", unit: "ml", packs: [["carton4", "كرتونة 4 × 4 لتر", "4 × 4 L", 16000, 360]], vat: 1400, syn: ["ديتول"] },
  { k: "bleach", ar: "كلور", en: "Bleach", cat: "cleaning", unit: "ml", packs: [["carton4", "كرتونة 4 × 4 لتر", "4 × 4 L", 16000, 140]], vat: 1400, syn: ["كلوركس", "مبيض"] },
  { k: "degreaser", ar: "مزيل دهون للمطابخ", en: "Kitchen degreaser", cat: "cleaning", unit: "ml", packs: [["jerry5", "جركن 5 لتر", "5 L", 5000, 280]], vat: 1400 },
  { k: "sanitizer", ar: "مطهر أسطح غذائي", en: "Food-safe sanitiser", cat: "cleaning", unit: "ml", packs: [["jerry5", "جركن 5 لتر", "5 L", 5000, 450]], vat: 1400, syn: ["معقم"] },
  { k: "trash-bags", ar: "أكياس زبالة 120 لتر", en: "Bin bags 120 L", cat: "cleaning", unit: "pc", packs: [["roll50", "رول 50 كيس", "50 bags", 50, 120]], vat: 1400, syn: ["شنط زبالة"] },
  { k: "sponges", ar: "سفنج وسلك", en: "Sponges & scourers", cat: "cleaning", unit: "pc", packs: [["pack60", "كرتونة 60", "60 pcs", 60, 180]], vat: 1400, syn: ["سلك"] },
  { k: "paper-towels", ar: "مناديل مطبخ جامبو", en: "Jumbo kitchen rolls", cat: "cleaning", unit: "pc", packs: [["pack6", "شد 6 رول", "6 rolls", 6, 210]], vat: 1400 },
  { k: "hand-soap", ar: "صابون أيدي", en: "Hand soap", cat: "cleaning", unit: "ml", packs: [["jerry5", "جركن 5 لتر", "5 L", 5000, 230]], vat: 1400 },
  // beverages
  { k: "cola", ar: "مشروب غازي كانز", en: "Cola cans 330 ml", cat: "beverages", unit: "pc", packs: [["carton24", "كرتونة 24 كانز", "24 cans", 24, 380]], vat: 1400, syn: ["كوكاكولا", "بيبسي", "حاجة ساقعة"], tier: [20, 3] },
  { k: "water-small", ar: "مياه معدنية 600 مل", en: "Mineral water 600 ml", cat: "beverages", unit: "pc", packs: [["carton24", "كرتونة 24 زجاجة", "24 bottles", 24, 115]], vat: 1400, syn: ["مياه", "ماية"] },
  { k: "water-large", ar: "مياه معدنية 1.5 لتر", en: "Mineral water 1.5 L", cat: "beverages", unit: "pc", packs: [["pack6", "شد 6 زجاجات", "6 bottles", 6, 66]], vat: 1400 },
  { k: "soda-water", ar: "مياه صودا", en: "Soda water cans", cat: "beverages", unit: "pc", packs: [["carton24", "كرتونة 24 كانز", "24 cans", 24, 300]], vat: 1400, syn: ["صودا"] },
  { k: "orange-juice", ar: "عصير برتقال 1 لتر", en: "Orange juice 1 L", cat: "beverages", unit: "pc", packs: [["carton12", "كرتونة 12", "12 cartons", 12, 600]], vat: 1400, syn: ["عصير"] },
  { k: "tea-loose", ar: "شاي ناعم", en: "Loose black tea", cat: "beverages", unit: "g", packs: KG(260), vat: 1400, syn: ["شاي"] },
  { k: "turkish", ar: "بن تركي محوج", en: "Turkish coffee", cat: "beverages", unit: "g", packs: KG(780), vat: 1400, syn: ["بن", "قهوة"] },
  { k: "espresso-blend", ar: "بلند إسبريسو", en: "Espresso blend", cat: "beverages", unit: "g", packs: KG(1100), vat: 1400, syn: ["اسبريسو", "قهوة"] },
  { k: "sahlab", ar: "سحلب بودرة", en: "Sahlab powder", cat: "beverages", unit: "g", packs: KG(240), vat: 1400 },
  { k: "hibiscus", ar: "كركديه أسواني", en: "Aswan hibiscus", cat: "beverages", unit: "g", packs: KG(190), vat: 1400, syn: ["كركدية"] },
  // oils
  { k: "sunflower", ar: "زيت عباد الشمس", en: "Sunflower oil", cat: "oils", unit: "ml", packs: [["jerry20", "جركن 20 لتر", "20 L jerrycan", 20000, 1550]], vat: 1400, syn: ["زيت", "زيت عباد"], tier: [5, 3] },
  { k: "frying-oil", ar: "زيت قلي خليط", en: "Frying oil blend", cat: "oils", unit: "ml", packs: [["tin18", "صفيحة 18 لتر", "18 L tin", 18000, 1350]], vat: 1400, syn: ["زيت قلي"] },
  { k: "corn-oil", ar: "زيت ذرة", en: "Corn oil", cat: "oils", unit: "ml", packs: [["jerry18", "جركن 18 لتر", "18 L jerrycan", 18000, 1700]], vat: 1400 },
  { k: "olive-oil", ar: "زيت زيتون بكر", en: "Extra-virgin olive oil", cat: "oils", unit: "ml", packs: [["jerry5", "جركن 5 لتر", "5 L jerrycan", 5000, 1600]], vat: 1400, syn: ["زيت زيتون"] },
  { k: "ghee", ar: "سمن نباتي", en: "Vegetable ghee", cat: "oils", unit: "g", packs: [["tin16", "صفيحة 16 كجم", "16 kg tin", 16000, 1450]], vat: 1400, syn: ["سمنة"] },
  { k: "baladi-ghee", ar: "سمن بلدي", en: "Baladi ghee", cat: "oils", unit: "g", packs: [["tin5", "صفيحة 5 كجم", "5 kg tin", 5000, 1900]], vat: 1400, syn: ["سمنة بلدي"] },
];
const TPL = new Map(T.map((t) => [t.k, t]));

/** which supplier sells what: template keys, a price factor (×100) and grade / brand / origin */
interface Offer { k: string; f: number; grade?: string; brand?: string; origin?: string; colour?: string; stock?: number; promo?: number; variant?: string }
const o = (k: string, f: number, x: Omit<Offer, "k" | "f"> = {}): Offer => ({ k, f, ...x });
const many = (keys: string[], f: number, x: Omit<Offer, "k" | "f"> = {}) => keys.map((k, i) => o(k, f + ((i * 7) % 9) - 4, x));
const PRODUCE = ["tomato", "onion", "potato", "cucumber", "pepper", "green-pepper", "chili", "lemon", "garlic", "carrot", "zucchini", "eggplant", "parsley", "coriander", "dill", "mint", "lettuce", "molokhia", "cabbage", "okra", "green-beans", "mango", "strawberry", "orange", "banana", "apple"];
const OFFERS: Record<number, Offer[]> = {
  1: [o("chicken-whole", 98, { grade: "1.2–1.4 كجم", origin: "العبور", brand: "الوادي" }), o("chicken-baladi", 100, { origin: "المنوفية" }), o("chicken-breast", 97, { brand: "الوادي" }), o("chicken-thigh", 96), o("chicken-wings", 94, { promo: 8 }), o("chicken-liver", 100), o("duck", 104, { origin: "الشرقية" })],
  2: [o("chicken-whole", 103, { grade: "1.3–1.5 كجم", brand: "النخبة" }), o("chicken-breast", 99, { brand: "النخبة" }), o("chicken-thigh", 101), o("chicken-wings", 100), o("beef-mince", 98, { grade: "دهن 15%" }), o("beef-topside", 101, { origin: "بلدي" }), o("lamb", 103, { origin: "برقي" }), o("beef-steak", 97, { origin: "برازيلي مبرد" }), o("beef-liver", 100), o("ossobuco", 99), o("sausage", 102), o("lamb-chops", 100)],
  3: [o("beef-mince", 96, { grade: "دهن 10%", origin: "بلدي" }), o("beef-topside", 97, { origin: "بلدي", grade: "درجة أولى" }), o("lamb", 99, { origin: "برقي", grade: "درجة أولى" }), o("beef-liver", 95), o("ossobuco", 96), o("sausage", 98), o("lamb-chops", 97), o("beef-steak", 104, { origin: "بلدي" })],
  4: [
    ...many(PRODUCE, 100, { grade: "درجة أولى", origin: "سوق العبور" }),
    o("tomato", 88, { grade: "درجة تانية", origin: "سوق العبور", variant: "b", colour: "حمرا مدورة" }),
    o("potato", 90, { grade: "درجة تانية", origin: "النوبارية", variant: "b" }),
    o("onion", 92, { grade: "درجة تانية", origin: "سوهاج", variant: "b" }),
    o("lemon", 85, { grade: "درجة تانية", variant: "b" }),
  ],
  5: many(["tomato", "onion", "potato", "cucumber", "pepper", "chili", "lemon", "garlic", "carrot", "zucchini", "eggplant", "parsley", "coriander", "mint", "lettuce", "molokhia", "okra", "green-beans", "mango", "strawberry", "orange", "banana"], 95, { grade: "درجة أولى", origin: "العبور" }),
  6: [o("milk", 98, { brand: "الواحة", grade: "3% دسم" }), o("butter", 100, { brand: "الواحة" }), o("cooking-cream", 99, { brand: "الواحة" }), o("yogurt", 97, { brand: "الواحة" }), o("roumi", 101, { grade: "قديمة 6 شهور" }), o("white-cheese", 98), o("mozzarella", 100, { promo: 10 }), o("cheddar", 102), o("eggs", 99, { grade: "وزن 60–65 جم" }), o("labneh", 100)],
  7: [...many(["cumin", "black-pepper", "paprika", "coriander-seed", "turmeric", "cinnamon", "cardamom", "chili-flakes", "mixed-spices", "bay-leaves"], 98, { grade: "مطحون طازة" }), ...many(["rice", "lentils", "fava", "chickpeas", "tahini", "salt", "vermicelli", "nuts"], 101)],
  8: many(["baladi-bread", "burger-bun", "shami-bread", "fino", "toast", "kunafa", "puff-pastry"], 100, { brand: "الشروق" }),
  9: [...many(["alu-8389", "cups-8", "kraft-bags", "plastic-500", "pizza-box", "cling-film", "foil", "napkins", "gloves"], 99), ...many(["trash-bags", "sponges", "paper-towels"], 104)],
  10: many(["dish-soap", "floor-cleaner", "bleach", "degreaser", "sanitizer", "trash-bags", "sponges", "paper-towels", "hand-soap"], 97, { brand: "كلين ماكس" }),
  11: [o("cola", 99, { brand: "كوكاكولا" }), o("cola", 97, { brand: "بيبسي", variant: "b" }), o("water-small", 98, { brand: "نستله" }), o("water-large", 100, { brand: "أكوافينا" }), o("soda-water", 100), o("orange-juice", 101, { brand: "جهينة" }), o("tea-loose", 99, { brand: "العروسة" }), o("turkish", 101), o("espresso-blend", 97, { origin: "برازيل/إثيوبيا" }), o("sahlab", 100), o("hibiscus", 98, { origin: "أسوان" })],
  12: [o("sunflower", 98, { brand: "كريستال" }), o("frying-oil", 100), o("corn-oil", 99, { brand: "عافية" }), o("olive-oil", 102, { origin: "سيوة" }), o("ghee", 97, { brand: "الهانم" }), o("baladi-ghee", 101), ...many(["rice", "pasta", "vermicelli", "flour", "semolina", "sugar", "salt", "fava", "chickpeas", "lentils", "tahini", "tomato-paste", "nuts"], 99)],
  13: many(["tomato", "cucumber", "lettuce", "pepper", "zucchini", "eggplant"], 110, { grade: "عضوي", origin: "طريق الواحات" }),
};

/* ───────────── the seed ───────────── */

export function addMarketDemo(data: SeedData, now: Date) {
  if (!data.restaurants.some((r) => r.id === R)) return;
  const iso = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString();
  const H = 3_600_000, D = 86_400_000;
  const day = (offset: number) => new Date(now.getTime() + offset * D).toISOString().slice(0, 10);
  const created = iso(120 * D);
  const restaurantName = data.restaurants.find((r) => r.id === R)!.name.ar;

  /* branches: the demo restaurant gets المعادي and the central kitchen in Obour */
  const zamalek = data.branches.find((b) => b.id === B)!;
  const extra: Branch[] = [
    { ...zamalek, id: MARKET_BRANCH.maadi, createdAt: created, updatedAt: created, name: L("فرع المعادي", "Maadi"), slug: "maadi", address: L("شارع 9، المعادي، القاهرة", "Road 9, Maadi, Cairo"), phone: "0225250000", isDefault: false, etaBranchCode: "1", code: 2 },
    { ...zamalek, id: MARKET_BRANCH.central, createdAt: created, updatedAt: created, name: L("المطبخ المركزي – العبور", "Central kitchen – Obour"), slug: "central-obour", address: L("المنطقة الصناعية، العبور", "Industrial Zone, Obour"), phone: "0244890000", isDefault: false, etaBranchCode: "2", isCentral: true, code: 3, openingHours: { open: "06:00", close: "18:00" } },
  ];
  for (const b of extra) if (!data.branches.some((x) => x.id === b.id)) data.branches.push(b);
  const locs: StorageLocation[] = [
    { id: seedId("sufra-zamalek:location:maadi-store"), restaurantId: R, createdAt: created, updatedAt: created, branchId: MARKET_BRANCH.maadi, name: L("مخزن فرع المعادي", "Maadi store"), kind: "store", sort: 1, active: true } as StorageLocation,
    { id: seedId("sufra-zamalek:location:maadi-fridge"), restaurantId: R, createdAt: created, updatedAt: created, branchId: MARKET_BRANCH.maadi, name: L("ثلاجة المعادي", "Maadi fridge"), kind: "fridge", sort: 2, active: true } as StorageLocation,
    { id: seedId("sufra-zamalek:location:central-store"), restaurantId: R, createdAt: created, updatedAt: created, branchId: MARKET_BRANCH.central, name: L("المخزن المركزي", "Central warehouse"), kind: "central", sort: 1, active: true } as StorageLocation,
    { id: seedId("sufra-zamalek:location:central-cold"), restaurantId: R, createdAt: created, updatedAt: created, branchId: MARKET_BRANCH.central, name: L("غرفة التبريد المركزية", "Central cold room"), kind: "fridge", sort: 2, active: true } as StorageLocation,
  ];
  for (const l of locs) if (!data.storageLocations.some((x) => x.id === l.id)) data.storageLocations.push(l);
  const itemByKey = new Map(data.stockItems.filter((s) => s.restaurantId === R && s.marketKey).map((s) => [s.marketKey!, s]));
  const level = (loc: StorageLocation, key: string, qty: number) => {
    const it = itemByKey.get(key);
    if (!it) return;
    const unitCost = it.lastCost ?? 0;
    const value = Math.round(unitCost * qty);
    const lvl = { id: seedId(`stock-level:${R}:${loc.id}:${it.id}`), restaurantId: R, createdAt: created, updatedAt: iso(2 * D), branchId: loc.branchId, locationId: loc.id, itemId: it.id, qty, value, lastCountAt: null, lastMoveAt: iso(2 * D) } as StockLevel;
    if (data.stockLevels.some((x) => x.id === lvl.id)) return;
    data.stockLevels.push(lvl);
    // the opening balance as a move, so positions always equal their moves
    data.stockMoves.push({ id: id(`move:${loc.id}:${it.id}`), restaurantId: R, createdAt: iso(2 * D), updatedAt: iso(2 * D), branchId: loc.branchId, locationId: loc.id, itemId: it.id, kind: "opening", qty, value, unitCost, refType: null, refId: null, groupId: null, reason: null, note: "رصيد افتتاحي", photo: null, batchId: null, at: iso(2 * D), by: null } as StockMove);
  };
  // the central warehouse holds surplus produce & dry goods; Maadi has extra chicken and milk
  level(locs[2], "tomato", 140000); level(locs[2], "onion", 220000); level(locs[2], "potato", 260000); level(locs[2], "rice", 175000); level(locs[2], "sunflower", 120000);
  level(locs[3], "chicken-whole", 60000); level(locs[3], "milk", 72000);
  level(locs[1], "chicken-whole", 38000); level(locs[1], "milk", 30000); level(locs[0], "rice", 40000); level(locs[0], "tomato", 25000);

  /* suppliers */
  const suppliers: MarketSupplier[] = SUPS.map((s) => {
    const r = s.rating;
    const j = (d: number) => (s.count ? Math.min(5, Math.max(3, Math.round((r + d) * 10) / 10)) : 0);
    return {
      id: supplierSeedId(s.n), createdAt: iso((200 - s.n * 7) * D), updatedAt: iso(s.n * H), name: L(s.ar, s.en), slug: s.slug, categories: s.cats,
      phone: `0100555${String(4400 + s.n).padStart(4, "0")}`, email: `${s.slug}@suppliers.sufra.demo`, crNo: `${120000 + s.n * 731}`, taxId: `${300 + s.n}-${410 + s.n * 3}-${600 + s.n * 11}`,
      status: s.status ?? "verified",
      verification: s.status === "pending" ? { crDoc: "cr.pdf", taxDoc: "tax.pdf", reviewedBy: null, reviewedAt: null, note: "" } : { crDoc: "cr.pdf", taxDoc: "tax.pdf", reviewedBy: "platform", reviewedAt: iso((150 - s.n * 5) * D), note: "سجل تجاري وبطاقة ضريبية سارية" },
      depot: pt(s.area), area: s.area, address: L(...s.addr), zone: s.zone, deliveryDays: s.days, cutoff: s.cutoff, leadDays: s.lead, slots: s.slots.map(([from, to]) => ({ from, to })),
      minOrder: egp(s.minOrder), minLines: s.minLines, credit: { offered: s.credit[0], days: s.credit[1], defaultLimit: egp(s.credit[2]) }, ownFleet: s.fleet, plan: s.plan,
      rating: { avg: r, count: s.count, price: j(-0.2), speed: j(s.onTime > 92 ? 0.2 : -0.3), quality: j(0.1), packaging: j(-0.1), communication: j(0) },
      perf: { orders: s.count * 3, onTimePct: s.onTime, fillRatePct: s.fill }, certified: s.certified, featured: !!s.featured, bio: L(...s.bio), color: s.color,
      prefs: s.n === 4 ? { "sup.autoConfirm": true, "sup.substitutions": "ask" } : {},
      capacity: s.n === 4 ? { [day(1)]: { orders: 60, value: egp(400000) }, [day(5)]: { orders: 0, value: 0, closed: true } } : {},
      zonePricing: (s.n === 4 ? { "new-cairo": -300, october: -500 } : s.n === 2 ? { maadi: -200 } : {}) as Record<string, number>,
    };
  });

  /* products */
  const products: MarketProduct[] = [];
  for (const [nStr, offers] of Object.entries(OFFERS)) {
    const n = Number(nStr);
    offers.forEach((of, i) => {
      const t = TPL.get(of.k)!;
      const f = of.f / 100;
      const round = (egpPrice: number) => (egpPrice >= 100 ? Math.round(egpPrice) : Math.round(egpPrice * 4) / 4);
      const packs: MarketPack[] = t.packs.map(([pid, ar, en, base, price], pi) => {
        const p = round(price * f);
        return { id: pid, label: L(ar, en), base, price: egp(p), tiers: t.tier && pi === 0 ? [{ minQty: t.tier[0], price: egp(round(p * (1 - t.tier[1] / 100))) }] : [] };
      });
      products.push({
        id: id(`prod:${n}:${of.k}${of.variant ? `:${of.variant}` : ""}`), createdAt: iso((90 - i) * D), updatedAt: iso((i % 5) * D), supplierId: supplierSeedId(n), category: t.cat, key: t.k,
        name: L(of.brand && t.cat === "beverages" ? `${t.ar} – ${of.brand}` : t.ar, of.brand && t.cat === "beverages" ? `${t.en} – ${of.brand}` : t.en), synonyms: t.syn ?? [],
        brand: of.brand ?? "", grade: of.grade ?? "", origin: of.origin ?? "", colour: of.colour ?? "", photo: null, baseUnit: t.unit, packs,
        stock: of.stock ?? 20 + ((n * 37 + i * 13) % 180), minQty: 1, vatBp: t.vat, certified: SUPS[n - 1].certified.length > 0 && i % 2 === 0, active: true,
        promo: of.promo ? { pct: of.promo, until: day(6), label: L(`خصم ${of.promo}% الأسبوع ده`, `${of.promo}% off this week`) } : null,
      });
    });
  }
  // a couple of products out of stock / tight, so the UI shows those states
  products.find((p) => p.key === "strawberry" && p.supplierId === supplierSeedId(4))!.stock = 0;
  products.find((p) => p.key === "beef-steak" && p.supplierId === supplierSeedId(3))!.stock = 3;
  const prodOf = (n: number, key: string, variant = "") => products.find((p) => p.id === id(`prod:${n}:${key}${variant ? `:${variant}` : ""}`))!;

  /* supplier users: every owner signs in with PIN 1111; Wadi El-Nil has the full team */
  const users: MarketSupplierUser[] = [];
  const user = (n: number, role: SupplierRole, name: string, email: string, pin: string) => {
    const uid = id(`user:${n}:${role}`);
    users.push({ id: uid, createdAt: created, updatedAt: created, supplierId: supplierSeedId(n), name, email, phone: `0111555${String(n * 10 + users.length).padStart(4, "0")}`, role, active: true, pinHash: supplierPinHash(uid, pin), userId: null });
  };
  const OWNERS = ["م. هشام عبد الرازق", "الحاج سمير النخبة", "الحاج سيد الأمانة", "أ. محمود وادي النيل", "أ. كريم فرش", "د. منى الواحة", "الحاج فتحي العطار", "أ. رامي الشروق", "م. داليا تغليف", "أ. أيمن كلين", "أ. شريف المشروبات", "الحاج عادل الصفوة", "م. نادر الريف"];
  SUPS.forEach((s) => user(s.n, "owner", OWNERS[s.n - 1], `${s.slug}@suppliers.sufra.demo`, "1111"));
  user(4, "sales", "أ. ياسمين – مبيعات", "sales@wadi-elnil.demo", "2222");
  user(4, "warehouse", "عم رجب – المخزن", "store@wadi-elnil.demo", "3333");
  user(4, "driver", "حمادة – السواق", "driver@wadi-elnil.demo", "4444");
  user(2, "sales", "أ. نهى – مبيعات النخبة", "sales@elnokhba.demo", "2222");

  /* price lists (contracts) */
  const priceLists: MarketPriceList[] = [
    { id: id("pl:4"), createdAt: iso(60 * D), updatedAt: iso(5 * D), supplierId: supplierSeedId(4), restaurantId: R, name: "عقد مطعم سُفرة 2026", discountBp: 300, overrides: [{ productId: prodOf(4, "tomato").id, packId: "crate", price: egp(320) }], creditLimit: egp(40000), creditDays: 14, active: true },
    { id: id("pl:3"), createdAt: iso(80 * D), updatedAt: iso(9 * D), supplierId: supplierSeedId(3), restaurantId: R, name: "عميل جملة", discountBp: 200, overrides: [], creditLimit: egp(60000), creditDays: 21, active: true },
    { id: id("pl:6"), createdAt: iso(40 * D), updatedAt: iso(9 * D), supplierId: supplierSeedId(6), restaurantId: R, name: "شهري", discountBp: 0, overrides: [], creditLimit: egp(50000), creditDays: 30, active: true },
  ];

  /* branch purchasing rules */
  const S1 = supplierSeedId;
  const rules: BranchPurchaseRule[] = [
    { id: id("rule:zamalek"), restaurantId: R, createdAt: created, updatedAt: iso(7 * D), branchId: B, point: pt("zamalek"), area: "zamalek", allowed: { meat: [S1(2), S1(3)] }, preferred: { produce: [S1(4)], meat: [S1(3)], dairy: [S1(6)] }, cutoff: "13:00", spendLimit: egp(15000), receiveLocationId: null, transferRadiusKm: 18, centralBranchId: MARKET_BRANCH.central, monthlyBudget: egp(450000), approvalChain: [{ role: "manager", above: egp(15000) }, { role: "owner", above: egp(50000) }] },
    { id: id("rule:maadi"), restaurantId: R, createdAt: created, updatedAt: iso(7 * D), branchId: MARKET_BRANCH.maadi, point: pt("maadi"), area: "maadi", allowed: {}, preferred: { produce: [S1(5)], poultry: [S1(1)] }, cutoff: "12:00", spendLimit: egp(10000), receiveLocationId: locs[0].id, transferRadiusKm: 18, centralBranchId: MARKET_BRANCH.central, monthlyBudget: egp(300000), approvalChain: [{ role: "manager", above: egp(10000) }, { role: "owner", above: egp(40000) }] },
    { id: id("rule:central"), restaurantId: R, createdAt: created, updatedAt: iso(7 * D), branchId: MARKET_BRANCH.central, point: pt("obour"), area: "obour", allowed: {}, preferred: { produce: [S1(4)], oils: [S1(12)] }, cutoff: "16:00", spendLimit: egp(60000), receiveLocationId: locs[2].id, transferRadiusKm: 0, centralBranchId: null, monthlyBudget: egp(900000), approvalChain: [{ role: "owner", above: egp(60000) }] },
  ];

  /* RFQs & bids */
  const rfqLine = (lid: string, name: string, key: string | null, category: MarketCategory, qty: number, unit: string, notes = "", perBranch?: Record<string, number>): RfqLine => ({ id: lid, name, key, category, qty, unit, notes, targetPrice: null, ...(perBranch ? { perBranch } : {}) });
  const rfqBase = (k: string, n: number, hoursAgo: number, x: Partial<MarketRfq>): MarketRfq => ({
    id: id(`rfq:${k}`), restaurantId: R, createdAt: iso(hoursAgo * H), updatedAt: iso(Math.max(0, hoursAgo - 1) * H), number: n, title: "", branchId: B,
    deliverTo: { mode: "branch", branchIds: [B], centralBranchId: null }, point: pt("zamalek"), area: "zamalek", restaurantName, lines: [], neededFrom: `${day(1)}T05:00:00.000Z`, neededTo: `${day(1)}T09:00:00.000Z`,
    budget: null, qualityNotes: "", photos: [], visibility: "zone", radiusKm: 25, invited: [], mode: "sealed", deadline: iso(-6 * H), status: "open", round: 1,
    weights: { price: 40, speed: 20, quality: 20, rating: 20 }, allowSplit: true, award: null, createdBy: staffId("chef"), ...x,
  });
  const rfqs: MarketRfq[] = [
    rfqBase("weekly", 31, 5, {
      title: "طلبية الأسبوع – فراخ وخضار وألبان", budget: egp(60000), qualityNotes: "الفراخ مبردة مش مجمدة، الطماطم حمرا وناشفة، اللبن تاريخه لسه طازة",
      lines: [rfqLine("l1", "فراخ بيضاء كاملة", "chicken-whole", "poultry", 200, "فرخة", "1.2–1.4 كجم"), rfqLine("l2", "صدور فراخ فيليه", "chicken-breast", "poultry", 40, "كيلو"), rfqLine("l3", "طماطم", "tomato", "produce", 140, "كيلو", "حمرا للسلطة"), rfqLine("l4", "خيار", "cucumber", "produce", 30, "كيلو"), rfqLine("l5", "بصل أحمر", "onion", "produce", 75, "كيلو"), rfqLine("l6", "لبن كامل الدسم", "milk", "dairy", 60, "لتر"), rfqLine("l7", "بهارات شاورما", null, "spices", 5, "كيلو", "خلطة شاورما فراخ")],
    }),
    rfqBase("consolidated", 30, 30, {
      title: "طلبية موحدة للفروع – زيت وأرز وبقوليات", deliverTo: { mode: "central", branchIds: [B, MARKET_BRANCH.maadi], centralBranchId: MARKET_BRANCH.central }, branchId: MARKET_BRANCH.central, point: pt("obour"), area: "obour",
      lines: [rfqLine("c1", "زيت عباد الشمس", "sunflower", "oils", 400, "لتر", "", { [B]: 240, [MARKET_BRANCH.maadi]: 160 }), rfqLine("c2", "أرز مصري", "rice", "dry", 500, "كيلو", "حبة رفيعة", { [B]: 300, [MARKET_BRANCH.maadi]: 200 }), rfqLine("c3", "عدس أصفر", "lentils", "dry", 100, "كيلو", "", { [B]: 60, [MARKET_BRANCH.maadi]: 40 }), rfqLine("c4", "سكر أبيض", "sugar", "dry", 200, "كيلو", "", { [B]: 120, [MARKET_BRANCH.maadi]: 80 }), rfqLine("c5", "صلصة طماطم", "tomato-paste", "dry", 48, "علبة 360 جم", "", { [B]: 30, [MARKET_BRANCH.maadi]: 18 })],
      visibility: "all", deadline: iso(2 * H), neededFrom: `${day(2)}T06:00:00.000Z`, neededTo: `${day(2)}T12:00:00.000Z`, createdBy: staffId("owner"),
    }),
    rfqBase("packaging", 32, 3, { title: "تغليف الدليفري لشهر يناير", mode: "open", visibility: "all", deadline: iso(-20 * H), lines: [rfqLine("p1", "علب ألومنيوم 8389", "alu-8389", "packaging", 5000, "علبة"), rfqLine("p2", "أكياس كرافت بلوجو", "kraft-bags", "packaging", 3000, "كيس", "طباعة لون واحد"), rfqLine("p3", "أكواب ورق 8 أونصة", "cups-8", "packaging", 2000, "كوب")], weights: { price: 60, speed: 10, quality: 10, rating: 20 } }),
    rfqBase("meat-done", 27, 9 * 24, { title: "لحوم الويك إند", status: "awarded", deadline: iso(8 * D), lines: [rfqLine("m1", "لحم بقري مفروم", "beef-mince", "meat", 40, "كيلو"), rfqLine("m2", "لحم ضاني", "lamb", "meat", 25, "كيلو")] }),
  ];
  const bid = (rfqK: string, n: number, hoursAgo: number, lines: [string, number, number, string?][], x: Partial<MarketBid> = {}): MarketBid => ({
    id: id(`bid:${rfqK}:${n}`), createdAt: iso(hoursAgo * H), updatedAt: iso(hoursAgo * H), rfqId: id(`rfq:${rfqK}`), restaurantId: R, supplierId: supplierSeedId(n), round: 1,
    lines: lines.map(([lineId, price, qty, grade]) => ({ lineId, price: egp(price), qty, brand: "", grade: grade ?? "", vatBp: TPL.get(rfqs.find((r) => r.id === id(`rfq:${rfqK}`))!.lines.find((l) => l.id === lineId)?.key ?? "")?.vat ?? 0 })),
    minLines: 1, minValue: 0, deliveryHours: 18, extras: "", validUntil: iso(-2 * D), status: "submitted", submittedAt: iso(hoursAgo * H), counter: null, ...x,
  });
  const bids: MarketBid[] = [
    bid("weekly", 1, 4, [["l1", 128, 200, "1.3 كجم"], ["l2", 205, 40]], { deliveryHours: 14, extras: "تبريد لحد المطبخ" }),
    bid("weekly", 2, 3, [["l1", 133, 200, "1.4 كجم"], ["l2", 199, 40]], { deliveryHours: 20, minLines: 2, extras: "تقطيع مجاني" }),
    bid("weekly", 4, 3, [["l3", 16.5, 140, "درجة أولى"], ["l4", 21, 30, "درجة أولى"], ["l5", 17.5, 75]], { minLines: 3, deliveryHours: 16, extras: "فرز يدوي" }),
    bid("weekly", 6, 2, [["l6", 44, 60]], { deliveryHours: 24, minValue: egp(1500) }),
    bid("weekly", 7, 1, [["l7", 330, 5, "مطحون طازة"]], { deliveryHours: 30, extras: "عينة مجانية" }),
    bid("consolidated", 12, 26, [["c1", 76, 400], ["c2", 33.5, 500], ["c3", 47, 100], ["c4", 34, 200], ["c5", 27, 48]], { deliveryHours: 22, minLines: 3, minValue: egp(30000), extras: "توصيل مجاني للمخزن المركزي" }),
    bid("consolidated", 7, 25, [["c2", 34.8, 500, "حبة رفيعة"], ["c3", 45.5, 100]], { deliveryHours: 40, minLines: 2 }),
    bid("consolidated", 11, 24, [["c1", 74.5, 400]], { deliveryHours: 30, minValue: egp(25000), extras: "الدفع آجل 21 يوم" }),
    bid("packaging", 9, 2, [["p1", 1.45, 5000], ["p2", 1.6, 3000], ["p3", 1.1, 2000]], { deliveryHours: 48, minLines: 2, extras: "طباعة اللوجو مجانًا فوق 3000" }),
    bid("meat-done", 3, 9 * 24 - 2, [["m1", 372, 40], ["m2", 470, 25]], { status: "won" }),
    bid("meat-done", 2, 9 * 24 - 3, [["m1", 380, 40], ["m2", 489, 25]], { status: "lost" }),
  ];

  /* orders in every state */
  const branchName = (b: string) => data.branches.find((x) => x.id === b)!.name.ar;
  const branchPoint = (b: string) => (b === MARKET_BRANCH.maadi ? pt("maadi") : b === MARKET_BRANCH.central ? pt("obour") : pt("zamalek"));
  const lineOf = (n: number, key: string, packId: string, qty: number, variant = "", stockItem = true): MarketOrderLine => {
    const p = prodOf(n, key, variant);
    const pack = p.packs.find((x) => x.id === packId) ?? p.packs[0];
    return { id: id(`ol:${n}:${key}:${packId}:${qty}`), productId: p.id, rfqLineId: null, key, name: p.name.ar, packId: pack.id, packLabel: pack.label.ar, baseUnit: p.baseUnit, base: pack.base, qty, price: packPrice(p, pack, qty, null, day(0)), vatBp: p.vatBp, confirmedQty: null, deliveredQty: null, acceptedQty: null, stockItemId: stockItem ? itemByKey.get(key)?.id ?? null : null };
  };
  const FLOW: MarketOrderStatus[] = ["placed", "confirmed", "preparing", "dispatched", "delivered", "received", "invoiced", "paid", "closed"];
  const ACTION: Partial<Record<MarketOrderStatus, [string, MarketEvent["side"]]>> = { confirmed: ["confirm", "supplier"], preparing: ["prepare", "supplier"], dispatched: ["dispatch", "supplier"], delivered: ["deliver", "supplier"], received: ["receive", "restaurant"], invoiced: ["invoice", "supplier"], paid: ["pay", "restaurant"], closed: ["close", "restaurant"] };
  let orderNo = 1040;
  const orders: MarketOrder[] = [];
  const order = (k: string, n: number, status: MarketOrderStatus, hoursAgo: number, lines: MarketOrderLine[], x: Partial<MarketOrder> = {}) => {
    const branchId = x.branchId ?? B;
    const reached: MarketOrderStatus[] = ["rejected", "cancelled", "partially_confirmed"].includes(status) ? ["placed"] : FLOW.slice(0, FLOW.indexOf(status) + 1);
    const step = hoursAgo / Math.max(1, reached.length);
    const events = reached.map((st, i) => ({ at: iso((hoursAgo - i * step) * H), side: (st === "placed" ? "restaurant" : ACTION[st]![1]) as MarketEvent["side"], by: st === "placed" ? "الشيف" : ACTION[st]![1] === "supplier" ? OWNERS[n - 1] : "أمين المخزن", action: st === "placed" ? "place" : ACTION[st]![0] }));
    if (status === "rejected") events.push({ at: iso((hoursAgo - 1) * H), side: "supplier", by: OWNERS[n - 1], action: "reject", note: "الكمية مش متاحة النهارده" } as never);
    if (status === "cancelled") events.push({ at: iso((hoursAgo - 1) * H), side: "restaurant", by: "المدير", action: "cancel", note: "اتلغى الطلب – لقينا تحويل من الفرع التاني" } as never);
    if (status === "partially_confirmed") events.push({ at: iso((hoursAgo - 1) * H), side: "supplier", by: OWNERS[n - 1], action: "partial", note: "متاح جزء من الكمية" } as never);
    const after = (s: MarketOrderStatus) => FLOW.indexOf(status) >= FLOW.indexOf(s) && FLOW.indexOf(status) >= 0;
    const ls = lines.map((l) => ({ ...l, confirmedQty: after("confirmed") || status === "partially_confirmed" ? l.confirmedQty ?? l.qty : null, deliveredQty: after("delivered") ? l.deliveredQty ?? l.confirmedQty ?? l.qty : null, acceptedQty: after("received") ? l.acceptedQty ?? l.deliveredQty ?? l.confirmedQty ?? l.qty : null }));
    const totals = orderTotals(ls);
    const sup = suppliers[n - 1];
    const no = `MK-${++orderNo}`;
    const placedAt = iso(hoursAgo * H);
    const winDay = new Date(Date.parse(placedAt) + 20 * H).toISOString().slice(0, 10);
    const o: MarketOrder = {
      id: id(`order:${k}`), restaurantId: R, createdAt: placedAt, updatedAt: events[events.length - 1].at, number: no, supplierId: sup.id, branchId, restaurantName, branchName: branchName(branchId), point: branchPoint(branchId),
      source: { kind: "cart", rfqId: null, groupId: null }, lines: ls, status, window: { kind: "tomorrow", from: `${winDay}T05:00:00.000Z`, to: `${winDay}T08:00:00.000Z` },
      payment: { terms: sup.credit.offered ? "credit" : "cod", status: "unpaid", paid: 0, dueDate: null, intentId: null }, deliveryMode: "supplier", deliveryRef: null,
      totals: { ...totals, commission: commission(sup.plan, totals.net) },
      grn: after("received") ? { no: `GRN-${orderNo}`, at: events.find((e) => e.action === "receive")!.at, by: "أمين المخزن", locationId: data.storageLocations.find((l) => l.branchId === branchId)?.id ?? "", qcDocId: null, finDocId: null, shortLines: ls.filter((l) => (l.acceptedQty ?? 0) < (l.confirmedQty ?? l.qty)).length } : null,
      invoice: after("invoiced") ? { no: `INV-${sup.slug.slice(0, 3).toUpperCase()}-${orderNo}`, date: events.find((e) => e.action === "invoice")!.at.slice(0, 10), ...invoiceOf(ls), finDocId: null } : null,
      receipts: [], rating: null, events, note: "", approvedBy: null, approval: null, standing: null, escrow: null, ...x,
    };
    if (after("paid")) {
      const amount = o.invoice?.total ?? totals.total;
      o.payment = { ...o.payment, status: "paid", paid: amount };
      o.receipts = [{ no: `RV-${orderNo}`, at: events.find((e) => e.action === "pay")!.at, amount, method: o.payment.terms === "cod" ? "cash" : "bank", entryId: null }];
    }
    if (status === "closed") o.rating = { price: 4, speed: 5, quality: 5, packaging: 4, communication: 5, note: "ممتاز ووصل بدري", at: o.updatedAt };
    orders.push(o);
    return o;
  };
  const invoiceOf = (ls: MarketOrderLine[]) => {
    const t = ls.reduce((a, l) => { const q = l.acceptedQty ?? l.qty; const net = Math.round(q * l.price); return { net: a.net + net, vat: a.vat + Math.round((net * l.vatBp) / 10_000) }; }, { net: 0, vat: 0 });
    return { net: t.net, vat: t.vat, total: t.net + t.vat };
  };
  order("placed", 4, "placed", 1, [lineOf(4, "tomato", "crate", 6), lineOf(4, "cucumber", "kg", 25), lineOf(4, "parsley", "bunch10", 4), lineOf(4, "lemon", "kg", 10)], { window: { kind: "today", from: `${day(0)}T14:00:00.000Z`, to: `${day(0)}T16:00:00.000Z` } });
  order("approval", 2, "placed", 2, [lineOf(2, "beef-steak", "kg", 30), lineOf(2, "lamb", "kg", 20)], { approval: { needed: true, steps: [{ role: "manager", by: null, at: null, decision: "pending" }] }, note: "فوق حد الصرف – مستني موافقة المدير" });
  order("confirmed", 6, "confirmed", 6, [lineOf(6, "milk", "carton12L", 5), lineOf(6, "yogurt", "carton24", 4), lineOf(6, "eggs", "tray30", 6)]);
  order("partial", 1, "partially_confirmed", 5, [{ ...lineOf(1, "chicken-breast", "kg", 40), confirmedQty: 25 }, lineOf(1, "chicken-wings", "kg", 15)]);
  order("rejected", 5, "rejected", 30, [lineOf(5, "mango", "kg", 20), lineOf(5, "strawberry", "kg", 10)], { branchId: MARKET_BRANCH.maadi });
  order("cancelled", 11, "cancelled", 50, [lineOf(11, "cola", "carton24", 10), lineOf(11, "water-small", "carton24", 15)]);
  order("preparing", 3, "preparing", 8, [lineOf(3, "beef-mince", "kg", 25), lineOf(3, "beef-topside", "kg", 15)]);
  order("dispatched", 12, "dispatched", 10, [lineOf(12, "sunflower", "jerry20", 6), lineOf(12, "rice", "sack25", 4), lineOf(12, "pasta", "carton20", 5)], { deliveryMode: "sufra", deliveryRef: null });
  order("delivered", 4, "delivered", 20, [lineOf(4, "potato", "sack25", 4), lineOf(4, "onion", "sack25", 3), lineOf(4, "tomato", "crate", 5)], { branchId: MARKET_BRANCH.maadi });
  const received = order("received", 1, "received", 30, [{ ...lineOf(1, "chicken-whole", "box10", 8), deliveredQty: 8, acceptedQty: 7 }, lineOf(1, "chicken-liver", "kg", 5)]);
  order("invoiced", 9, "invoiced", 70, [lineOf(9, "alu-8389", "carton1000", 3), lineOf(9, "kraft-bags", "carton500", 4), lineOf(9, "cling-film", "roll", 6)]);
  order("paid", 7, "paid", 120, [lineOf(7, "cumin", "kg", 3), lineOf(7, "black-pepper", "kg", 2), lineOf(7, "mixed-spices", "kg", 4), lineOf(7, "rice", "sack25", 2)], { payment: { terms: "cod", status: "unpaid", paid: 0, dueDate: null, intentId: null } });
  const rfqOrder = order("closed", 3, "closed", 9 * 24 - 6, [{ ...lineOf(3, "beef-mince", "kg", 40), price: egp(372), rfqLineId: "m1" }, { ...lineOf(3, "lamb", "kg", 25), price: egp(470), rfqLineId: "m2" }], { source: { kind: "rfq", rfqId: id("rfq:meat-done"), groupId: null } });
  order("closed2", 6, "closed", 14 * 24, [lineOf(6, "butter", "carton10kg", 1), lineOf(6, "cooking-cream", "carton12L", 2), lineOf(6, "roumi", "kg", 6)], { standing: { days: [0, 3], slot: "07:00–11:00", active: true }, source: { kind: "reorder", rfqId: null, groupId: null } });
  order("closed3", 8, "closed", 5 * 24, [lineOf(8, "baladi-bread", "bag100", 6), lineOf(8, "burger-bun", "tray48", 4)]);
  order("closed4", 4, "closed", 21 * 24, [{ ...lineOf(4, "tomato", "crate", 8), price: egp(290) }, lineOf(4, "onion", "sack25", 2), lineOf(4, "cucumber", "kg", 30)], { createdAt: iso(21 * D) });
  rfqs.find((r) => r.id === id("rfq:meat-done"))!.award = { at: iso((9 * 24 - 5) * H), by: "صاحب المطعم", allocation: [{ lineId: "m1", supplierId: S1(3), qty: 40, price: egp(372) }, { lineId: "m2", supplierId: S1(3), qty: 25, price: egp(470) }], orderIds: [rfqOrder.id] };

  /* a dispute: one 10 kg box of chicken arrived warm and was refused at QC */
  const disputes: MarketDispute[] = [
    { id: id("dispute:1"), restaurantId: R, createdAt: received.updatedAt, updatedAt: received.updatedAt, orderId: received.id, supplierId: received.supplierId, kind: "quality", lines: [{ lineId: received.lines[0].id, qty: 1, amount: received.lines[0].price }], note: "كرتونة وصلت حرارتها 9° – اترفضت في الفحص", photos: [], status: "open", returnGoods: true, creditNote: null, resolution: "", events: [{ at: received.updatedAt, side: "restaurant", by: "أمين المخزن", action: "open" }] },
  ];

  /* audit trail */
  const events: MarketEvent[] = [];
  for (const o2 of orders) for (const [i, e] of o2.events.entries()) events.push({ id: id(`ev:${o2.id}:${i}`), createdAt: e.at, updatedAt: e.at, restaurantId: R, supplierId: o2.supplierId, entity: "marketOrders", entityId: o2.id, action: `order.${e.action}`, side: e.side, actor: e.by, data: { number: o2.number } });
  for (const b of bids) events.push({ id: id(`ev:${b.id}`), createdAt: b.submittedAt, updatedAt: b.submittedAt, restaurantId: R, supplierId: b.supplierId, entity: "marketBids", entityId: b.id, action: "bid.submit", side: "supplier", actor: OWNERS[SUPS.findIndex((s) => supplierSeedId(s.n) === b.supplierId)], data: { rfqId: b.rfqId } });
  events.push({ id: id("ev:verify:12"), createdAt: iso(90 * D), updatedAt: iso(90 * D), restaurantId: null, supplierId: S1(12), entity: "marketSuppliers", entityId: S1(12), action: "supplier.verify", side: "platform", actor: "فريق منصة سُفرة", data: {} });

  const settings: MarketSettings = { id: id("settings"), createdAt: created, updatedAt: created, collectionBp: 150, feeVatBp: 1400, featuredWeekly: egp(750), defaultRfqHours: 24, commissionOverrides: {}, values: {} };
  const prefs: MarketPrefs = { id: id("prefs"), restaurantId: R, createdAt: created, updatedAt: created, values: { "rank.wPrice": 40, "fin.autoInvoice": true } };

  data.marketSuppliers = suppliers;
  data.marketSupplierUsers = users;
  data.marketProducts = products;
  data.marketPriceLists = priceLists;
  data.marketRfqs = rfqs;
  data.marketBids = bids;
  data.marketOrders = orders;
  data.marketDisputes = disputes;
  data.marketEvents = events;
  data.marketSettings = [settings];
  data.branchPurchaseRules = rules;
  data.marketPrefs = [prefs];
}

/** demo sign-ins documented in the README */
export const DEMO_SUPPLIER_LOGINS = [
  { email: "wadi-elnil@suppliers.sufra.demo", pin: "1111", role: "owner" },
  { email: "sales@wadi-elnil.demo", pin: "2222", role: "sales" },
  { email: "store@wadi-elnil.demo", pin: "3333", role: "warehouse" },
  { email: "driver@wadi-elnil.demo", pin: "4444", role: "driver" },
  { email: "elwadi-poultry@suppliers.sufra.demo", pin: "1111", role: "owner" },
];
export const MARKET_AREAS = AREAS;

/**
 * What a dish probably contains — allergens, diet, heat and an estimated calorie range — read from its name,
 * description, tags and category. The guest menu carries no allergen columns yet, so this is an *estimate* from the
 * words on the menu (labelled «تقريبي» everywhere it is shown) and the AI waiter is told to say so and to tell the
 * guest to confirm with the staff for a real allergy. Pure, relative imports only (the server bundle uses it too).
 */
import { norm } from "../../../lib/arabic";

export type Allergen = "gluten" | "dairy" | "egg" | "nuts" | "sesame" | "fish" | "shellfish" | "soy";
export type Diet = "veg" | "spicy" | "mild" | "light" | Lacks;
export type Lacks = `no_${Allergen}`;

export const ALLERGENS: Record<Allergen, { ar: string; en: string }> = {
  gluten: { ar: "جلوتين (قمح)", en: "Gluten (wheat)" },
  dairy: { ar: "ألبان", en: "Dairy" },
  egg: { ar: "بيض", en: "Egg" },
  nuts: { ar: "مكسرات", en: "Nuts" },
  sesame: { ar: "سمسم / طحينة", en: "Sesame / tahini" },
  fish: { ar: "سمك", en: "Fish" },
  shellfish: { ar: "جمبري وقشريات", en: "Shellfish" },
  soy: { ar: "صويا", en: "Soy" },
};

/** keyword (normalised, Arabic + English) → allergens it implies */
const RULES: [string[], Allergen[]][] = [
  [["عيش", "خبز", "فينو", "رقاق", "عجين", "مكرونه", "مكرونة", "لسان عصفور", "شعريه", "شعرية", "برغل", "فريك", "سميد", "بسبوسه", "بسبوسة", "كنافه", "كنافة", "فطير", "كريب", "بيتزا", "سمبوسك", "كبيبه", "كبيبة", "فته", "فتة", "فتوش", "بشاميل", "bread", "pasta", "orzo", "vermicelli", "bulgur", "freekeh", "semolina", "pastry", "pizza", "crepe", "kunafa", "basbousa", "macaroni", "fattah", "fattoush", "croquette", "sambousek"], ["gluten"]],
  [["لبن", "بلبن", "باللبن", "جبن", "جبنه", "جبنة", "قشطه", "قشطة", "زبادي", "زبده", "زبدة", "سمنه", "سمنة", "بشاميل", "مهلبيه", "مهلبية", "رز بلبن", "سحلب", "كابتشينو", "نسكافيه", "milk", "cheese", "cream", "yoghurt", "yogurt", "butter", "ghee", "bechamel", "béchamel", "pudding", "sahlab", "cappuccino", "latte"], ["dairy"]],
  [["بيض", "مايونيز", "بشاميل", "egg", "mayo", "bechamel", "béchamel"], ["egg"]],
  [["مكسرات", "لوز", "بندق", "فستق", "عين جمل", "كاجو", "جوز الهند", "nuts", "almond", "hazelnut", "pistachio", "walnut", "cashew", "coconut"], ["nuts"]],
  [["طحينه", "طحينة", "سمسم", "حمص بالطحينه", "بابا غنوج", "tahini", "sesame", "baba ghanoush", "hummus"], ["sesame"]],
  [["سمك", "بوري", "بلطي", "تونه", "تونة", "fish", "tuna", "salmon", "seabass"], ["fish"]],
  [["جمبري", "كاليماري", "استاكوزا", "سبيط", "shrimp", "prawn", "calamari", "lobster", "squid"], ["shellfish"]],
  [["صويا", "soy"], ["soy"]],
];

const MEAT = ["لحم", "لحمه", "لحمة", "ضاني", "بتلو", "كفته", "كفتة", "كباب", "فراخ", "فرخه", "فرخة", "طاووق", "حمام", "ممبار", "موزه", "موزة", "مفروم", "سجق", "كبده", "كبدة", "مرقه", "مرقة", "beef", "lamb", "veal", "chicken", "kofta", "kebab", "pigeon", "sausage", "liver", "broth", "tawook", "meat", "mombar"];
const HOT = ["حار", "حراق", "حرّاق", "شطه", "شطة", "هريسه", "هريسة", "فلفل حار", "spicy", "chili", "chilli", "harissa", "hot sauce"];

export interface DietInfo {
  allergens: Allergen[];
  veg: boolean;
  /** 0 none · 1 can be spicy (option) · 2 spicy by default */
  heat: 0 | 1 | 2;
  /** rough kcal for one portion, or null for water/zero */
  kcal: number | null;
  estimated: true;
}

/** rough kcal per portion by category (Egyptian home-style portions) */
const KCAL_BY_CAT: [string[], number][] = [
  [["مشويات", "grill"], 650],
  [["طواجن", "tagine"], 560],
  [["محاشي", "stuffed", "mahshi"], 420],
  [["سلطات", "salad"], 140],
  [["مقبلات", "starter", "appetizer"], 280],
  [["حلويات", "dessert"], 430],
  [["مشروبات سخنه", "hot drink"], 70],
  [["مشروبات ساقعه", "cold drink", "juice"], 160],
];

export interface DietSource {
  name: { ar: string; en: string };
  description: { ar: string; en: string };
  tags: string[];
  price?: number;
}

const has = (text: string, words: string[]) => words.some((w) => {
  const n = norm(w);
  return n.length > 0 && (` ${text} `.includes(` ${n} `) || (n.length >= 4 && text.includes(n)));
});

export function dietOf(item: DietSource, categoryName = "", optionNames: string[] = []): DietInfo {
  const text = norm([item.name.ar, item.name.en, item.description.ar, item.description.en].join(" "));
  const allergens = new Set<Allergen>();
  for (const [words, al] of RULES) if (has(text, words)) al.forEach((a) => allergens.add(a));
  // explicit "allergen:x" tags from the menu always win
  for (const t of item.tags) if (t.startsWith("allergen:")) allergens.add(t.slice(9) as Allergen);
  const veg = item.tags.includes("veg") || (!has(text, MEAT) && !allergens.has("fish") && !allergens.has("shellfish") && !has(norm(categoryName), ["مشويات", "grill"]));
  const opt = norm(optionNames.join(" "));
  const heat: 0 | 1 | 2 = item.tags.includes("spicy") || has(text, HOT) ? 2 : has(opt, ["حراق", "hot", "شطه", "شطة"]) ? 1 : 0;
  const tagKcal = item.tags.find((t) => t.startsWith("kcal:"));
  let kcal: number | null = tagKcal ? Number(tagKcal.slice(5)) || null : null;
  if (kcal == null) {
    const cat = norm(categoryName);
    const hit = KCAL_BY_CAT.find(([w]) => has(cat, w));
    kcal = hit ? hit[1] : 350;
    if (has(text, ["مياه", "water"])) kcal = 0;
    else if (has(text, ["لشخصين", "for two", "مشكله", "مشكلة", "mixed grill"])) kcal = Math.round(kcal * 1.9);
    else if (has(text, ["شاي", "tea", "ينسون", "anise", "قهوه", "قهوة", "coffee"]) && !allergens.has("dairy")) kcal = 15;
    else if (has(text, ["غازي", "soft drink", "soda"])) kcal = 140;
  }
  return { allergens: [...allergens].sort(), veg, heat, kcal: kcal || null, estimated: true };
}

/** Does a dish satisfy every diet wish? (veg, spicy/mild, light ≤ 450 kcal, no_<allergen>) */
export function fitsDiet(d: DietInfo, wants: readonly Diet[]): boolean {
  return wants.every((w) => {
    if (w === "veg") return d.veg;
    if (w === "spicy") return d.heat > 0;
    if (w === "mild") return d.heat < 2;
    if (w === "light") return d.kcal != null && d.kcal <= 450;
    if (w.startsWith("no_")) return !d.allergens.includes(w.slice(3) as Allergen);
    return true;
  });
}

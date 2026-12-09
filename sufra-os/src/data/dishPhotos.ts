/**
 * Photos for the Sufra demo menu (public/img/dish-*.webp, credits in public/img/credits.json), keyed by the Arabic
 * item name. An item's own `imageUrl` always wins; an item with no photo here falls back to the drawn plate.
 */
const BY_NAME: Record<string, string> = {
  "كفتة مشوية": "kofta",
  "شيش طاووق": "shish-tawook",
  "نص فرخة مشوية": "fried-chicken",
  "كباب ضاني": "kofta",
  "ريش ضاني": "steak",
  "مشويات مشكلة لشخصين": "mixed-grill",
  "ملوخية بالفراخ": "molokhia",
  "مكرونة بالبشاميل": "lasagna",
  "فتة لحمة": "fattah",
  "ورق عنب": "mahshi",
  "محشي مشكل": "mahshi",
  "كرنب محشي": "mahshi",
  "سلطة بلدي": "greek-salad",
  "سلطة طحينة": "hummus",
  "بابا غنوج": "baba-ghanoush",
  "فتوش": "fattoush",
  "سلطة جرجير": "tabbouleh",
  "حمص": "hummus",
  "طعمية": "falafel",
  "بطاطس محمرة": "fries",
  "كبيبة": "kibbeh",
  "شوربة لسان عصفور": "soup",
  "أم علي": "om-ali",
  "كنافة بالقشطة": "kunafa",
  "بسبوسة بالقشطة": "basbousa",
  "شاي": "tea",
  "شاي بلبن": "tea",
  "قهوة تركي": "espresso",
  "نسكافيه": "latte",
  "كابتشينو": "cappuccino",
  "سحلب": "sahlab",
  "ليمون نعناع": "lemonade",
  "عصير مانجا": "fresh-juice",
  "عصير فراولة": "smoothie",
};

const base = () => {
  const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env;
  return env?.BASE_URL ?? "/app/";
};

/** the photo of a demo dish by its Arabic name, or undefined */
export function menuPhoto(nameAr: string): string | undefined {
  const k = BY_NAME[nameAr.trim()];
  return k ? `${base()}img/dish-${k}.webp` : undefined;
}

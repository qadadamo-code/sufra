/**
 * Text-to-speech logic (pure): choose the best browser voice, build what is said for an item / category / order,
 * clean text for speech, chunk long text, and the server-audio cache key. The browser engine lives in ../ui/speech.ts.
 */
import type { Dialect, VoicePreference } from "@/data/voiceTypes";
import { ALLERGENS, dietOf } from "@/modules/guest/waiter/dietary";
import { currencyWord, dialectInfo } from "./dialects";
import { amountWords, qtyWords } from "./numbers";
import type { VoiceItem, VoiceMenu } from "./menuMatch";

/** the parts of SpeechSynthesisVoice we read (so tests can pass plain objects) */
export interface VoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
  voiceURI?: string;
}

const FEMALE = /salma|zeina|hoda|laila|layla|amira|maryam|mariam|hala|nora|noura|female|woman|samantha|zira|aria|jenny|google العربية/i;
const MALE = /shakir|hamed|tarik|maged|naayf|fahed|male|man|daniel|david|guy/i;
/** voices that sound natural in Arabic in the common browsers */
const GOOD = /google|microsoft (salma|shakir|hamed|zariyah|fatima)|maged|tarik|laila|natural|neural|online/i;

/** Score a voice for a dialect; higher is better, ≤ 0 = unusable. */
export function scoreVoice(v: VoiceLike, dialect: Dialect, pref: VoicePreference = "auto", wantedName = ""): number {
  const tags = dialectInfo(dialect).tags;
  const lang = (v.lang || "").replace("_", "-");
  const base = lang.split("-")[0].toLowerCase();
  let s = 0;
  const exact = tags.findIndex((t) => t.toLowerCase() === lang.toLowerCase());
  if (exact >= 0) s += 100 - exact * 30;
  else if (base === tags[0].split("-")[0]) s += 40;
  else return 0;
  if (wantedName && v.name === wantedName) s += 1000;
  if (GOOD.test(v.name)) s += 12;
  if (v.localService) s += 3; // works offline
  if (pref === "female" && FEMALE.test(v.name)) s += 12;
  if (pref === "male" && MALE.test(v.name)) s += 12;
  if (pref === "female" && MALE.test(v.name)) s -= 8;
  if (pref === "male" && FEMALE.test(v.name)) s -= 8;
  if (v.default) s += 1;
  return s;
}

export function pickVoice<V extends VoiceLike>(voices: readonly V[], dialect: Dialect, pref: VoicePreference = "auto", wantedName = ""): V | null {
  let best: V | null = null;
  let bestS = 0;
  for (const v of voices) {
    const s = scoreVoice(v, dialect, pref, wantedName);
    if (s > bestS) {
      best = v;
      bestS = s;
    }
  }
  return best;
}

/** Remove what should not be read aloud: emojis, markdown, URLs, repeated punctuation. */
export function speechText(s: string, maxChars = 600): string {
  const out = (s ?? "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_`#>~|]/g, " ")
    .replace(/\p{Extended_Pictographic}|️|‍/gu, "")
    .replace(/\s*\n+\s*/g, "، ")
    .replace(/([.!?،,؟])\1+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (out.length <= maxChars) return out;
  const cut = out.slice(0, maxChars);
  const stop = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("،"), cut.lastIndexOf("؟"), cut.lastIndexOf("!"), cut.lastIndexOf(","));
  return (stop > maxChars * 0.5 ? cut.slice(0, stop + 1) : cut).trim();
}

/** Split into chunks ≤ max at sentence/comma boundaries (Chrome cuts utterances off after ~15 s). */
export function chunkForSpeech(text: string, max = 220): string[] {
  const t = speechText(text, 100_000);
  if (!t) return [];
  if (t.length <= max) return [t];
  const parts = t.split(/(?<=[.!?؟،,:؛])\s+/);
  const out: string[] = [];
  let cur = "";
  for (const p of parts) {
    if (p.length > max) {
      if (cur) out.push(cur);
      cur = "";
      for (let i = 0; i < p.length; i += max) {
        // break on a space when possible
        let end = Math.min(p.length, i + max);
        const sp = p.lastIndexOf(" ", end);
        if (end < p.length && sp > i + max / 2) end = sp;
        out.push(p.slice(i, end).trim());
        i = end - max;
      }
      continue;
    }
    if ((cur + " " + p).trim().length > max) {
      out.push(cur);
      cur = p;
    } else cur = (cur + " " + p).trim();
  }
  if (cur) out.push(cur);
  return out.filter(Boolean);
}

export interface SpeakOpts {
  dialect: Dialect;
  readPrices?: boolean;
  readDescriptions?: boolean;
  readAllergens?: boolean;
}

const nameIn = (n: { ar: string; en: string }, d: Dialect) => (d === "en" ? n.en || n.ar : n.ar || n.en);

/** "كشري كبير. بـ ٩٥ جنيه. عدس وأرز ومكرونة… ممكن يكون فيه: جلوتين." */
export function speakableItem(item: VoiceItem, currency: string, o: SpeakOpts): string {
  const P = dialectInfo(o.dialect).phrases;
  const parts = [nameIn(item.name, o.dialect) + "."];
  if (!item.available) parts.push(P.soldOut);
  if (o.readPrices !== false) parts.push(P.price(amountWords(item.price, o.dialect), currencyWord(currency, o.dialect)) + ".");
  const desc = nameIn(item.description, o.dialect);
  if (o.readDescriptions !== false && desc) parts.push(desc.endsWith(".") ? desc : desc + ".");
  if (o.readAllergens !== false) {
    const d = dietOf({ name: item.name, description: item.description, tags: item.tags });
    if (d.allergens.length) parts.push(P.allergens(d.allergens.map((a) => ALLERGENS[a][o.dialect === "en" ? "en" : "ar"]).join(o.dialect === "en" ? ", " : "، ")));
  }
  return speechText(parts.join(" "), 2000);
}

export function speakableCategory(menu: VoiceMenu, categoryId: string, o: SpeakOpts): string {
  const cat = menu.categories.find((c) => c.id === categoryId);
  if (!cat) return "";
  const items = menu.items.filter((i) => i.categoryId === categoryId && i.available);
  const P = dialectInfo(o.dialect).phrases;
  const lines = items.map((i) => (o.readPrices !== false ? `${nameIn(i.name, o.dialect)}، ${P.price(amountWords(i.price, o.dialect), currencyWord(menu.currency, o.dialect))}` : nameIn(i.name, o.dialect)));
  return speechText([P.category(nameIn(cat.name, o.dialect), items.length), ...lines.map((l) => l + ".")].join(" "), 100_000);
}

export interface ReadbackLine {
  itemId: string;
  qty: number;
  modifierIds?: string[];
  notes?: string;
}

/** Read the whole order back before confirming (spec 1.12). */
export function orderReadback(lines: ReadbackLine[], menu: VoiceMenu, dialect: Dialect, extra = 0): string {
  const P = dialectInfo(dialect).phrases;
  const known = lines.filter((l) => menu.items.some((i) => i.id === l.itemId) && l.qty > 0);
  if (!known.length) return "";
  let total = extra;
  const said = known.map((l) => {
    const item = menu.items.find((i) => i.id === l.itemId)!;
    const mods = (l.modifierIds ?? []).map((id) => menu.modifiers.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m);
    total += (item.price + mods.reduce((a, m) => a + m.price, 0)) * l.qty;
    const modTxt = mods.length ? ` ${dialect === "en" ? "with" : "مع"} ${mods.map((m) => nameIn(m.name, dialect)).join(dialect === "en" ? ", " : " و")}` : "";
    const note = l.notes?.trim() ? `، ${l.notes.trim()}` : "";
    return `${qtyWords(l.qty, dialect)} ${nameIn(item.name, dialect)}${modTxt}${note}`;
  });
  const count = known.reduce((a, l) => a + l.qty, 0);
  return speechText(`${P.orderIntro(count)} ${said.join(dialect === "en" ? ", " : "، ")}. ${P.total(amountWords(Math.round(total * 100) / 100, dialect), currencyWord(menu.currency, dialect))} ${P.confirmQ}`, 100_000);
}

/** Screen-reader label for an item card (spec 1.11). */
export function ariaForItem(item: VoiceItem, currency: string, lang: "ar" | "en"): string {
  const d = dietOf({ name: item.name, description: item.description, tags: item.tags });
  const name = lang === "en" ? item.name.en || item.name.ar : item.name.ar || item.name.en;
  const price = `${item.price} ${currencyWord(currency, lang === "en" ? "en" : "eg")}`;
  const al = d.allergens.length ? (lang === "en" ? `, may contain ${d.allergens.map((a) => ALLERGENS[a].en).join(", ")}` : `، ممكن يكون فيه ${d.allergens.map((a) => ALLERGENS[a].ar).join("، ")}`) : "";
  const sold = item.available ? "" : lang === "en" ? ", sold out" : "، خلصان";
  return `${name}، ${price}${al}${sold}`;
}

/** djb2 → short hex, stable across runtimes */
export function textHash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Cache key for generated audio: per item + language + dialect + voice + text (a renamed item regenerates). */
export function ttsCacheKey(p: { itemId?: string | null; dialect: Dialect; voice?: string; text: string }): string {
  const lang = dialectInfo(p.dialect).lang;
  const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "x";
  return `${safe(p.itemId ?? "text")}.${lang}.${p.dialect}.${safe(p.voice ?? "default")}.${textHash(p.text)}`;
}

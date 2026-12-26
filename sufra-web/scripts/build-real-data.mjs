// Builds data/restaurants.json from REAL places in data/osm-places.json
// (produced by fetch-osm.mjs) and data/enrichment.json (enrich-media.mjs).
// Egyptian restaurants & cafés plus hotels in Cairo, Giza and Alexandria.
// Real: names, location, area/city, address, cuisine, opening hours, phone,
// website, socials, brand, stars/rooms (hotels), the amenities OSM tags, and —
// from enrichment — Wikimedia Commons photos (with author/licence), logos
// (Wikidata P154 or the site's own icon) and the menu link on the place's site.
// International food chains are dropped (scripts/chains.mjs + brand:wikidata).
// Everything OSM does not hold (price, ratings, menus, photos, offers, reviews,
// busy hours, delivery terms, moods...) is deterministic SAMPLE data made with
// the gen-data.mjs helpers and flagged in `sample`.
//
// Restaurant data © OpenStreetMap contributors, ODbL 1.0. The output is a
// derived database: keep the attribution and share it under ODbL (README.md).
//
// Usage: node scripts/build-real-data.mjs [--max=400] [--maxHotels=90]
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { chainOf, hostOf, SOCIAL_HOST, AGGREGATOR_HOST } from './chains.mjs'
import {
  AREAS, CUISINES, MOODS_BY_CUISINE, AMENITY_ODDS, REVIEW_POOL, REVIEWERS, HOURS, DESC,
  VENUE_VARIANTS, GENERIC_VENUE, SCENIC, EXTERIOR,
  setSeed, rnd, pick, between, int, chance, shuffle, round5, slugify, popularTimes, makeMenu, makeOffer,
} from './gen-data.mjs'

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]))
const MAX = Number(args.max ?? 400) // restaurants + cafés
const MAX_HOTELS = Number(args.maxHotels ?? 90)
const PER_AREA_CAP = Number(args.perArea ?? 32)
const PER_AREA_HOTELS = Number(args.perAreaHotels ?? 10)
const PER_NAME_CAP = 3 // branches of one chain kept overall

// Extra food districts fetched by fetch-osm.mjs (beyond the original 12).
const EXTRA_AREAS = [
  { id: 'manial', ar: 'المنيل', en: 'El Manial', lat: 30.0205, lng: 31.2264, city: 'cairo' },
  { id: 'mokattam', ar: 'المقطم', en: 'Mokattam', lat: 30.0175, lng: 31.3045, city: 'cairo' },
  { id: 'sheraton', ar: 'مساكن شيراتون', en: 'Sheraton Heliopolis', lat: 30.1005, lng: 31.3745, city: 'cairo' },
  // Giza
  { id: 'haram', ar: 'الهرم والأهرامات', en: 'Haram & Pyramids', lat: 29.9885, lng: 31.158, city: 'giza' },
  { id: 'giza-nile', ar: 'كورنيش الجيزة', en: 'Giza Corniche', lat: 30.0165, lng: 31.2125, city: 'giza' },
  // Alexandria (west → east)
  { id: 'anfoushi', ar: 'الأنفوشي وبحري', en: 'Anfoushi & Bahary', lat: 31.2085, lng: 29.8815, city: 'alex' },
  { id: 'mansheya', ar: 'محطة الرمل والمنشية', en: 'Raml Station & Mansheya', lat: 31.199, lng: 29.9, city: 'alex' },
  { id: 'sporting', ar: 'سبورتنج والإبراهيمية', en: 'Sporting & Ibrahimia', lat: 31.212, lng: 29.925, city: 'alex' },
  { id: 'smouha', ar: 'سموحة', en: 'Smouha', lat: 31.2085, lng: 29.946, city: 'alex' },
  { id: 'stanley', ar: 'ستانلي', en: 'Stanley', lat: 31.2335, lng: 29.947, city: 'alex' },
  { id: 'gleem', ar: 'جليم', en: 'Gleem', lat: 31.2415, lng: 29.962, city: 'alex' },
  { id: 'san-stefano', ar: 'سان ستيفانو', en: 'San Stefano', lat: 31.2465, lng: 29.976, city: 'alex' },
  { id: 'sidi-bishr', ar: 'سيدي بشر', en: 'Sidi Bishr', lat: 31.257, lng: 29.992, city: 'alex' },
  { id: 'miami', ar: 'ميامي', en: 'Miami', lat: 31.265, lng: 30.008, city: 'alex' },
  { id: 'montaza', ar: 'المنتزه', en: 'Montaza', lat: 31.281, lng: 30.022, city: 'alex' },
]
// Dokki, Mohandessin, Sheikh Zayed and 6th of October are in Giza governorate.
const CITY_OF = { dokki: 'giza', mohandessin: 'giza', zayed: 'giza', october: 'giza' }
const ALL_AREAS = [...AREAS.map(({ streets, ...a }) => ({ ...a, city: CITY_OF[a.id] ?? 'cairo' })), ...EXTRA_AREAS]
export const CITIES = [
  { id: 'cairo', ar: 'القاهرة', en: 'Cairo', lat: 30.0444, lng: 31.2357, home: 'downtown' },
  { id: 'giza', ar: 'الجيزة', en: 'Giza', lat: 30.0131, lng: 31.2089, home: 'dokki' },
  { id: 'alex', ar: 'الإسكندرية', en: 'Alexandria', lat: 31.2001, lng: 29.9187, home: 'mansheya' },
]
const HOTEL_CUISINE = { ar: 'فنادق وإقامة', en: 'Hotels & stays', group: 'stay' }

// ---------------------------------------------------------------- helpers
export const AR = /[؀-ۿ]/
export const LAT = /[A-Za-z]/
const stripPhones = (s) => s.replace(/\+?\d[\d\s-]{6,}\d/g, ' ')
export const clean = (s) => (s ?? '').replace(/\s*;\s*/g, ' · ').replace(/\s+/g, ' ').trim()
const toRad = (d) => (d * Math.PI) / 180
export function km(a, b) {
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}
function hash(str) {
  let h = 2166136261
  for (const c of str) h = Math.imul(h ^ c.codePointAt(0), 16777619)
  return h >>> 0
}
export const normName = (s) => clean(s).toLowerCase()
  .replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/^(the|مطعم|كافيه|كافية|كافي|cafe|café|restaurant)\s+/, '')
  .replace(/\b(restaurant|cafe|café|coffee|branch)\b/g, '').replace(/[^\p{L}\p{N}]+/gu, '')

// Well-known brands only: Latin ↔ Arabic spellings used on their own Egyptian signage.
const BRANDS = [
  ['KFC', 'كنتاكي'], ["McDonald's", 'ماكدونالدز'], ['Starbucks', 'ستاربكس'], ['Costa Coffee', 'كوستا كافيه'],
  ['Cilantro', 'سيلانترو'], ['Pizza Hut', 'بيتزا هت'], ["Hardee's", 'هارديز'], ['Burger King', 'برجر كينج'],
  ["Papa John's", 'بابا جونز'], ["Domino's Pizza", 'دومينوز بيتزا'], ['Buffalo Burger', 'بافلو برجر'],
  ['Cook Door', 'كوك دور'], ["Mo'men", 'مؤمن'], ['Abou Tarek', 'أبو طارق'], ['Gad', 'جاد'], ['Felfela', 'فلفلة'],
  ['Zooba', 'زووبا'], ['Koshary El Tahrir', 'كشري التحرير'], ['Dunkin', 'دانكن'], ['Cinnabon', 'سينابون'],
  ['Cinnabon', 'سينابون'], ['Subway', 'صب واي'], ['Little Caesars', 'ليتل سيزرز'], ['Chili\'s', 'تشيليز'],
  ['TBS', 'تي بي إس'], ['Tseppas', 'تسيباس'], ['Mandarine Koueider', 'ماندرين قويدر'], ['El Abd', 'العبد'],
  ['Mince', 'مينس'], ['Willy\'s Kitchen', 'ويليز كيتشن'], ['Bazooka', 'بازوكا'], ['Gad', 'جاد'],
  ['Tabali', 'طبالي'], ['Sale Sucre', 'سالي سكر'], ['Caribou Coffee', 'كاريبو كوفي'], ['Tim Hortons', 'تيم هورتنز'],
  ['Crave', 'كريف'], ['Sushi Bay', 'سوشي باي'], ['Hamza', 'حمزة'], ['On the Run', 'أون ذا رن'],
]
const brandByLatin = new Map(BRANDS.map(([en, ar]) => [normName(en), { en, ar }]))
const brandByArabic = new Map(BRANDS.map(([en, ar]) => [normName(ar), { en, ar }]))

/** Pick ar/en names without inventing translations. */
export function names(t) {
  const n = clean(t.name), nAr = clean(t['name:ar']), nEn = clean(t['name:en'])
  let ar = nAr || (AR.test(n) ? n : '')
  let en = nEn || (LAT.test(n) && !AR.test(n) ? n : '')
  // "مطعم كايرو كيتشن Cairo Kitchen" → split a bilingual name tag
  if (n && AR.test(n) && LAT.test(n)) {
    const arPart = clean(n.replace(/[A-Za-z0-9'’&.\-]+/g, ' ').replace(/[|/\-–]+/g, ' '))
    const enPart = clean(n.replace(/[؀-ۿ]+/g, ' ').replace(/^[\s|/\-–]+|[\s|/\-–]+$/g, ''))
    if (!ar && arPart.length > 1) ar = arPart
    if (!en && enPart.length > 1 && LAT.test(enPart)) en = enPart
  }
  // well-known brands: transliterate the missing language only when certain
  const br = clean(t.brand)
  if (!ar) ar = clean(t['brand:ar']) || brandByLatin.get(normName(en || br))?.ar || ''
  if (!en) en = clean(t['brand:en']) || brandByArabic.get(normName(ar))?.en || ''
  // otherwise keep the original in both languages
  ar ||= en || n || br
  en ||= ar || n || br
  return { ar, en }
}

// ---------------------------------------------------------------- cuisine
export const CUISINE_MAP = {
  egyptian: 'egyptian', koshry: 'egyptian', african: 'egyptian', sudanese: 'egyptian', 'وجبات_سريعه': 'burger', swiss: 'italian', pretzel: 'bakery', koshari: 'egyptian', koshary: 'egyptian', falafel: 'egyptian', foul: 'egyptian', ful: 'egyptian', feteer: 'egyptian', regional: 'egyptian', local: 'egyptian', arab: 'egyptian', arabic: 'egyptian', oriental: 'egyptian', 'middle_eastern': 'levant', fatayer: 'egyptian', liver: 'egyptian', hawawshi: 'egyptian', breakfast: 'egyptian', sandwich: 'egyptian', fuul: 'egyptian',
  lebanese: 'levant', syrian: 'levant', levantine: 'levant', shawarma: 'levant', shawerma: 'levant', palestinian: 'levant', jordanian: 'levant', turkish: 'grill', manakish: 'levant', mediterranean: 'levant', greek: 'levant',
  saudi: 'gulf', yemeni: 'gulf', mandi: 'gulf', gulf: 'gulf', kuwaiti: 'gulf', emirati: 'gulf',
  italian: 'italian', pizza: 'italian', pasta: 'italian', french: 'italian', european: 'italian', international: 'italian', steak_house: 'grill',
  burger: 'burger', american: 'burger', chicken: 'burger', fried_chicken: 'burger', hot_dog: 'burger', fast_food: 'burger', wings: 'burger', 'tex-mex': 'mexican',
  sushi: 'asian', japanese: 'asian', chinese: 'asian', thai: 'asian', asian: 'asian', korean: 'asian', vietnamese: 'asian', ramen: 'asian', noodle: 'asian', noodles: 'asian', 'dim_sum': 'asian',
  indian: 'indian', pakistani: 'indian', curry: 'indian',
  mexican: 'mexican', burrito: 'mexican', tacos: 'mexican', latin_american: 'mexican',
  kebab: 'grill', grill: 'grill', barbecue: 'grill', bbq: 'grill', meat: 'grill', kofta: 'grill',
  seafood: 'seafood', fish: 'seafood', fish_and_chips: 'seafood',
  coffee_shop: 'cafe', coffee: 'cafe', cafe: 'cafe', tea: 'cafe', juice: 'healthy', bubble_tea: 'cafe', breakfast_cafe: 'cafe',
  ice_cream: 'dessert', dessert: 'dessert', desserts: 'dessert', cake: 'dessert', 'جميع_انواع_الجاتوه_السريع_والترت': 'dessert', gateau: 'dessert', crepe: 'dessert', waffle: 'dessert', donut: 'dessert', chocolate: 'dessert', frozen_yogurt: 'dessert', pastry: 'bakery', oriental_sweets: 'dessert', sweets: 'dessert', konafa: 'dessert', kunafa: 'dessert',
  bakery: 'bakery', bagel: 'bakery', bread: 'bakery', sandwich_bakery: 'bakery',
  healthy: 'healthy', salad: 'healthy', vegan: 'healthy', vegetarian: 'healthy', organic: 'healthy', smoothie: 'healthy',
  shisha: 'shisha', hookah: 'shisha',
}
export const NAME_RULES = [
  [/كشر[يى]|koshar|koshary|كبده|كبدة|فول|طعمي|فلافل|falafel|ful\b|حواوشي|فطاطري|فطير|feteer|mahshi|محشي/i, 'egyptian'],
  [/شاورم|شاورمه|shawarm|shawerm|سوري|شامي|لبنان|lebnan|leban|beirut|بيروت|damas|دمشق|halab|حلب/i, 'levant'],
  [/مندي|كبسة|mandi|kabsa|حضرموت|hadramout|يمني|اليمن|yemen/i, 'gulf'],
  [/مشوي|حاتي|كباب|كفتة|kebab|kabab|grill|kofta|hati|جريل/i, 'grill'],
  [/pizza|بيتزا|pasta|باستا|ital|trattoria|osteria|pizzeria/i, 'italian'],
  [/burger|برجر|برغر|fried chicken|chicken|تشيكن|فرايد|wings|hot ?dog|kfc|kentucky|كنتاكي|فراخ|ferakh|hardee|mcdonald|cook ?door|mo'?men/i, 'burger'],
  [/sushi|سوشي|ramen|wok|asian|chinese|صيني|thai|japan|noodle|نودلز|korean|كوري|sabai|بانكوك|bangkok/i, 'asian'],
  [/india|هندي|curry|كاري|tandoor|biryani|برياني/i, 'indian'],
  [/mexic|taco|تاكو|burrito|بوريتو/i, 'mexican'],
  [/fish|سمك|أسماك|اسماك|seafood|بحري|جمبري|shrimp|crab|كابوريا/i, 'seafood'],
  [/ice ?cream|gelato|جيلاتو|آيس|ايس كريم|حلواني|حلويات|sweets|dessert|كنافة|كنافه|waffle|وافل|crepe|كريب|cake|كيك|donut|دونات|chocolat|شوكولا|بسبوسة|sobhy|el abd|العبد|koueider|قويدر/i, 'dessert'],
  [/bakery|bakehouse|boulangerie|patisserie|pâtisserie|مخبز|فرن|bread|croissant|كرواسون|bagel/i, 'bakery'],
  [/salad|سلطة|healthy|صحي|juice|عصير|smoothie|vegan|green|organic/i, 'healthy'],
  [/coffee|كافيه|كافي|cafe|café|espresso|roast|brew|starbucks|costa|cilantro|tea\b/i, 'cafe'],
  [/قهوة|قهوه|مقهى|مقهي|ahwa|shisha|شيشة|شيشه|hookah|نرجيلة/i, 'shisha'],
]
export function cuisineOf(t, nm) {
  for (const raw of (t.cuisine ?? '').toLowerCase().split(/[;,]/).map((s) => s.trim().replace(/\s+/g, '_'))) {
    if (raw && CUISINE_MAP[raw]) return { cuisine: CUISINE_MAP[raw], from: 'osm' }
  }
  if (t.amenity === 'ice_cream') return { cuisine: 'dessert', from: 'osm' }
  if (t.shop === 'pastry') return { cuisine: 'dessert', from: 'osm' }
  if (t.shop === 'bakery') return { cuisine: 'bakery', from: 'osm' }
  const text = `${nm.en} ${nm.ar} ${t.brand ?? ''}`
  for (const [re, c] of NAME_RULES) if (re.test(text)) {
    // an "ahwa" tagged restaurant is still a restaurant; keep shisha only for cafés
    if (c === 'shisha' && t.amenity !== 'cafe') continue
    return { cuisine: c, from: 'name' }
  }
  if (t.amenity === 'cafe') return { cuisine: 'cafe', from: 'type' }
  return { cuisine: 'egyptian', from: 'default' }
}

// ---------------------------------------------------------------- opening_hours
const DAYS = { Su: 0, Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6 }
const t2m = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m }
function parseDays(sel) {
  const out = new Set()
  for (const part of sel.split(',')) {
    const p = part.trim()
    if (p === 'PH' || p === 'SH') continue
    const m = p.match(/^(Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*-\s*(Mo|Tu|We|Th|Fr|Sa|Su))?$/)
    if (!m) return null
    const a = DAYS[m[1]], b = m[2] ? DAYS[m[2]] : a
    for (let d = a; ; d = (d + 1) % 7) { out.add(d); if (d === b) break }
  }
  return out
}
function parseTimes(sel) {
  let open = Infinity, close = -Infinity
  for (const part of sel.split(',')) {
    const m = part.trim().match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\+?$/)
    if (!m) return null
    const o = t2m(m[1])
    let c = t2m(m[2])
    if (c <= o) c += 1440
    if (o >= 1440 || c > 2880) return null
    open = Math.min(open, o)
    close = Math.max(close, c)
  }
  return open < close ? [open, close] : null
}
/** Lenient fallback for the frequent non-standard "11:00Am - 3:00Am" / "9am:2am" values (every day). */
function parseAmPm(raw) {
  const m = raw.trim().match(/^(\d{1,2})(?::(\d{2})?)?\s*([ap])\.?m\.?\s*[-_:–to ]+\s*(\d{1,2})(?::(\d{2})?)?\s*([ap])\.?m?\.?[,.]?$/i)
  if (!m) return null
  const toMin = (h, mm, ap) => ((+h % 12) + (ap.toLowerCase() === 'p' ? 12 : 0)) * 60 + (+mm || 0)
  let o = toMin(m[1], m[2], m[3])
  // "12:00Am - 3:00Am" is colloquial for noon → 3 AM
  if (o === 0 && toMin(m[4], m[5], m[6]) <= 360) o = 720
  let c = toMin(m[4], m[5], m[6])
  if (c <= o) c += 1440
  return Array.from({ length: 7 }, () => [o, c])
}

/**
 * Parses the common OSM opening_hours forms into hours[7] (0 = Sunday) or null.
 * Supports 24/7, day lists/ranges (incl. wrap-around Sa-Th), several time
 * spans per day (merged to first-open..last-close), close after midnight,
 * `off`/`closed`, and rules separated by ";" or ", " (later rules win).
 */
export function parseOpeningHours(raw) {
  if (!raw) return null
  const ampm = parseAmPm(raw)
  if (ampm) return ampm
  let s = raw.trim().replace(/\s+/g, ' ').replace(/–/g, '-').replace(/\b24:00\b/g, '24:00')
  if (s === '24/7' || /^Mo-Su 00:00-24:00$/.test(s)) return Array.from({ length: 7 }, () => [0, 1440])
  const hours = Array.from({ length: 7 }, () => null)
  // split into rules; a ", " followed by a weekday starts a new rule too
  const rules = s.split(/\s*;\s*|(?<=\d|off|closed),\s*(?=(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)\b)/).filter(Boolean)
  let any = false
  for (let r of rules) {
    r = r.trim().replace(/"[^"]*"/g, '').trim()
    if (!r) continue
    if (r === '24/7') { for (let d = 0; d < 7; d++) hours[d] = [0, 1440]; any = true; continue }
    const m = r.match(/^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)(?:\s*-\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))?\s*,?\s*)+)?\s*(.*)$/)
    if (!m) return null
    const daySel = m[1]?.trim().replace(/,$/, '')
    const rest = (m[2] ?? '').trim()
    const days = daySel ? parseDays(daySel) : new Set([0, 1, 2, 3, 4, 5, 6])
    if (!days) return null
    if (daySel && days.size === 0) continue // PH-only rule
    if (/^(off|closed)$/i.test(rest)) { for (const d of days) hours[d] = [0, 0]; any = true; continue }
    const times = rest === '' || rest === 'open' ? null : parseTimes(rest)
    if (!times) return null
    for (const d of days) hours[d] = times
    any = true
  }
  if (!any) return null
  return hours.map((h) => h ?? [0, 0])
}

// ---------------------------------------------------------------- misc tag helpers
export const first = (v) => clean((v ?? '').split(';')[0])
export function phoneOf(t) {
  const p = first(t.phone || t['contact:phone'] || t['contact:mobile'] || t['phone:mobile']).split(/[,/]|\s(?=\+)/)[0]
  return p.replace(/[^\d+ ]/g, '').replace(/\s+/g, ' ').trim()
}
const normUrl = (v) => {
  let w = first(v)
  if (!w) return null
  if (/^@/.test(w)) return null
  if (!/^https?:\/\//i.test(w)) w = `https://${w}`
  try { return new URL(w).href } catch { return null }
}
/**
 * The place's own website (never a social or aggregator URL) and its social links.
 * Sources: OSM website / contact:website / url, then Wikidata P856 (via enrichment).
 */
export function websitesOf(t, e = {}) {
  const socials = {}
  let website = null
  for (const raw of [t.website, t['contact:website'], t.url, e.wdWebsite]) {
    const u = normUrl(raw)
    if (!u) continue
    const h = hostOf(u)
    if (SOCIAL_HOST.test(h)) {
      const k = /facebook|fb\./.test(h) ? 'facebook' : /instagr/.test(h) ? 'instagram' : /tiktok/.test(h) ? 'tiktok' : /twitter|^x\.com/.test(h) ? 'twitter' : null
      if (k && !socials[k]) socials[k] = u
      continue
    }
    if (AGGREGATOR_HOST.test(h)) continue
    website ||= u
  }
  const fb = first(t['contact:facebook'] || t.facebook)
  if (fb && !socials.facebook) socials.facebook = /^https?:/i.test(fb) ? fb : /facebook\.com/i.test(fb) ? `https://${fb.replace(/^\/+/, '')}` : `https://www.facebook.com/${fb.replace(/^@/, '')}`
  const ig = first(t['contact:instagram'] || t.instagram)
  if (ig && !socials.instagram) {
    const m = ig.match(/instagram\.com\/([A-Za-z0-9_.]+)/i) || ig.match(/^@?([A-Za-z0-9_.]+)$/)
    if (m) socials.instagram = `https://www.instagram.com/${m[1].replace(/\.$/, '')}`
  }
  const tw = first(t['contact:twitter'])
  if (tw && !socials.twitter) { const m = tw.match(/(?:twitter|x)\.com\/([A-Za-z0-9_]+)/i) || tw.match(/^@?([A-Za-z0-9_]+)$/); if (m) socials.twitter = `https://x.com/${m[1]}` }
  const tt = first(t['contact:tiktok'])
  if (tt && !socials.tiktok) { const m = tt.match(/tiktok\.com\/@?([A-Za-z0-9_.]+)/i) || tt.match(/^@?([A-Za-z0-9_.]+)$/); if (m) socials.tiktok = `https://www.tiktok.com/@${m[1]}` }
  for (const [k, v] of Object.entries(socials)) if (!/^https:\/\/[^\s]+$/.test(v)) delete socials[k]
  return { website, socials }
}
export function instagramOf(t, socials = {}) {
  const v = socials.instagram || first(t['contact:instagram'])
  if (!v) return ''
  const m = v.match(/instagram\.com\/([A-Za-z0-9_.]+)/i) || v.match(/^@?([A-Za-z0-9_.]+)$/)
  return m ? `@${m[1].replace(/\.$/, '')}` : ''
}
export const YES = (v) => v && /^(yes|wlan|wifi|free|customers|only|designated|limited)$/i.test(v.split(';')[0])
export const NO = (v) => v && /^no$/i.test(v)

// nearest named street (from the street points fetch-osm.mjs collected)
function streetIndex(points) {
  const grid = new Map()
  const key = (lat, lng) => `${Math.floor(lat * 500)}:${Math.floor(lng * 500)}`
  for (const p of points) {
    const k = key(p[0], p[1])
    if (!grid.has(k)) grid.set(k, [])
    grid.get(k).push(p)
  }
  return (lat, lng, maxKm = 0.08) => {
    let best = null, bd = maxKm
    const cy = Math.floor(lat * 500), cx = Math.floor(lng * 500)
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
      for (const p of grid.get(`${cy + dy}:${cx + dx}`) ?? []) {
        const d = km({ lat, lng }, { lat: p[0], lng: p[1] })
        if (d < bd) { bd = d; best = p }
      }
    if (!best) return null
    const [, , name, ar, en] = best
    return { ar: ar || (AR.test(name ?? '') ? name : null), en: en || (name && !AR.test(name) ? name : null), any: name || ar || en }
  }
}

function addressOf(t, area, near) {
  const hn = clean(t['addr:housenumber']).slice(0, 12)
  const [st, stAr, stEn] = ['addr:street', 'addr:street:ar', 'addr:street:en'].map((k) => clean(stripPhones(t[k] ?? '')))
  let ar = stAr || (AR.test(st) ? st : '')
  let en = stEn || (st && !AR.test(st) ? st : '')
  let source = st || stAr || stEn ? 'osm' : null
  if (source && (!ar || !en)) {
    // the other language only when the nearest mapped street carries the same name
    const s = near(+t.__lat, +t.__lng, 0.15)
    if (s && [s.any, s.ar, s.en].includes(ar || en)) { ar ||= s.ar ?? ''; en ||= s.en ?? '' }
  }
  const full = clean(t['addr:full'])
  if (!source && full) { ar = AR.test(full) ? full : ''; en = !AR.test(full) ? full : ''; source = 'osm' }
  if (!source) {
    const s = near(+t.__lat, +t.__lng)
    if (s) { ar = s.ar ?? ''; en = s.en ?? ''; if (!ar && !en) ar = en = s.any; source = 'nearest-street' }
  }
  ar ||= en
  en ||= ar
  if (!source) return { addressAr: area.ar, addressEn: area.en, addressSource: 'area' }
  const numAr = hn ? `${hn} ` : '', numEn = hn ? `${hn} ` : ''
  return {
    addressAr: `${numAr}${ar}، ${area.ar}`,
    addressEn: `${numEn}${en}, ${area.en}`,
    addressSource: source,
  }
}

export function asciiSlug(s) {
  const map = { ا: 'a', أ: 'a', إ: 'e', آ: 'a', ب: 'b', ت: 't', ث: 'th', ج: 'g', ح: 'h', خ: 'kh', د: 'd', ذ: 'z', ر: 'r', ز: 'z', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 'z', ع: 'a', غ: 'gh', ف: 'f', ق: 'k', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', ة: 'a', و: 'w', ي: 'y', ى: 'a', ئ: 'e', ء: '', ؤ: 'o' }
  const latin = s.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[؀-ۿ]/g, (c) => map[c] ?? '')
  return slugify(latin)
}

// ---------------------------------------------------------------- price levels (sample)
const LEVELS = { cafe: [2, 3], egyptian: [1, 2], levant: [2, 3], grill: [2, 3], italian: [2, 4], burger: [2, 2], asian: [3, 4], seafood: [2, 4], dessert: [1, 2], bakery: [1, 2], healthy: [2, 3], gulf: [2, 3], shisha: [1, 2], indian: [2, 3], mexican: [2, 3] }

// ---------------------------------------------------------------- main
export const CLOSED = /\b(closed|disused|abandoned|permanently)\b|مغلق|مقفول|اتقفل/i
export const NON_FOOD = /^(food court|قاعة الطعام)$|playstation|بلاي ستيشن|\b(supermarket|market|pharmacy|kiosk|grocery|butcher|hotel|club|bank|atm|school|mosque|church|office|company)\b|سوبر ?ماركت|صيدلية|بقالة|جزارة|كشك/i
const NON_HOTEL = /\b(apartment|apartments|flat|furnished|residence club|real estate|clinic|hospital|sweets|cafe|café|restaurant|pastry)\b|شقق مفروشة|شقة|حلويات|مطعم|كافيه/i
// personal/vague names some mappers put on tourism=* points
const JUNK_STAY = /^(home|work|hotel|house|my home|المنزل|الشغل|البيت|منزل.*|فندق)$|'s home$/i
const STAY_WORD = /hostel|hotel|inn\b|house|villa|lodge|suites|resort|pension|b&b|bed and breakfast|فندق|هوستل|نزل|بنسيون|استراحة|فيلا/i
export const FOOD_COURT = /^(food court|قاعة الطعام|فود كورت)$/i
const STAY = new Set(['hotel', 'guest_house', 'hostel'])
// default/platform favicons that are not the place's logo
const GENERIC_ICON = /pfavico\.ico|pwa-app\/logo-default|gotoeat\.net\/public\/media|wordpress\.com\/i\/webclip|\/wix-logo|squarespace-cdn\.com\/universal\/default-favicon/i


// Everything below runs only when this file is executed (build-egypt.mjs imports the helpers above).
function main() {
const src = JSON.parse(readFileSync('data/osm-places.json', 'utf8'))
const enr = existsSync('data/enrichment.json') ? JSON.parse(readFileSync('data/enrichment.json', 'utf8')) : { places: {}, brands: {} }
const near = streetIndex(src.streets)
const dropped = { nameless: 0, closed: 0, nonFood: 0, outside: 0, duplicate: 0, chain: 0, chainCap: 0, areaCap: 0, total: 0 }
const droppedChains = {}

const brandForeign = (t) => {
  for (const q of [t['brand:wikidata'], t['operator:wikidata']].filter(Boolean).flatMap((v) => v.split(';').map((x) => x.trim()))) {
    const b = enr.brands?.[q]
    if (b?.foreign) return b.label
  }
  return null
}

let cands = []
for (const p of src.places) {
  const t = p.tags
  const hotel = STAY.has(t.tourism)
  if (!(t.name || t['name:ar'] || t['name:en'] || t.brand)) { dropped.nameless++; continue }
  if (Object.keys(t).some((k) => /^(disused|was|abandoned|demolished|closed)(:|$)/.test(k)) || CLOSED.test(`${t.name ?? ''} ${t['name:en'] ?? ''}`) || t.opening_hours === 'closed' || t.opening_hours === 'off') { dropped.closed++; continue }
  const nm = names(t)
  if (!hotel && [nm.en, nm.ar].some((x) => NON_FOOD.test(x)) && !t.cuisine) { dropped.nonFood++; continue }
  if (!hotel && [nm.en, nm.ar].some((x) => FOOD_COURT.test(x))) { dropped.nonFood++; continue }
  if (hotel && (NON_HOTEL.test(`${nm.en} ${nm.ar}`) || JUNK_STAY.test(nm.en) || JUNK_STAY.test(nm.ar) || (!STAY_WORD.test(`${nm.en} ${nm.ar}`) && (t.tourism !== 'hotel' || !(t.stars || t.website || t['contact:website'] || t.phone || t['contact:phone'] || t.wikidata))))) { dropped.nonFood++; continue }
  if (nm.ar.length < 2 || /^\d+$/.test(nm.en)) { dropped.nameless++; continue }
  if (!hotel) {
    // Egyptian places only: international food/coffee chains are out (hotels may be international chains)
    const chain = chainOf(nm.en, nm.ar, t.name, t.brand, t['brand:en'], t['name:en']) ?? brandForeign(t)
    if (chain) { dropped.chain++; droppedChains[chain] = (droppedChains[chain] ?? 0) + 1; continue }
  }
  const pos = { lat: p.lat, lng: p.lng }
  // area = nearest centre among the fetch boxes containing the point (so e.g. Cairo
  // Festival City stays in New Cairo although Nasr City's centre is closer), else nearest overall
  const inside = new Set(src.boxes.filter(([, a, b, c, d]) => p.lng >= a && p.lng <= c && p.lat >= b && p.lat <= d).map(([id]) => id.replace(/-[nsew]$/, '')))
  const pool = ALL_AREAS.some((a) => inside.has(a.id)) ? ALL_AREAS.filter((a) => inside.has(a.id)) : ALL_AREAS
  let area = pool[0], best = Infinity
  for (const a of pool) { const d = km(pos, a); if (d < best) { best = d; area = a } }
  if (best > 9) { dropped.outside++; continue }
  const e = enr.places?.[`${p.type}/${p.id}`] ?? {}
  const hasAddr = Boolean(t['addr:street'] || t['addr:full'] || t['addr:housenumber'])
  const phone = phoneOf(t), web = websitesOf(t, e)
  const realCount = [t.cuisine, t.opening_hours, phone, web.website, hasAddr].filter(Boolean).length
  const media = (e.photos?.length ? 2 : 0) + (e.logo && !GENERIC_ICON.test(e.logo.url) ? 1 : 0) + (e.menu ? 1 : 0)
  const score = realCount * 2 + media + (t['name:ar'] && t['name:en'] ? 1.5 : 0) + (t.brand ? 0.5 : 0) + (t.amenity === 'restaurant' || t.amenity === 'cafe' ? 0.5 : 0) + Object.keys(t).length * 0.05 +
    (hotel ? (t.tourism === 'hotel' ? 2 : 0) + (t.stars ? 1.5 : 0) + (t.wikidata ? 1 : 0) : 0)
  // chain key for the branch cap: brand, else the name before " - Branch"
  const chainKey = normName(t['brand:en'] || t.brand || '') || normName(nm.en.split(/\s[-–|(]\s?/)[0]) || normName(nm.ar)
  cands.push({ p, t, e, nm, area, hotel, dist: best, phone, ...web, hasAddr, realCount, score, key: normName(nm.en) || normName(nm.ar), keyAr: normName(nm.ar), chainKey })
}

// duplicates: same name within 150 m (node + building way, or double-mapped)
cands.sort((a, b) => b.score - a.score)
const kept = []
for (const c of cands) {
  if (kept.some((k) => k.hotel === c.hotel && (k.key === c.key || k.keyAr === c.keyAr) && km(k.p, c.p) < 0.15)) { dropped.duplicate++; continue }
  kept.push(c)
}
cands = kept

// quality-first selection with per-area and per-chain caps (food and hotels separately)
function select(list, max, perAreaCap) {
  const perArea = {}, perName = {}, perNameArea = {}
  const out = []
  for (const c of list) {
    if (out.length >= max) break
    const nk = c.chainKey, nak = `${nk}|${c.area.id}`
    if ((perName[nk] ?? 0) >= PER_NAME_CAP || perNameArea[nak]) { dropped.chainCap++; continue }
    if ((perArea[c.area.id] ?? 0) >= perAreaCap) { dropped.areaCap++; continue }
    perName[nk] = (perName[nk] ?? 0) + 1
    perNameArea[nak] = 1
    perArea[c.area.id] = (perArea[c.area.id] ?? 0) + 1
    out.push(c)
  }
  return out
}
const chosen = [...select(cands.filter((c) => !c.hotel), MAX, PER_AREA_CAP), ...select(cands.filter((c) => c.hotel), MAX_HOTELS, PER_AREA_HOTELS)]
dropped.total = src.places.length - chosen.length
const candPerArea = cands.reduce((m, c) => ((m[c.area.id] = (m[c.area.id] ?? 0) + 1), m), {})

// ---------------------------------------------------------------- records
const slugs = new Set()
const HOTEL_GALLERY = ['venue-exterior-1', 'venue-exterior-2', 'venue-exterior-3', 'venue-exterior-4', 'venue-nile-1', 'venue-nile-2', 'venue-rooftop-1', 'venue-rooftop-2', 'venue-outdoor-1']
const intOrNull = (v) => { const n = parseInt(String(v ?? '').replace(/[^\d]/g, ''), 10); return Number.isFinite(n) && n > 0 && n < 5000 ? n : null }
const starsOf = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n >= 1 && n <= 7 ? Math.round(n * 2) / 2 : null }

function commonFields(c) {
  const { p, t, e, nm, area } = c
  const id = `osm-${p.type[0]}${p.id}`
  let slug = asciiSlug(nm.en) || asciiSlug(nm.ar) || 'place'
  if (slugs.has(slug)) slug = `${slug}-${area.id}`
  if (slugs.has(slug)) slug = `${slug}-${p.id}`
  slugs.add(slug)
  const logo = e.logo && !GENERIC_ICON.test(e.logo.url) ? e.logo : null
  const photos = (e.photos ?? []).map(({ url, page, author, license, licenseUrl }) => ({ url, page, author: author || null, license, licenseUrl: licenseUrl || null }))
  const menuUrl = e.menu && !AGGREGATOR_HOST.test(hostOf(e.menu.url)) && !SOCIAL_HOST.test(hostOf(e.menu.url)) ? e.menu : null
  return {
    id, slug, ar: nm.ar, en: nm.en, area: area.id, city: area.city,
    ...(() => { const a = addressOf({ ...t, __lat: p.lat, __lng: p.lng }, area, near); return { addressAr: a.addressAr, addressEn: a.addressEn, addressSource: a.addressSource } })(),
    lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6),
    phone: c.phone,
    instagram: instagramOf(t, c.socials),
    website: c.website,
    socials: c.socials,
    email: first(t.email || t['contact:email']).match(/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i) ? first(t.email || t['contact:email']) : null,
    logo: logo ? { url: logo.url, source: logo.source, ...(logo.page ? { page: logo.page, license: logo.license, author: logo.author ?? null } : {}) } : null,
    photos,
    menuUrl: menuUrl ? menuUrl.url : null,
    menuUrlSource: menuUrl ? (menuUrl.source === 'osm' ? 'osm' : 'website') : null,
    wikidata: t.wikidata ?? null,
    brand: clean(t.brand) || null,
    lastEdited: (t.check_date || p.timestamp || '').slice(0, 4) || null,
    source: { kind: 'osm', type: p.type, id: p.id, url: `https://www.openstreetmap.org/${p.type}/${p.id}` },
  }
}

const restaurants = chosen.map((c) => {
  const { p, t, nm, area } = c
  const base = commonFields(c)
  const id = base.id
  setSeed(hash(id)) // per-place deterministic sample data

  if (c.hotel) {
    const parsed = parseOpeningHours(t.opening_hours)
    const stars = starsOf(t.stars)
    const amen = new Set()
    if (YES(t.internet_access)) amen.add('wifi')
    if (/^(yes|limited)$/.test(t.wheelchair ?? '')) amen.add('wheelchair')
    if (YES(t.outdoor_seating)) amen.add('outdoor')
    const amenitiesReal = [...amen]
    const cover = (c.e.photos?.length ? null : null) ?? pick(HOTEL_GALLERY)
    const price = stars ? Math.min(4, Math.max(1, Math.round(stars) - 1)) : int(2, 3)
    return {
      ...base,
      kind: 'hotel',
      cuisine: 'hotel',
      price,
      avg: 0,
      hours: parsed ?? Array.from({ length: 7 }, () => [0, 1440]),
      rating: Math.round(between(3.7, 4.8) * 10) / 10,
      ratingCount: int(15, 600),
      google: null,
      googleCount: null,
      visits: Math.round(Math.pow(rnd(), 2.2) * 3000) + 50,
      moods: ['family', 'date', 'celebrate'],
      amenities: amenitiesReal,
      delivery: null,
      cover,
      gallery: [...new Set([cover, ...shuffle(HOTEL_GALLERY).slice(0, 3)])],
      descAr: t.tourism === 'hostel' ? 'هوستل — إقامة اقتصادية.' : t.tourism === 'guest_house' ? 'بيت ضيافة — إقامة صغيرة.' : stars ? `فندق ${stars} نجوم في ${area.ar}.` : `فندق في ${area.ar}.`,
      descEn: t.tourism === 'hostel' ? 'Hostel — budget stay.' : t.tourism === 'guest_house' ? 'Guest house — a small stay.' : stars ? `${stars}-star hotel in ${area.en}.` : `Hotel in ${area.en}.`,
      since: 0,
      isNew: false,
      offers: [],
      busy: Array.from({ length: 24 }, () => 0),
      reviews: [],
      menu: [],
      stars,
      rooms: intOrNull(t.rooms),
      stayType: t.tourism,
      osmType: `tourism:${t.tourism}`,
      osmCuisine: null,
      cuisineSource: 'osm',
      hoursSource: parsed ? 'osm' : 'estimated',
      openingHoursRaw: t.opening_hours ?? null,
      amenitiesReal,
      takeaway: null,
      deliveryReal: null,
      verified: [t.stars, t.opening_hours, c.phone, c.website, c.hasAddr, t.rooms].filter(Boolean).length >= 3,
      sample: { menu: false, ratings: true, offers: false, reviews: false, photos: !base.photos.length, price: true, busy: true, moods: true, description: false, since: true, amenities: false, delivery: false },
    }
  }

  const { cuisine, from: cuisineFrom } = cuisineOf(t, nm)
  // hours
  const parsed = parseOpeningHours(t.opening_hours)
  let hours = parsed
  if (!hours) {
    const [open, close] = HOURS[cuisine] ?? HOURS._
    const o = open + pick([0, 0, 0, 60, -60]), cl = close + pick([0, 0, 60, -60])
    hours = Array.from({ length: 7 }, (_, d) => (d === 5 && chance(0.25) ? [Math.max(o, 13 * 60), cl] : [o, cl + (d === 4 || d === 5 ? 60 : 0)]))
  }

  // amenities: real ones from OSM tags, the rest sampled (and never contradicting an explicit "no")
  const real = []
  if (YES(t.internet_access)) real.push('wifi')
  if (YES(t.outdoor_seating)) real.push('outdoor')
  if (/^(yes|limited)$/.test(t.wheelchair ?? '')) real.push('wheelchair')
  if (/shisha|hookah|narghile/i.test(t.smoking ?? '') || /yes/.test(t.shisha ?? '')) real.push('shisha')
  const denied = new Set([NO(t.internet_access) && 'wifi', NO(t.outdoor_seating) && 'outdoor', NO(t.wheelchair) && 'wheelchair', NO(t.smoking) && 'shisha'].filter(Boolean))
  const amen = new Set(real)
  for (const [k, odds] of Object.entries(AMENITY_ODDS)) {
    const hit = chance(odds[cuisine] ?? odds._)
    if (hit && !denied.has(k) && !['outdoor', 'wheelchair'].includes(k)) amen.add(k)
  }
  const riverside = ['zamalek', 'garden-city', 'maadi', 'manial', 'giza-nile'].includes(area.id)
  if (riverside && chance(0.15)) amen.add('nile-view')
  if (chance(0.08)) amen.add('rooftop')
  if (!['shisha', 'dessert', 'bakery'].includes(cuisine) && t.amenity !== 'fast_food' && chance(0.85)) amen.add('reservations')
  const amenities = [...amen]

  // delivery: OSM yes/no is real; fee/eta/min are sample
  const delivReal = YES(t.delivery) ? true : NO(t.delivery) ? false : null
  const delivery = (delivReal ?? (cuisine !== 'shisha' && chance(0.7))) ? { fee: pick([0, 15, 20, 25, 30]), eta: int(20, 55), min: pick([100, 150, 200, 250]) } : null

  const moods = new Set(MOODS_BY_CUISINE[cuisine])
  if (amen.has('wifi') && amen.has('quiet')) moods.add('work')
  if (amen.has('nile-view') || amen.has('rooftop')) moods.add('date').add('celebrate')
  if (amen.has('kids')) moods.add('family')
  if (amen.has('shisha') || amen.has('sports-screens')) moods.add('friends')
  if (hours.some(([o, cl]) => cl > 1440 + 30 || cl - o >= 1440)) moods.add('late')

  const lv = LEVELS[cuisine]
  const price = t.amenity === 'fast_food' || t.amenity === 'ice_cream' ? Math.min(2, int(lv[0], lv[1])) : int(lv[0], lv[1])
  const variants = shuffle(VENUE_VARIANTS[cuisine])
  const scenic = amen.has('nile-view') ? SCENIC.nile : amen.has('rooftop') ? SCENIC.rooftop : amen.has('outdoor') ? SCENIC.outdoor : []
  const cover = scenic.length && chance(0.5) ? pick(scenic) : variants[0]
  const menu = makeMenu(cuisine, price, id)
  const signature = menu.flatMap((s) => s.items).filter((x) => x.tags.includes('best')).slice(0, 3)
  const gallery = [...new Set([cover, ...variants.slice(0, 2), ...(scenic.length ? [pick(scenic)] : [pick(GENERIC_VENUE)]), pick(EXTERIOR), ...signature.map((x) => x.img)])].slice(0, 7)
  const mains = menu.flatMap((s) => s.items).map((x) => x.price).sort((a, b) => a - b)
  const avg = round5(mains[Math.floor(mains.length * 0.6)] * 1.6)
  const rating = Math.round(between(3.6, 4.9) * 10) / 10
  const reviews = shuffle(REVIEW_POOL).slice(0, 4).map(([text, stars], i) => ({ name: REVIEWERS[(hash(id) + i * 3) % REVIEWERS.length], text, stars: Math.min(5, Math.max(2, stars + (rating < 4 && i === 0 ? -1 : 0))), daysAgo: int(1, 90) }))

  return {
    ...base,
    kind: t.amenity === 'cafe' ? 'cafe' : 'restaurant',
    cuisine,
    price,
    avg,
    hours,
    rating,
    ratingCount: int(15, 900),
    google: null,
    googleCount: null,
    visits: Math.round(Math.pow(rnd(), 2.2) * 6000) + 80,
    moods: [...moods],
    amenities,
    delivery,
    cover,
    gallery,
    descAr: DESC[cuisine][0],
    descEn: DESC[cuisine][1],
    since: int(2005, 2024),
    isNew: false,
    offers: chance(0.35) ? Array.from({ length: chance(0.25) ? 2 : 1 }, (_, i) => makeOffer(id, i)) : [],
    busy: popularTimes(cuisine),
    reviews,
    menu,
    osmType: t.amenity ?? `shop:${t.shop}`,
    osmCuisine: t.cuisine ?? null,
    cuisineSource: cuisineFrom,
    hoursSource: parsed ? 'osm' : 'estimated',
    openingHoursRaw: t.opening_hours ?? null,
    amenitiesReal: real,
    takeaway: YES(t.takeaway) ? true : NO(t.takeaway) ? false : null,
    deliveryReal: delivReal,
    verified: c.realCount >= 3,
    sample: { menu: true, ratings: true, offers: true, reviews: true, photos: !base.photos.length, price: true, busy: true, moods: true, description: true, since: true, amenities: real.length !== amenities.length, delivery: delivery !== null },
  }
})

const CITY_ORDER = Object.fromEntries(CITIES.map((c, i) => [c.id, i]))
restaurants.sort((a, b) => CITY_ORDER[a.city] - CITY_ORDER[b.city] || a.area.localeCompare(b.area) || Number(b.verified) - Number(a.verified) || a.en.localeCompare(b.en))

const usedAreas = new Set(restaurants.map((r) => r.area))
const areas = ALL_AREAS.filter((a, i) => i < AREAS.length || usedAreas.has(a.id))
writeFileSync(
  'data/restaurants.json',
  JSON.stringify({
    attribution: { text: 'Place data © OpenStreetMap contributors (ODbL)', url: 'https://www.openstreetmap.org/copyright', license: 'ODbL-1.0', fetchedAt: src.fetchedAt, enrichedAt: enr.fetchedAt ?? null },
    cities: CITIES,
    areas,
    cuisines: { ...CUISINES, hotel: HOTEL_CUISINE },
    restaurants,
  }),
)
const by = (f) => restaurants.reduce((m, r) => ((m[f(r)] = (m[f(r)] ?? 0) + 1), m), {})
console.log(`${src.places.length} OSM places → ${cands.length} candidates after dedupe → ${restaurants.length} places`, by((r) => `${r.city}/${r.kind}`))
console.log('dropped:', dropped)
console.log('dropped chains:', droppedChains)
console.log('candidates per area:', candPerArea)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()

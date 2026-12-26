// Adds real restaurants, cafés, cafeterias and ahwas from ALL of Egypt to data/restaurants.json.
//
// Input: the JSON written by scripts/extract-egypt.py (OpenStreetMap Egypt extract + Overture Maps places).
// Base:  data/restaurants.json as written by build-real-data.mjs (the curated Cairo/Giza/Alexandria places,
//        hotels and their Wikimedia photos/logos stay exactly as they are; their illustrative sample fields
//        — menus, ratings, reviews, offers, busy times, estimated hours — are removed here, as the site does).
//
// Every field of a new place is copied from a source: name, location, governorate (OSM boundary), area
// (nearest named OSM settlement), address, phone, website, socials, email, cuisine and opening hours.
// Nothing is generated: no menus, prices, ratings, photos, offers or hours that a source does not hold.
// International food/coffee chains are dropped (scripts/chains.mjs), closed and duplicate places too.
//
//   node scripts/build-real-data.mjs && node scripts/build-egypt.mjs --raw=/tmp/egypt-raw.json \
//     [--restaurants=2500] [--cafes=1200] [--cafeterias=600] [--ahwas=600]
//
// Data © OpenStreetMap contributors (ODbL 1.0) and Overture Maps Foundation (CDLA-Permissive-2.0; each record
// keeps the licence of its upstream source). See scripts/README.md.
import { readFileSync, writeFileSync } from 'node:fs'
import { chainOf } from './chains.mjs'
import { slugify, MOODS_BY_CUISINE } from './gen-data.mjs'
import {
  AR, LAT, CLOSED, NON_FOOD, FOOD_COURT, NAME_RULES, YES, NO,
  asciiSlug, clean, cuisineOf, first, instagramOf, km, names, normName, parseOpeningHours, phoneOf, websitesOf,
} from './build-real-data.mjs'

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]))
const TARGET = {
  restaurant: Number(args.restaurants ?? 2500),
  cafe: Number(args.cafes ?? 1200),
  cafeteria: Number(args.cafeterias ?? 600),
  ahwa: Number(args.ahwas ?? 600),
}
const PER_AREA = { restaurant: 24, cafe: 14, cafeteria: 16, ahwa: 40 }
const PER_CHAIN = 4

const data = JSON.parse(readFileSync('data/restaurants.json', 'utf8'))
if (data.attribution?.egypt) {
  console.error('data/restaurants.json already includes the Egypt-wide places — run build-real-data.mjs first.')
  process.exit(1)
}
const raw = JSON.parse(readFileSync(args.raw ?? '/tmp/egypt-raw.json', 'utf8'))

// ---------------------------------------------------------------- governorates → site "cities"
const GOV = {
  'EG-C': ['cairo', 'القاهرة', 'Cairo', 30.0444, 31.2357],
  'EG-GZ': ['giza', 'الجيزة', 'Giza', 30.0131, 31.2089],
  'EG-ALX': ['alex', 'الإسكندرية', 'Alexandria', 31.2001, 29.9187],
  'EG-KB': ['qalyubia', 'القليوبية', 'Qalyubia', 30.466, 31.1848],
  'EG-DK': ['dakahlia', 'الدقهلية', 'Dakahlia', 31.0409, 31.3785],
  'EG-SHR': ['sharqia', 'الشرقية', 'Sharqia', 30.5877, 31.502],
  'EG-GH': ['gharbia', 'الغربية', 'Gharbia', 30.7865, 31.0004],
  'EG-MNF': ['monufia', 'المنوفية', 'Monufia', 30.5526, 31.009],
  'EG-BH': ['beheira', 'البحيرة', 'Beheira', 31.0341, 30.4682],
  'EG-KFS': ['kafr-el-sheikh', 'كفر الشيخ', 'Kafr El Sheikh', 31.1107, 30.9388],
  'EG-DT': ['damietta', 'دمياط', 'Damietta', 31.4165, 31.8133],
  'EG-PTS': ['port-said', 'بورسعيد', 'Port Said', 31.2653, 32.3019],
  'EG-IS': ['ismailia', 'الإسماعيلية', 'Ismailia', 30.5965, 32.2715],
  'EG-SUZ': ['suez', 'السويس', 'Suez', 29.9668, 32.5498],
  'EG-SIN': ['north-sinai', 'شمال سيناء', 'North Sinai', 31.1316, 33.7984],
  'EG-JS': ['south-sinai', 'جنوب سيناء', 'South Sinai', 27.9158, 34.33],
  'EG-BA': ['red-sea', 'البحر الأحمر', 'Red Sea', 27.2579, 33.8116],
  'EG-MT': ['matrouh', 'مطروح', 'Matrouh', 31.3543, 27.2373],
  'EG-FYM': ['fayoum', 'الفيوم', 'Fayoum', 29.3084, 30.8428],
  'EG-BNS': ['beni-suef', 'بني سويف', 'Beni Suef', 29.0661, 31.0994],
  'EG-MN': ['minya', 'المنيا', 'Minya', 28.1099, 30.7503],
  'EG-AST': ['asyut', 'أسيوط', 'Asyut', 27.1783, 31.1859],
  'EG-SHG': ['sohag', 'سوهاج', 'Sohag', 26.5591, 31.6948],
  'EG-KN': ['qena', 'قنا', 'Qena', 26.1551, 32.716],
  'EG-LX': ['luxor', 'الأقصر', 'Luxor', 25.6872, 32.6396],
  'EG-ASN': ['aswan', 'أسوان', 'Aswan', 24.0889, 32.8998],
  'EG-WAD': ['new-valley', 'الوادي الجديد', 'New Valley', 25.439, 30.5586],
}
const cityOfGov = (iso) => GOV[iso]?.[0] ?? null

// ---------------------------------------------------------------- areas: existing ones, else nearest OSM settlement
const areas = [...data.areas]
const areaIds = new Set(areas.map((a) => a.id))
const SETTLE_RANK = { city: 0, town: 1, suburb: 2, quarter: 3, neighbourhood: 4, village: 5 }
const settlements = raw.settlements.filter((s) => s.gov && GOV[s.gov] && s.ar)
const settleGrid = new Map()
const gkey = (lat, lng, size) => `${Math.floor(lat / size)}:${Math.floor(lng / size)}`
for (const s of settlements) {
  const k = gkey(s.lat, s.lng, 0.1)
  if (!settleGrid.has(k)) settleGrid.set(k, [])
  settleGrid.get(k).push(s)
}
const areaForSettlement = new Map()
function areaOf(p) {
  const city = cityOfGov(p.gov)
  // Cairo / Giza / Alexandria: keep the curated areas where the place falls inside one
  if (['cairo', 'giza', 'alex'].includes(city)) {
    let best = null, bd = 3
    for (const a of data.areas) {
      if ((a.city ?? 'cairo') !== city) continue
      const d = km(p, a)
      if (d < bd) { bd = d; best = a }
    }
    if (best) return best
  }
  // nearest named settlement in the same governorate — towns and cities first, villages only when close
  let best = null, bd = Infinity
  const cy = Math.floor(p.lat / 0.1), cx = Math.floor(p.lng / 0.1)
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    for (const s of settleGrid.get(`${cy + dy}:${cx + dx}`) ?? []) {
      if (s.gov !== p.gov) continue
      const d = km(p, s) + (SETTLE_RANK[s.type] ?? 5) * 0.6 // prefer a town a little further over a hamlet next door
      const limit = s.type === 'village' || s.type === 'neighbourhood' ? 3 : 9
      if (km(p, s) <= limit && d < bd) { bd = d; best = s }
    }
  }
  const [cid, gAr, gEn, glat, glng] = GOV[p.gov]
  const s = best ?? { ar: gAr, en: gEn, lat: glat, lng: glng, gov: p.gov, type: 'governorate' }
  const key = `${p.gov}|${s.ar}|${s.lat}`
  if (areaForSettlement.has(key)) return areaForSettlement.get(key)
  let id = `${cid}-${asciiSlug(s.en || s.ar) || 'area'}`
  if (s.type === 'governorate') id = `${cid}-other`
  while (areaIds.has(id)) id = `${id}-2`
  const area = { id, ar: clean(s.ar), en: clean(s.en) || clean(s.ar), lat: s.lat, lng: s.lng, city: cid }
  areaIds.add(id)
  areas.push(area)
  areaForSettlement.set(key, area)
  return area
}

// ---------------------------------------------------------------- names
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{2190}-\u{21FF}\u{2700}-\u{27BF}✓✔★☆♥❤]/gu
const GENERIC = /^(مطعم|كافيه|كافي|كافيتريا|كافتيريا|قهوة|قهوه|مقهى|مقهي|cafe|café|coffee|coffee shop|restaurant|cafeteria|المطعم|الكافيه|food|snack|كوفي شوب|كوفي)$/i
// fan pages, groups and "X in Egypt" listings are pages about a place, not the place
const PAGE_NAME = /\b(in|of) (egypt|cairo|alex(andria)?|giza)\b|\b(fans?|lovers?|group|community|blog|review|reviews|menu|offers?|عروض|منيو)\b|في مصر|بمصر|محبي|عشاق|جروب|صفحة|مجموعة|معجبي/i
const BAD_NAME = /https?:|www\.|\.com\b|@|\b(page|official|admin|for sale|للبيع|للايجار|للإيجار|شقة|شقق|عقار|جيم|gym|salon|صالون|نادي|club|school|مدرسة|academy|أكاديمية|hospital|مستشفى|pharmacy|صيدلية|market|ماركت|سوبر|store|متجر|مول|mall|events?|wedding|أفراح|قاعة|hall|delivery only)\b/i
const ARABIC_MARKS = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g // tashkeel, Quranic marks, tatweel
// what a shop sign is written in: Arabic letters (incl. ڤ/گ/پ used in Egypt), Latin, digits and simple punctuation
const SIGN_CHARS = /^[\u0621-\u063A\u0641-\u064A\u0660-\u0669\u06A4\u06AF\u067EA-Za-zÀ-ÿ0-9\s'’&.,\-()!+/:#]+$/
// a place named after a village, roundabout, street or square is a location label, not a business
const PLACE_LABEL = /^(قرية|كفر|عزبة|عزبه|نجع|ميدان|دوران|شارع|طريق|كوبري|كبري|محطة|مدخل|مركز|مدينة|حي|منطقة|village|street|road|square|roundabout|bridge|station)\s/i
const settlementNames = new Set(raw.settlements.flatMap((x) => [normName(x.ar ?? ''), normName(x.en ?? '')]).filter((x) => x.length > 1))
function cleanName(s) {
  return clean(String(s ?? '').replace(EMOJI, ' ').replace(ARABIC_MARKS, '').replace(/[“”"«»]/g, '').replace(/^[\s\-–|•·.,:]+|[\s\-–|•·.,:]+$/g, ''))
}
/** "Kiss Pizza - بوس البيتزا" / "كشري التحرير | Koshary El Tahrir" / "X (اكس)" → { ar, en } when one side is Arabic-only and the other Latin-only. */
function splitBilingual(n) {
  const parts = String(n).split(/\s+[-–|/]\s+|\s*\|\s*|\s*[()]\s*/).map(cleanName).filter(Boolean)
  const ar = parts.filter((x) => AR.test(x) && !LAT.test(x)), en = parts.filter((x) => LAT.test(x) && !AR.test(x))
  if (parts.length > 1 && ar.length && en.length) return { ar: ar.join(' '), en: en.join(' ') }
  // "Elgomhoreya Café قهوة الجمهورية": one Latin run and one Arabic run side by side
  const m = n.match(/^([^\u0600-\u06FF]*[A-Za-z][^\u0600-\u06FF]*?)\s*([\u0600-\u06FF][\u0600-\u06FF\s\d]*)$/) || n.match(/^([\u0600-\u06FF][\u0600-\u06FF\s\d]*?)\s*([^\u0600-\u06FF]*[A-Za-z][^\u0600-\u06FF]*)$/)
  if (m) {
    const [x, y] = [cleanName(m[1]), cleanName(m[2])]
    const a2 = AR.test(x) ? x : y, e2 = AR.test(x) ? y : x
    if (a2.length >= 3 && e2.length >= 3) return { ar: a2, en: e2 }
  }
  return {}
}
function okName(n) {
  if (!n || n.length < 2 || n.length > 60) return false
  if (/\d{7,}/.test(n.replace(/\s/g, '')) || BAD_NAME.test(n) || PAGE_NAME.test(n) || GENERIC.test(n) || NON_FOOD.test(n) || FOOD_COURT.test(n) || CLOSED.test(n)) return false
  if (!AR.test(n) && !LAT.test(n)) return false
  if (!SIGN_CHARS.test(n) || PLACE_LABEL.test(n) || settlementNames.has(normName(n))) return false
  return true
}

// ---------------------------------------------------------------- kind + cuisine
const AHWA = /قهوة|قهوه|مقهى|مقهي|قهاوي|\bahwa\b|\bahwet\b|kahwa|qahwa|hookah|shisha|شيشة|شيشه|نرجيل/i
const NOT_AHWA = /specialty|speciality|مختص|roast|محمص|محمصة|coffee lab|brew|بن\s|بن$|espresso|اسبريسو/i
const HOOKAH = /hookah|shisha|شيشة|شيشه|نرجيل/i
const CAFETERIA = /كافتير|كافيتير|كافتري|كافيتري|cafeteria|kafeteria|cafetria|cafeterya/i
const TAX_CUISINE = {
  pizza_restaurant: 'italian', italian_restaurant: 'italian', seafood_restaurant: 'seafood', fish_and_chips_restaurant: 'seafood',
  bakery: 'bakery', dessert_shop: 'dessert', ice_cream_shop: 'dessert', candy_store: 'dessert', chocolatier: 'dessert', donut_shop: 'dessert', cupcake_shop: 'dessert', pancake_house: 'dessert',
  barbecue_restaurant: 'grill', steakhouse: 'grill', bar_and_grill_restaurant: 'grill', turkish_restaurant: 'grill',
  middle_eastern_restaurant: 'levant', syrian_restaurant: 'levant', lebanese_restaurant: 'levant', doner_kebab_restaurant: 'levant', mediterranean_restaurant: 'levant',
  burger_restaurant: 'burger', chicken_restaurant: 'burger', american_restaurant: 'burger',
  egyptian_restaurant: 'egyptian', arabian_restaurant: 'gulf',
  sushi_restaurant: 'asian', asian_restaurant: 'asian', japanese_restaurant: 'asian', chinese_restaurant: 'asian', thai_restaurant: 'asian',
  indian_restaurant: 'indian', mexican_restaurant: 'mexican', vegetarian_restaurant: 'healthy', juice_bar: 'healthy',
}
function nameCuisine(text, kind) {
  for (const [re, c] of NAME_RULES) {
    if (c === 'shisha' || (c === 'cafe' && kind === 'restaurant')) continue
    if (re.test(text)) return c
  }
  return null
}
function classifyOsm(t, nm) {
  const text = `${nm.ar} ${nm.en} ${t.name ?? ''}`
  let kind = 'restaurant'
  if (t.amenity === 'hookah_lounge' || (t.amenity === 'cafe' && AHWA.test(text) && !NOT_AHWA.test(text))) kind = 'ahwa'
  else if (CAFETERIA.test(text)) kind = 'cafeteria'
  else if (t.amenity === 'cafe') kind = 'cafe'
  let cuisine
  if (kind === 'ahwa') cuisine = t.amenity === 'hookah_lounge' || HOOKAH.test(text) || /shisha|hookah/i.test(t.smoking ?? '') || /yes/.test(t.shisha ?? '') ? 'shisha' : 'ahwa'
  else if (kind === 'cafeteria') cuisine = 'cafeteria'
  else {
    const c = cuisineOf(t, nm)
    cuisine = c.from === 'default' ? 'restaurant' : c.cuisine
    if (kind === 'cafe' && ['egyptian', 'restaurant'].includes(cuisine)) cuisine = 'cafe'
  }
  return { kind, cuisine, cuisineFrom: kind === 'restaurant' ? cuisineOf(t, nm).from : 'type' }
}
function classifyOverture(p, nm) {
  const text = `${nm.ar} ${nm.en} ${p.name}`
  const cafeLike = ['cafe', 'coffee_shop'].includes(p.basic) || ['hookah_bar', 'tea_room'].includes(p.tax)
  let kind = 'restaurant'
  if (p.tax === 'hookah_bar' || p.tax === 'tea_room' || (AHWA.test(text) && !NOT_AHWA.test(text) && (cafeLike || p.basic === 'casual_eatery'))) kind = 'ahwa'
  else if (p.tax === 'cafeteria' || CAFETERIA.test(text)) kind = 'cafeteria'
  else if (cafeLike || p.tax === 'juice_bar') kind = 'cafe'
  let cuisine
  if (kind === 'ahwa') cuisine = p.tax === 'hookah_bar' || HOOKAH.test(text) ? 'shisha' : 'ahwa'
  else if (kind === 'cafeteria') cuisine = 'cafeteria'
  else if (kind === 'cafe') cuisine = TAX_CUISINE[p.tax] === 'healthy' ? 'healthy' : ['dessert', 'bakery', 'healthy'].includes(nameCuisine(text, kind)) ? nameCuisine(text, kind) : 'cafe'
  else cuisine = TAX_CUISINE[p.tax] ?? nameCuisine(text, kind) ?? 'restaurant'
  return { kind, cuisine, cuisineFrom: TAX_CUISINE[p.tax] ? 'overture' : cuisine === 'restaurant' ? 'unknown' : 'name' }
}

// ---------------------------------------------------------------- duplicates (by name within 200 m)
const STOP = /مطعم|كافيه|كافي|كافيتريا|كافتيريا|قهوة|قهوه|مقهى|مقهي|حلواني|\b(cafe|café|coffee|restaurant|cafeteria|the|el|al|and|&|resto|kitchen)\b/gi
const dupKey = (s) => normName(s).normalize('NFKD').replace(/[ً-ْـ̀-ͯ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(STOP, ' ').replace(/^ال/, '').replace(/[^\p{L}\p{N}]/gu, '')
const dupGrid = new Map()
function isDup(p, keys) {
  const cy = Math.floor(p.lat / 0.002), cx = Math.floor(p.lng / 0.002)
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    for (const q of dupGrid.get(`${cy + dy}:${cx + dx}`) ?? []) {
      if (km(p, q) > 0.2) continue
      for (const a of keys) for (const b of q.keys) {
        if (!a || !b) continue
        if (a === b || (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a)))) return true
      }
    }
  }
  return false
}
function addDup(p, keys) {
  const k = `${Math.floor(p.lat / 0.002)}:${Math.floor(p.lng / 0.002)}`
  if (!dupGrid.has(k)) dupGrid.set(k, [])
  dupGrid.get(k).push({ lat: p.lat, lng: p.lng, keys })
}
for (const r of data.restaurants) addDup(r, [dupKey(r.ar), dupKey(r.en)])
const baseOsmIds = new Set(data.restaurants.map((r) => (r.source?.type && r.source?.id ? `${r.source.type}/${r.source.id}` : null)).filter(Boolean))

// ---------------------------------------------------------------- candidates
const dropped = { name: 0, closed: 0, chain: 0, duplicate: 0, base: 0, nonFood: 0 }
const cands = []
for (const p of raw.places) {
  if (!GOV[p.gov]) continue
  let t, nm, cls, phone, web, score, realCount = 0
  if (p.src === 'osm') {
    if (baseOsmIds.has(p.id)) { dropped.base++; continue }
    t = p.tags
    if (t.amenity === 'food_court') { dropped.nonFood++; continue }
    if (Object.keys(t).some((k) => /^(disused|was|abandoned|demolished|closed)(:|$)/.test(k)) || t.opening_hours === 'closed' || t.opening_hours === 'off') { dropped.closed++; continue }
    const sp = splitBilingual(cleanName(t.name))
    nm = names({ ...t, name: cleanName(t.name), 'name:ar': cleanName(t['name:ar']) || sp.ar, 'name:en': cleanName(t['name:en']) || sp.en })
    if (!okName(nm.ar) && !okName(nm.en)) { dropped.name++; continue }
    if (CLOSED.test(`${t.name ?? ''} ${t['name:en'] ?? ''}`)) { dropped.closed++; continue }
    cls = classifyOsm(t, nm)
    phone = phoneOf(t)
    web = websitesOf(t)
    const hasAddr = Boolean(t['addr:street'] || t['addr:full'] || t['addr:housenumber'])
    realCount = [t.cuisine, t.opening_hours, phone, web.website, hasAddr].filter(Boolean).length
    score = 5 + realCount * 1.6 + (t['name:ar'] && t['name:en'] ? 1.2 : 0)
  } else {
    const n = cleanName(p.name)
    if (!okName(n)) { dropped.name++; continue }
    const sp = splitBilingual(n)
    t = { name: n, 'name:ar': cleanName(p.nameAr) || sp.ar || undefined, 'name:en': cleanName(p.nameEn) || sp.en || undefined }
    nm = names(t)
    cls = classifyOverture(p, nm)
    phone = clean(first((p.phones ?? []).join(';'))).replace(/[^\d+ ]/g, '').trim()
    const site = (p.websites ?? []).find(Boolean)
    const fb = (p.socials ?? []).find((s) => /facebook\.com/i.test(s))
    const ig = (p.socials ?? []).find((s) => /instagram\.com/i.test(s)) ?? (p.websites ?? []).find((s) => /instagram\.com/i.test(s))
    web = websitesOf({ website: site, facebook: fb, 'contact:instagram': ig })
    score = p.confidence * 4 + (phone ? 1.5 : 0) + (web.website ? 1 : 0) + (Object.keys(web.socials).length ? 0.4 : 0) + (p.address ? 0.8 : 0) + (p.dataset && p.dataset !== 'meta' ? 0.8 : 0)
  }
  // Overture: 0.6 confidence for restaurants and cafés, 0.5 for the scarcer ahwas and cafeterias
  if (p.src !== 'osm' && p.confidence < (['ahwa', 'cafeteria'].includes(cls.kind) ? 0.5 : 0.6)) { dropped.lowConfidence = (dropped.lowConfidence ?? 0) + 1; continue }
  const chain = chainOf(nm.en, nm.ar, t.name, t.brand, t['brand:en'], t['name:en'], p.brand)
  if (chain) { dropped.chain++; continue }
  const keys = [dupKey(nm.ar), dupKey(nm.en)]
  if (!keys.some((k) => k.length >= 2)) { dropped.name++; continue }
  cands.push({ p, t, nm, ...cls, phone, web, score, realCount, confidence: p.confidence ?? null, keys, chainKey: normName(t['brand:en'] || t.brand || p.brand || '') || keys.find((k) => k.length >= 2) })
}
cands.sort((a, b) => b.score - a.score || String(a.p.id).localeCompare(String(b.p.id)))
const unique = []
for (const c of cands) {
  if (isDup(c.p, c.keys)) { dropped.duplicate++; continue }
  addDup(c.p, c.keys)
  unique.push(c)
}

// ---------------------------------------------------------------- strip sample fields from the base records
function realOnly(r) {
  if (!r.sample) return r
  const s = r.sample
  const out = { ...r }
  if (s.menu) out.menu = []
  if (s.offers) out.offers = []
  if (s.reviews) out.reviews = []
  if (s.busy) out.busy = []
  if (s.ratings) { out.rating = 0; out.ratingCount = 0 }
  if (s.description) { out.descAr = ''; out.descEn = '' }
  if (s.delivery) out.delivery = null
  if (s.since) out.since = 0
  if (s.amenities) out.amenities = r.amenitiesReal ?? []
  if (s.photos) { out.cover = ''; out.gallery = [] }
  if (r.hoursSource === 'estimated') out.hours = []
  out.visits = 0
  out.isNew = false
  out.avg = 0
  delete out.amenitiesReal
  return out
}
const base = data.restaurants.map(realOnly)
const have = { restaurant: 0, cafe: 0, cafeteria: 0, ahwa: 0 }
for (const r of base) if (have[r.kind] !== undefined) have[r.kind]++

// ---------------------------------------------------------------- selection: quality first, spread over areas
const perArea = {}, perChain = {}, perChainArea = {}
const chosen = []
const got = { ...have }
for (const c of unique) {
  if (got[c.kind] >= TARGET[c.kind]) continue
  const area = areaOf(c.p)
  const ak = `${c.kind}|${area.id}`, ck = c.chainKey, cak = `${ck}|${area.id}`
  if ((perArea[ak] ?? 0) >= PER_AREA[c.kind]) continue
  if ((perChain[ck] ?? 0) >= PER_CHAIN || perChainArea[cak]) continue
  perArea[ak] = (perArea[ak] ?? 0) + 1
  perChain[ck] = (perChain[ck] ?? 0) + 1
  perChainArea[cak] = 1
  got[c.kind]++
  chosen.push({ ...c, area })
}

// ---------------------------------------------------------------- records
const slugs = new Set(base.map((r) => r.slug))
const ADDR_JUNK = /^(egypt|مصر|\d+)$/i
function addressOf(c) {
  const { t, p, area } = c
  if (p.src === 'osm') {
    const hn = clean(t['addr:housenumber']).slice(0, 12)
    const st = clean(t['addr:street'] ?? ''), full = clean(t['addr:full'] ?? '')
    const s = st ? `${hn ? `${hn} ` : ''}${st}` : full
    if (s) return { addressAr: `${s}، ${area.ar}`, addressEn: `${s}, ${area.en}`, addressSource: 'osm' }
  } else {
    const f = clean(String(p.address ?? '').replace(/[،,]\s*$/, ''))
    // the place's own listed address, as written (not mixed with our area label, which comes from the map point)
    if (f && !ADDR_JUNK.test(f) && f.length > 3) return { addressAr: f, addressEn: f, addressSource: 'overture' }
  }
  return { addressAr: area.ar, addressEn: area.en, addressSource: 'area' }
}
/** which MOODS_BY_CUISINE row a place's suggested moods come from (mirrored in src/lib/data.ts) */
function moodsKeyOf(r) {
  if (r.kind === 'ahwa') return 'shisha'
  if (r.kind === 'cafeteria') return 'cafe'
  if (MOODS_BY_CUISINE[r.cuisine]) return r.cuisine
  return r.kind === 'cafe' ? 'cafe' : 'egyptian'
}
// a new place has no menu, prices, ratings, reviews, offers, photos, busy times, description, opening year
// or delivery terms from any source; its suggested moods come from the cuisine — the UI hides all of these
const NEW_SAMPLE = { menu: true, ratings: true, offers: true, reviews: true, photos: true, price: true, busy: true, moods: true, description: true, since: true, delivery: true }
const records = chosen.map((c) => {
  const { p, t, nm, area } = c
  const id = p.src === 'osm' ? `osm-${p.id[0]}${p.id.split('/')[1]}` : `ov-${String(p.id).replace(/-/g, '').slice(0, 16)}`
  let slug = asciiSlug(nm.en) || asciiSlug(nm.ar) || 'place'
  if (slugs.has(slug)) slug = `${slug}-${area.id}`
  if (slugs.has(slug)) slug = `${slug}-${id.slice(-6)}`
  slugs.add(slug)
  const parsed = p.src === 'osm' ? parseOpeningHours(t.opening_hours) : null
  const amenities = []
  if (p.src === 'osm') {
    if (YES(t.internet_access)) amenities.push('wifi')
    if (YES(t.outdoor_seating)) amenities.push('outdoor')
    if (/^(yes|limited)$/.test(t.wheelchair ?? '')) amenities.push('wheelchair')
    if (/shisha|hookah|narghile/i.test(t.smoking ?? '') || /yes/.test(t.shisha ?? '')) amenities.push('shisha')
  }
  const delivReal = p.src === 'osm' ? (YES(t.delivery) ? true : NO(t.delivery) ? false : null) : null
  const email = p.src === 'osm' ? first(t.email || t['contact:email']) : first((p.emails ?? []).join(';'))
  return {
    id, slug, ar: nm.ar, en: nm.en, kind: c.kind, cuisine: c.cuisine, area: area.id, city: area.city,
    ...addressOf(c),
    lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6),
    phone: c.phone || '',
    instagram: instagramOf(t, c.web.socials),
    website: c.web.website,
    socials: c.web.socials,
    email: /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email) ? email : null,
    logo: null, photos: [], menuUrl: p.src === 'osm' && /^https:\/\//.test(t['website:menu'] ?? '') ? t['website:menu'] : null, menuUrlSource: p.src === 'osm' && /^https:\/\//.test(t['website:menu'] ?? '') ? 'osm' : null,
    wikidata: t.wikidata ?? null,
    brand: clean(t.brand || p.brand) || null,
    lastEdited: (p.src === 'osm' ? t.check_date || p.timestamp : p.updated)?.slice(0, 4) || null,
    source: p.src === 'osm'
      ? { kind: 'osm', type: p.id.split('/')[0], id: Number(p.id.split('/')[1]), url: `https://www.openstreetmap.org/${p.id}` }
      : { kind: 'overture', id: p.id, dataset: p.dataset ?? null, license: p.license ?? null },
    price: 2, avg: 0,
    hours: parsed ?? [], hoursSource: parsed ? 'osm' : 'estimated', openingHoursRaw: t.opening_hours ?? null,
    rating: 0, ratingCount: 0, google: null, googleCount: null, visits: 0,
    moods: [...(MOODS_BY_CUISINE[moodsKeyOf({ kind: c.kind, cuisine: c.cuisine })] ?? [])],
    amenities, delivery: null, deliveryReal: delivReal, takeaway: p.src === 'osm' ? (YES(t.takeaway) ? true : NO(t.takeaway) ? false : null) : null,
    cover: '', gallery: [], descAr: '', descEn: '', since: 0, isNew: false,
    offers: [], busy: [], reviews: [], menu: [],
    cuisineSource: c.cuisineFrom,
    verified: p.src === 'osm' ? c.realCount >= 3 : c.confidence >= 0.9 && Boolean(c.phone),
    sample: NEW_SAMPLE,
  }
})

// ---------------------------------------------------------------- cities, cuisines, write
const all = [...base, ...records]
const count = (f) => all.reduce((m, r) => ((m[f(r)] = (m[f(r)] ?? 0) + 1), m), {})
const perCity = count((r) => r.city ?? 'cairo')
const perAreaAll = count((r) => r.area)
const usedAreas = new Set(all.map((r) => r.area))
const outAreas = areas.filter((a) => usedAreas.has(a.id))
const cities = Object.values(GOV)
  .filter(([cid]) => perCity[cid])
  .map(([cid, ar, en, lat, lng]) => {
    const old = data.cities.find((c) => c.id === cid)
    const home = old?.home ?? outAreas.filter((a) => a.city === cid).sort((a, b) => (perAreaAll[b.id] ?? 0) - (perAreaAll[a.id] ?? 0))[0]?.id
    return { id: cid, ar, en, lat, lng, home }
  })
  .sort((a, b) => (['cairo', 'giza', 'alex'].indexOf(a.id) + 1 || 99) - (['cairo', 'giza', 'alex'].indexOf(b.id) + 1 || 99) || perCity[b.id] - perCity[a.id])
const CITY_ORDER = Object.fromEntries(cities.map((c, i) => [c.id, i]))
all.sort((a, b) => (CITY_ORDER[a.city ?? 'cairo'] ?? 99) - (CITY_ORDER[b.city ?? 'cairo'] ?? 99) || a.area.localeCompare(b.area) || Number(b.verified) - Number(a.verified) || a.en.localeCompare(b.en))

// Compact: drop values equal to the defaults that src/lib/data.ts restores on load (keeps the JSON small).
// `moods` are browsing suggestions derived from the cuisine (MOODS_BY_CUISINE, shipped once as `moodsByCuisine`),
// `city` comes from the area, `source` is a short code ("n123" / "w45" = OSM node/way, "ov:meta" = Overture + dataset).
const DEFAULTS = { menu: [], offers: [], reviews: [], busy: [], gallery: [], amenities: [], photos: [], hours: [], cover: '', descAr: '', descEn: '', phone: '', instagram: '', rating: 0, ratingCount: 0, visits: 0, avg: 0, since: 0, isNew: false, delivery: null, google: null, googleCount: null, website: null, email: null, logo: null, menuUrl: null, menuUrlSource: null, wikidata: null, brand: null, socials: {}, price: 2, openingHoursRaw: null, kind: 'restaurant', hoursSource: 'estimated', verified: false, sample: NEW_SAMPLE }
const DROP = new Set(['cuisineSource', 'deliveryReal', 'takeaway', 'lastEdited', 'city', 'amenitiesReal'])
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const areaCityOf = Object.fromEntries(areas.map((a) => [a.id, a.city ?? 'cairo']))
function compact(r) {
  const out = {}
  for (const [k, v] of Object.entries(r)) {
    if (v === undefined || DROP.has(k) || (k in DEFAULTS && same(v, DEFAULTS[k]))) continue
    out[k] = v
  }
  if (r.kind !== 'hotel' && same([...(r.moods ?? [])].sort(), [...(MOODS_BY_CUISINE[moodsKeyOf(r)] ?? [])].sort())) delete out.moods
  if ((r.city ?? 'cairo') !== areaCityOf[r.area]) out.city = r.city
  out.lat = +r.lat.toFixed(5)
  out.lng = +r.lng.toFixed(5)
  const s = r.source
  if (s?.kind === 'osm' && s.type && s.id) out.source = `${s.type[0]}${s.id}`
  else if (s?.kind === 'overture') out.source = `ov:${s.dataset ?? ''}`
  return out
}

const cuisines = {
  ...data.cuisines,
  ahwa: { ar: 'قهوة بلدي', en: 'Ahwa (coffeehouse)', group: 'drinks' },
  cafeteria: { ar: 'كافتيريا', en: 'Cafeteria', group: 'drinks' },
  restaurant: { ar: 'مطعم', en: 'Restaurant', group: 'eastern' },
}
writeFileSync('data/restaurants.json', JSON.stringify({
  attribution: {
    ...data.attribution,
    text: 'Place data © OpenStreetMap contributors (ODbL) and Overture Maps Foundation (CDLA-Permissive-2.0)',
    egypt: { overture: 'https://overturemaps.org', overtureLicense: 'https://cdla.dev/permissive-2-0/', builtAt: new Date().toISOString().slice(0, 10) },
  },
  cities, areas: outAreas, cuisines, defaults: DEFAULTS, moodsByCuisine: MOODS_BY_CUISINE, restaurants: all.map(compact),
}))
console.log(`${raw.places.length} raw → ${cands.length} candidates → ${unique.length} unique → ${records.length} added; ${all.length} places in ${cities.length} governorates, ${outAreas.length} areas`)
console.log('by kind:', count((r) => r.kind), '\nby city:', perCity, '\nby source:', count((r) => r.source?.kind), '\ndropped:', dropped)
if (args.debug) console.log('unique by kind:', unique.reduce((m, c) => ((m[c.kind] = (m[c.kind] ?? 0) + 1), m), {}))

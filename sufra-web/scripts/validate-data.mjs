// Validates data/restaurants.json against the schema the site consumes
// (the shape gen-data.mjs produces) plus the real-data provenance fields.
// Usage: node scripts/validate-data.mjs [path]   — exits 1 on any error.
import { readFileSync, existsSync } from 'node:fs'
import { chainOf } from './chains.mjs'

const file = process.argv[2] ?? 'data/restaurants.json'
const data = JSON.parse(readFileSync(file, 'utf8'))
const errors = []
const err = (r, msg) => { if (errors.length < 200) errors.push(`${r?.id ?? '?'}: ${msg}`) }
const img = (k) => existsSync(`public/img/${k}.jpg`)

const AMENITIES = ['wifi', 'outlets', 'quiet', 'parking', 'outdoor', 'kids', 'wheelchair', 'shisha', 'live-music', 'prayer', 'sports-screens', 'pet-friendly', 'valet', 'nile-view', 'rooftop', 'reservations']
const MOODS = ['work', 'eat', 'drinks', 'friends', 'family', 'date', 'celebrate', 'quick', 'late', 'breakfast']
const OFFER_KINDS = ['percent', 'happy-hour', 'free-delivery', 'first-visit', 'plus', 'bogo', 'group']
const TAGS = ['veg', 'spicy', 'new', 'best', 'share']
// per city (Greater Cairo incl. 6th of October / Sheikh Zayed / New Cairo; Giza; Alexandria)
const CITY_BOUNDS = {
  cairo: { minLat: 29.85, maxLat: 30.25, minLng: 31.1, maxLng: 31.7 },
  giza: { minLat: 29.85, maxLat: 30.15, minLng: 30.8, maxLng: 31.25 },
  alex: { minLat: 31.1, maxLat: 31.35, minLng: 29.75, maxLng: 30.1 },
}
const BOUNDS = { minLat: 29.85, maxLat: 31.35, minLng: 29.75, maxLng: 31.7 }
const KINDS = ['restaurant', 'cafe', 'hotel']
const LICENSE_OK = /^(cc0|cc[- ]by(?:[- ]sa)?(?:[- ]\d\.\d)?(?:[- ][a-z]{2,3})?|public domain|pd(?:[- ].*)?|attribution)$/i

const isStr = (v) => typeof v === 'string'
const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const isInt = (v) => Number.isInteger(v)

if (!Array.isArray(data.areas) || !data.cuisines || !Array.isArray(data.restaurants)) {
  console.error('top-level shape must be { areas[], cuisines{}, restaurants[] }')
  process.exit(1)
}
const areaIds = new Set(data.areas.map((a) => a.id))
const areaCity = Object.fromEntries(data.areas.map((a) => [a.id, a.city]))
const cityIds = new Set((data.cities ?? []).map((c) => c.id))
for (const c of data.cities ?? []) if (!isStr(c.id) || !isStr(c.ar) || !isStr(c.en) || !isNum(c.lat) || !isNum(c.lng) || !areaIds.has(c.home)) err(c, 'bad city')
for (const a of data.areas) if (data.cities && !cityIds.has(a.city)) err(a, `area without a known city: ${a.city}`)
for (const a of data.areas) if (!isStr(a.id) || !isStr(a.ar) || !isStr(a.en) || !isNum(a.lat) || !isNum(a.lng)) err(a, 'bad area')
for (const [k, c] of Object.entries(data.cuisines)) if (!isStr(c.ar) || !isStr(c.en) || !['eastern', 'western', 'asian', 'sweets', 'drinks', 'stay'].includes(c.group)) err({ id: k }, 'bad cuisine')

const ids = new Set(), slugs = new Set(), itemIds = new Set()
for (const r of data.restaurants) {
  for (const k of ['id', 'slug', 'ar', 'en', 'cuisine', 'area', 'addressAr', 'addressEn', 'descAr', 'descEn', 'phone', 'instagram', 'cover'])
    if (!isStr(r[k])) err(r, `${k} must be a string`)
  for (const k of ['id', 'slug', 'ar', 'en', 'addressAr', 'addressEn']) if (isStr(r[k]) && !r[k].trim()) err(r, `${k} is empty`)
  if (ids.has(r.id)) err(r, 'duplicate id'); ids.add(r.id)
  if (slugs.has(r.slug)) err(r, 'duplicate slug'); slugs.add(r.slug)
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(r.slug)) err(r, `slug not ascii-kebab: ${r.slug}`)
  if (!data.cuisines[r.cuisine]) err(r, `unknown cuisine ${r.cuisine}`)
  if (!areaIds.has(r.area)) err(r, `unknown area ${r.area}`)
  if (!isNum(r.lat) || !isNum(r.lng) || r.lat < BOUNDS.minLat || r.lat > BOUNDS.maxLat || r.lng < BOUNDS.minLng || r.lng > BOUNDS.maxLng) err(r, `lat/lng outside Cairo/Giza/Alexandria: ${r.lat},${r.lng}`)
  const hotel = r.kind === 'hotel'
  if (r.kind !== undefined && !KINDS.includes(r.kind)) err(r, `bad kind ${r.kind}`)
  if (r.city !== undefined) {
    if (!cityIds.has(r.city)) err(r, `unknown city ${r.city}`)
    if (areaCity[r.area] && areaCity[r.area] !== r.city) err(r, `city ${r.city} ≠ area city ${areaCity[r.area]}`)
    const b = CITY_BOUNDS[r.city]
    if (b && (r.lat < b.minLat || r.lat > b.maxLat || r.lng < b.minLng || r.lng > b.maxLng)) err(r, `outside ${r.city}: ${r.lat},${r.lng}`)
  }
  if (hotel !== (r.cuisine === 'hotel')) err(r, 'hotel kind and cuisine disagree')
  if (!hotel && chainOf(r.en, r.ar, r.brand)) err(r, `international chain on the denylist: ${chainOf(r.en, r.ar, r.brand)}`)
  if (![1, 2, 3, 4].includes(r.price)) err(r, 'price must be 1-4')
  for (const k of ['avg', 'rating', 'ratingCount', 'visits', 'since']) if (!isNum(r[k])) err(r, `${k} must be a number`)
  if (r.rating < 0 || r.rating > 5) err(r, 'rating out of range')
  // google may be null for real places (live Google Places only), else number
  if (!(r.google === null || isNum(r.google))) err(r, 'google must be number|null')
  if (!(r.googleCount === null || isNum(r.googleCount))) err(r, 'googleCount must be number|null')
  if (typeof r.isNew !== 'boolean') err(r, 'isNew must be boolean')
  if (!Array.isArray(r.hours) || r.hours.length !== 7) err(r, 'hours must have 7 entries')
  else for (const h of r.hours) {
    if (!Array.isArray(h) || h.length !== 2 || !isInt(h[0]) || !isInt(h[1])) { err(r, `bad hours entry ${JSON.stringify(h)}`); continue }
    const [o, c] = h
    if (o < 0 || o >= 1440 || c < 0 || c > 2880 || (c !== 0 && c <= o) ) err(r, `implausible hours ${o}-${c}`)
  }
  if (!Array.isArray(r.moods) || r.moods.some((m) => !MOODS.includes(m))) err(r, 'bad moods')
  if (!Array.isArray(r.amenities) || r.amenities.some((m) => !AMENITIES.includes(m))) err(r, 'bad amenities')
  if (r.delivery !== null && !(isNum(r.delivery?.fee) && isNum(r.delivery?.eta) && isNum(r.delivery?.min))) err(r, 'bad delivery')
  if (!img(r.cover)) err(r, `missing cover photo ${r.cover}`)
  if (!Array.isArray(r.gallery) || !r.gallery.length) err(r, 'empty gallery')
  else for (const g of r.gallery) if (!img(g)) err(r, `missing gallery photo ${g}`)
  if (!Array.isArray(r.offers)) err(r, 'offers must be array')
  else for (const o of r.offers) {
    if (!isStr(o.id) || !OFFER_KINDS.includes(o.kind) || !isNum(o.value) || !isStr(o.ar) || !isStr(o.en) || !isStr(o.code) || !Array.isArray(o.days) || !isNum(o.endsInDays)) err(r, `bad offer ${o.id}`)
  }
  if (!Array.isArray(r.busy) || r.busy.length !== 24 || r.busy.some((v) => !isNum(v) || v < 0 || v > 100)) err(r, 'busy must be 24 numbers 0-100')
  if (r.photos !== undefined) {
    if (!Array.isArray(r.photos)) err(r, 'photos must be array')
    else for (const ph of r.photos) {
      if (!isStr(ph.url) || !ph.url.startsWith('https://commons.wikimedia.org/wiki/Special:FilePath/')) err(r, `photo must be a Commons FilePath URL: ${ph.url}`)
      if (!isStr(ph.page) || !ph.page.startsWith('https://commons.wikimedia.org/wiki/File:')) err(r, 'photo needs its Commons page')
      if (!isStr(ph.license) || !LICENSE_OK.test(ph.license)) err(r, `photo licence not reusable: ${ph.license}`)
    }
    if (r.sample && r.sample.photos !== !r.photos.length) err(r, 'sample.photos must be true exactly when there is no real photo')
  }
  if (r.logo != null && !(isStr(r.logo.url) && /^https:\/\//.test(r.logo.url) && ['website', 'wikidata'].includes(r.logo.source))) err(r, 'bad logo')
  if (r.menuUrl != null && !(isStr(r.menuUrl) && /^https?:\/\//.test(r.menuUrl) && ['website', 'osm'].includes(r.menuUrlSource))) err(r, 'bad menuUrl')
  if (r.menuUrl && /elmenus|talabat|instagram|facebook|menuegypt/i.test(r.menuUrl)) err(r, `menu link from an aggregator/social site: ${r.menuUrl}`)
  if (r.website && /facebook\.com|instagram\.com|elmenus|talabat/i.test(r.website)) err(r, `website is a social/aggregator URL: ${r.website}`)
  if (r.socials != null) for (const [k, v] of Object.entries(r.socials)) if (!['facebook', 'instagram', 'twitter', 'tiktok'].includes(k) || !/^https:\/\//.test(v)) err(r, `bad social ${k}`)
  if (hotel && (r.delivery !== null || r.menu.length || r.offers.length)) err(r, 'hotels carry no menu, delivery or offers')
  if (r.stars != null && !(isNum(r.stars) && r.stars >= 1 && r.stars <= 7)) err(r, 'bad stars')
  if (!Array.isArray(r.reviews) || r.reviews.some((v) => !isStr(v.name) || !isStr(v.text) || !isNum(v.stars) || !isNum(v.daysAgo))) err(r, 'bad reviews')
  if (!Array.isArray(r.menu) || (!r.menu.length && !hotel)) err(r, 'empty menu')
  else for (const s of r.menu) {
    if (!isStr(s.ar) || !isStr(s.en) || !Array.isArray(s.items)) { err(r, 'bad menu section'); continue }
    for (const it of s.items) {
      if (itemIds.has(it.id)) err(r, `duplicate menu item id ${it.id}`); itemIds.add(it.id)
      if (!isStr(it.ar) || !isStr(it.en) || !isStr(it.descAr) || !isStr(it.descEn) || !isNum(it.price) || !isNum(it.kcal) || !Array.isArray(it.tags) || it.tags.some((t) => !TAGS.includes(t))) err(r, `bad menu item ${it.id}`)
      if (!img(it.img)) err(r, `missing dish photo ${it.img}`)
    }
  }
  // provenance (real-data build only)
  if (r.source) {
    if (r.source.kind !== 'osm' || !['node', 'way'].includes(r.source.type) || !isInt(r.source.id) || r.source.url !== `https://www.openstreetmap.org/${r.source.type}/${r.source.id}`) err(r, 'bad source')
    if (!['osm', 'estimated'].includes(r.hoursSource)) err(r, 'bad hoursSource')
    if (!r.sample || !(hotel ? ['ratings', 'price'] : ['menu', 'ratings', 'offers', 'reviews']).every((k) => r.sample[k] === true)) err(r, 'sample flags missing')
    if (typeof r.verified !== 'boolean') err(r, 'verified must be boolean')
    if (!(r.website === null || isStr(r.website))) err(r, 'website must be string|null')
  }
}

// ---- report
const rs = data.restaurants
const count = (list, f) => list.reduce((m, r) => ((m[f(r)] = (m[f(r)] ?? 0) + 1), m), {})
const table = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `  ${k.padEnd(18)} ${v}`).join('\n')
const kindOf = (r) => r.kind ?? (r.cuisine === 'hotel' ? 'hotel' : 'restaurant')
console.log(`${file}: ${rs.length} places, ${data.areas.length} areas, ${(data.cities ?? []).length} cities, ${Object.keys(data.cuisines).length} cuisines`)
if (data.cities) {
  console.log('per city × type:')
  for (const c of data.cities) {
    const inCity = rs.filter((r) => r.city === c.id)
    const k = count(inCity, kindOf)
    console.log(`  ${c.en.padEnd(11)} ${String(inCity.length).padStart(4)}  restaurants ${k.restaurant ?? 0}, cafés ${k.cafe ?? 0}, hotels ${k.hotel ?? 0}`)
  }
}
const food = rs.filter((r) => kindOf(r) !== 'hotel'), hotels = rs.filter((r) => kindOf(r) === 'hotel')
console.log(`totals: restaurants+cafés ${food.length}, hotels ${hotels.length}`)
console.log(`per area:\n${table(count(rs, (r) => r.area))}`)
console.log(`per cuisine:\n${table(count(rs, (r) => r.cuisine))}`)
if (rs.some((r) => r.source)) {
  const pct = (list, f) => `${String(list.filter(f).length).padStart(4)} (${String(Math.round((list.filter(f).length / Math.max(1, list.length)) * 100)).padStart(3)}%)`
  const row = (label, f) => console.log(`  ${label.padEnd(22)} ${pct(rs, f)}   food ${pct(food, f)}   hotels ${pct(hotels, f)}`)
  console.log('real-data coverage:            all              food              hotels')
  row('real opening hours', (r) => r.hoursSource === 'osm')
  row('real phone', (r) => r.phone)
  row('real website', (r) => r.website)
  row('social links', (r) => r.socials && Object.keys(r.socials).length)
  row('real photo (Commons)', (r) => r.photos?.length)
  row('logo', (r) => r.logo)
  row('menu link', (r) => r.menuUrl)
  row('stars (hotels)', (r) => r.stars)
  row('cuisine from OSM', (r) => r.cuisineSource === 'osm')
  row('address from addr:*', (r) => r.addressSource === 'osm')
  row('ar ≠ en name', (r) => r.ar !== r.en)
  row('verified (≥3 real)', (r) => r.verified)
  const chains = food.filter((r) => chainOf(r.en, r.ar, r.brand))
  console.log(`denylisted international chains among restaurants/cafés: ${chains.length}${chains.length ? ' — ' + chains.map((r) => r.en).join(', ') : ''}`)
  console.log('still SAMPLE (generated): menus & prices (food), Sufra ratings/reviews/visits, offers, popular times, moods, descriptions (food), delivery fee/ETA, photos where no Commons photo')
}
if (errors.length) {
  console.error(`\n${errors.length} error(s):\n${errors.join('\n')}`)
  process.exit(1)
}
console.log('\nOK: schema valid')

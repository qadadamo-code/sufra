// Enriches the OSM places in data/osm-places.json with REAL media and links,
// all keyless and from the place's own public sources:
//
//  1. Wikidata (for places with an OSM `wikidata` tag): P18 image, P154 logo,
//     P856 official website. Brand entities (`brand:wikidata`) are looked up too
//     so build-real-data.mjs can drop international food chains (P17 country /
//     P495 country of origin / P159 HQ not Egypt).
//  2. Wikimedia Commons photos (P18 / OSM `image` / `wikimedia_commons` File:…):
//     only the file name + author/licence from the imageinfo extmetadata (queried
//     through the Wikidata API, which serves the shared Commons repository and is
//     less rate-limited than commons.wikimedia.org). Only reusable licences
//     (CC0, CC BY, CC BY-SA, public domain) are kept. The site links the file via
//     Special:FilePath — nothing is rehosted.
//  3. The place's own website (OSM `website`, else P856): its declared icon
//     (<link rel="apple-touch-icon"|"icon">, else /favicon.ico), verified to load
//     as an image, and a menu link when the site clearly exposes one (a same-site
//     link to /menu, "المنيو", "Menu", or schema.org hasMenu / Menu JSON-LD; or
//     the OSM `website:menu` tag). Social-media URLs are never used as websites.
//     elmenus / Talabat / Instagram etc. are never scraped.
//
// Output: data/enrichment.json  { fetchedAt, places: { "node/123": {...} }, brands: { Q…: {...} } }
// Everything is cached in $ENRICH_CACHE (default: <tmp>/sufra-enrich-cache) so reruns are offline.
//
// Usage: ENRICH_CACHE=/path node scripts/enrich-media.mjs [--refresh] [--no-web]
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SOCIAL_HOST, AGGREGATOR_HOST, hostOf } from './chains.mjs'

const UA = 'SufraBuild/0.2 (https://sufra-planet-crm.vercel.app)'
const CACHE = process.env.ENRICH_CACHE ?? join(tmpdir(), 'sufra-enrich-cache')
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const sha = (s) => createHash('sha1').update(s).digest('hex').slice(0, 20)

const SOCIAL = SOCIAL_HOST
const AGGREGATOR = AGGREGATOR_HOST

// ---------------------------------------------------------------- cached HTTP
async function cached(kind, key, fn) {
  const file = join(CACHE, kind, `${sha(key)}.json`)
  if (!args.refresh && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  const v = await fn()
  if (v !== undefined) { mkdirSync(join(CACHE, kind), { recursive: true }); writeFileSync(file, JSON.stringify(v)) }
  return v
}

// Wikimedia: ≥ 1.5 s between calls, exponential backoff on 429/5xx.
let lastWm = 0
async function wm(url) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const wait = lastWm + 1500 - Date.now()
    if (wait > 0) await sleep(wait)
    lastWm = Date.now()
    let res
    try { res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } }) } catch (e) { await sleep(3000 * (attempt + 1)); continue }
    if (res.status === 429 || res.status >= 500) {
      const ra = Number(res.headers.get('retry-after')) || 0
      const back = Math.max(ra * 1000, 4000 * 2 ** attempt)
      console.warn(`  wikimedia HTTP ${res.status}, backing off ${Math.round(back / 1000)}s`)
      await sleep(back)
      continue
    }
    if (!res.ok) return null
    return res.json()
  }
  return null
}

async function web(url, { timeout = 12000, max = 1_500_000, accept = 'text/html,application/xhtml+xml' } = {}) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), timeout)
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'ar,en;q=0.8' }, redirect: 'follow', signal: ac.signal })
    const type = res.headers.get('content-type') ?? ''
    const reader = res.body?.getReader()
    let size = 0
    const chunks = []
    if (reader) for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      chunks.push(value)
      if (size > max) { ac.abort(); break }
    }
    const buf = Buffer.concat(chunks)
    return { ok: res.ok, status: res.status, url: res.url || url, type, buf }
  } catch (e) {
    return { ok: false, status: 0, url, type: '', buf: Buffer.alloc(0), error: String(e?.name ?? e) }
  } finally {
    clearTimeout(t)
  }
}

// ---------------------------------------------------------------- Wikidata
const commonsName = (v) => {
  if (!v) return null
  let s = String(v).trim()
  try { s = decodeURIComponent(s) } catch { /* keep */ }
  const m = s.match(/(?:commons\.wikimedia\.org\/wiki\/|^)(?:File|Image):(.+)$/i) || s.match(/upload\.wikimedia\.org\/wikipedia\/commons\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/?#]+)/i)
  return m ? m[1].replace(/_/g, ' ').trim() : null
}
const claimVals = (ent, p) => (ent?.claims?.[p] ?? []).filter((c) => c.rank !== 'deprecated').map((c) => c.mainsnak?.datavalue?.value).filter((v) => v != null)

async function entities(ids) {
  const out = {}
  const todo = [...new Set(ids)].filter((q) => /^Q\d+$/.test(q))
  for (let i = 0; i < todo.length; i += 50) {
    const batch = todo.slice(i, i + 50)
    const key = batch.join('|')
    const j = await cached('wd', key, () => wm(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims|labels|sitelinks&languages=ar|en&ids=${key}`))
    for (const [q, e] of Object.entries(j?.entities ?? {})) out[q] = e
    console.log(`  wikidata entities ${Math.min(i + 50, todo.length)}/${todo.length}`)
  }
  return out
}

const LICENSE_OK = /^(cc0|cc[- ]by(?:[- ]sa)?(?:[- ]\d\.\d)?(?:[- ][a-z]{2,3})?|public domain|pd(?:[- ].*)?|attribution|cc[- ]by[- ]\d\.\d)$/i
const stripHtml = (s) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim()

async function commonsInfo(files) {
  const out = {}
  const todo = [...new Set(files)]
  for (let i = 0; i < todo.length; i += 40) {
    const batch = todo.slice(i, i + 40)
    const titles = batch.map((f) => `File:${f}`).join('|')
    const j = await cached('commons', titles, () => wm(`https://www.wikidata.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=extmetadata|size|mime&iiextmetadatafilter=Artist|LicenseShortName|LicenseUrl|Credit|AttributionRequired|UsageTerms&titles=${encodeURIComponent(titles)}`))
    const norm = Object.fromEntries((j?.query?.normalized ?? []).map((n) => [n.to, n.from]))
    for (const p of Object.values(j?.query?.pages ?? {})) {
      const ii = p.imageinfo?.[0]
      if (!ii) continue
      const name = (norm[p.title] ?? p.title).replace(/^File:/, '')
      const md = ii.extmetadata ?? {}
      const license = stripHtml(md.LicenseShortName?.value)
      out[name.replace(/_/g, ' ')] = {
        file: p.title.replace(/^File:/, ''),
        width: ii.width, height: ii.height, mime: ii.mime,
        author: stripHtml(md.Artist?.value).slice(0, 120) || null,
        license,
        licenseUrl: md.LicenseUrl?.value ?? null,
        ok: LICENSE_OK.test(license) && /^image\/(jpeg|png|webp)$/.test(ii.mime ?? '') && (ii.width ?? 0) >= 400,
      }
    }
    console.log(`  commons file info ${Math.min(i + 40, todo.length)}/${todo.length}`)
  }
  return out
}

// ---------------------------------------------------------------- websites
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))
  return m ? (m[2] ?? m[3] ?? m[4] ?? '').trim() : null
}
const abs = (href, base) => { try { const u = new URL(href.replace(/&amp;/g, '&'), base); return /^https?:$/.test(u.protocol) ? u.href : null } catch { return null } }

function iconCandidates(html, base) {
  const out = []
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = (attr(tag, 'rel') ?? '').toLowerCase()
    if (!/(^|\s)(icon|apple-touch-icon|apple-touch-icon-precomposed|shortcut)(\s|$)/.test(rel) || /mask-icon/.test(rel)) continue
    const href = attr(tag, 'href')
    if (!href || href.startsWith('data:')) continue
    const u = abs(href, base)
    if (!u) continue
    const size = Math.max(0, ...(attr(tag, 'sizes') ?? '').split(/\s+/).map((s) => Number(s.split('x')[0]) || 0))
    const apple = rel.includes('apple-touch-icon')
    const svg = /\.svg(\?|$)/i.test(u) || /svg/.test(attr(tag, 'type') ?? '')
    out.push({ u, score: (apple ? 180 : 0) + Math.min(size, 256) + (svg ? 60 : 0) + (/\.ico(\?|$)/i.test(u) ? -40 : 0) })
  }
  // og:image is often a big banner, not a logo — not used.
  out.sort((a, b) => b.score - a.score)
  return out.map((x) => x.u)
}

const MENU_TEXT = /^(?:our\s+)?(?:food\s+|full\s+|the\s+)?menus?(?:\s+&.*)?$|^(?:المنيو|منيو|القائمة|قائمة الطعام|المينيو)$/i
function menuLink(html, base) {
  const host = hostOf(base)
  // schema.org JSON-LD: hasMenu / menu / @type Menu
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const j = JSON.parse(m[1].trim())
      const all = [j].flat().flatMap((x) => (x?.['@graph'] ? x['@graph'] : [x]))
      for (const x of all) {
        const v = x?.hasMenu ?? x?.menu
        const u = typeof v === 'string' ? v : v?.url ?? v?.['@id']
        if (u && abs(u, base) && !AGGREGATOR.test(hostOf(abs(u, base)))) return { url: abs(u, base), how: 'json-ld' }
        if (x?.['@type'] === 'Menu' && x.hasMenuSection) return { url: base, how: 'json-ld-menu' }
      }
    } catch { /* not json */ }
  }
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]{0,200}?)<\/a>/gi)) {
    const href = attr(m[1], 'href')
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) continue
    const u = abs(href, base)
    if (!u) continue
    const h = hostOf(u)
    if (SOCIAL.test(h) || AGGREGATOR.test(h)) continue
    const text = stripHtml(m[2])
    const path = new URL(u).pathname.toLowerCase()
    const sameSite = h === host || h.endsWith(`.${host}`) || host.endsWith(`.${h}`)
    if (sameSite && (/\/(menu|menus|our-menu|food-menu|the-menu|carte|al-menu)(\/|\.|$)/.test(path) || MENU_TEXT.test(text))) return { url: u, how: 'link' }
    if (/\.pdf($|\?)/.test(path) && /menu|منيو/i.test(`${path} ${text}`)) return { url: u, how: 'pdf' }
  }
  return null
}

async function checkImage(u) {
  return cached('img', u, async () => {
    const r = await web(u, { timeout: 10000, max: 600_000, accept: 'image/*' })
    const isImg = /^image\//i.test(r.type) || (/\.ico(\?|$)/i.test(u) && r.buf.length > 0 && !/^\s*</.test(r.buf.subarray(0, 64).toString()))
    return { ok: r.ok && isImg && r.buf.length >= 100, status: r.status, type: r.type, bytes: r.buf.length, final: r.url }
  })
}

async function site(url) {
  return cached('site', url, async () => {
    const r = await web(url)
    if (!r.ok || !/html/i.test(r.type)) return { ok: false, status: r.status, error: r.error ?? null }
    const html = r.buf.toString('utf8')
    const final = r.url
    if (SOCIAL.test(hostOf(final)) || AGGREGATOR.test(hostOf(final))) return { ok: false, status: r.status, redirectedTo: final }
    let icon = null
    for (const u of [...iconCandidates(html, final), abs('/favicon.ico', final)].filter(Boolean).slice(0, 4)) {
      const c = await checkImage(u)
      if (c.ok) { icon = u; break }
    }
    const menu = menuLink(html, final)
    const title = stripHtml(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').slice(0, 120) || null
    return { ok: true, final, icon, menu, title }
  })
}

async function pool(items, n, fn) {
  let i = 0
  const run = async () => { while (i < items.length) { const k = i++; await fn(items[k], k) } }
  await Promise.all(Array.from({ length: n }, run))
}

// ---------------------------------------------------------------- main
async function main() {
  mkdirSync(CACHE, { recursive: true })
  const src = JSON.parse(readFileSync('data/osm-places.json', 'utf8'))
  const named = src.places.filter((p) => p.tags.name || p.tags['name:ar'] || p.tags['name:en'])
  const qids = named.map((p) => p.tags.wikidata).filter(Boolean)
  const brandQids = src.places.flatMap((p) => [p.tags['brand:wikidata'], p.tags['operator:wikidata']]).filter(Boolean).flatMap((v) => v.split(';').map((s) => s.trim()))
  console.log(`${named.length} named places; ${qids.length} with wikidata, ${new Set(brandQids).size} brand entities`)

  const ents = await entities([...qids, ...brandQids])
  // countries referenced by brand HQs (P159 is a city → resolve its P17)
  const hqCities = Object.values(ents).flatMap((e) => claimVals(e, 'P159').map((v) => v.id)).filter(Boolean)
  const cityEnts = await entities(hqCities.filter((q) => !ents[q]))
  const allEnts = { ...ents, ...cityEnts }

  const brands = {}
  for (const q of new Set(brandQids)) {
    const e = allEnts[q]
    if (!e) continue
    const countries = new Set([...claimVals(e, 'P17'), ...claimVals(e, 'P495')].map((v) => v.id))
    for (const hq of claimVals(e, 'P159')) for (const c of claimVals(allEnts[hq.id], 'P17')) countries.add(c.id)
    brands[q] = { label: e.labels?.en?.value ?? e.labels?.ar?.value ?? q, countries: [...countries], egyptian: countries.has('Q79'), foreign: countries.size > 0 && !countries.has('Q79') }
  }

  // photos & logos
  const want = new Map() // place key → { photos: [file], logo: file, website }
  for (const p of named) {
    const t = p.tags
    const key = `${p.type}/${p.id}`
    const e = t.wikidata ? allEnts[t.wikidata] : null
    const photos = [commonsName(t.image), commonsName(t.wikimedia_commons), ...claimVals(e, 'P18').map(commonsName)].filter(Boolean)
    const logo = claimVals(e, 'P154').map(commonsName).find(Boolean) ?? null
    const site = claimVals(e, 'P856').find((v) => typeof v === 'string') ?? null
    if (photos.length || logo || site) want.set(key, { photos: [...new Set(photos)].slice(0, 4), logo, wdWebsite: site })
  }
  const files = [...want.values()].flatMap((w) => [...w.photos, ...(w.logo ? [w.logo] : [])])
  const info = await commonsInfo(files)

  // websites (food + hotels), skipping social/aggregator URLs
  const sites = new Map()
  for (const p of named) {
    const t = p.tags
    const key = `${p.type}/${p.id}`
    for (const raw of [t.website, t['contact:website'], t.url, want.get(key)?.wdWebsite]) {
      if (!raw) continue
      let u = String(raw).split(';')[0].trim()
      if (!/^https?:\/\//i.test(u)) u = `https://${u}`
      const h = hostOf(u)
      if (!h || SOCIAL.test(h) || AGGREGATOR.test(h)) continue
      sites.set(key, u)
      break
    }
  }
  const siteRes = {}
  if (!args['no-web']) {
    const urls = [...new Set(sites.values())]
    console.log(`checking ${urls.length} websites for icons and menus…`)
    let done = 0
    await pool(urls, 6, async (u) => {
      siteRes[u] = await site(u)
      if (++done % 25 === 0) console.log(`  websites ${done}/${urls.length}`)
    })
  }

  const places = {}
  const fp = (f) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(f.replace(/ /g, '_'))}`
  for (const p of named) {
    const key = `${p.type}/${p.id}`
    const w = want.get(key)
    const s = sites.has(key) ? siteRes[sites.get(key)] : null
    const t = p.tags
    const rec = {}
    if (w) {
      const photos = w.photos.map((f) => info[f.replace(/_/g, ' ')]).filter((x) => x?.ok).map((x) => ({
        url: `${fp(x.file)}?width=800`,
        page: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(x.file.replace(/ /g, '_'))}`,
        author: x.author, license: x.license, licenseUrl: x.licenseUrl,
      }))
      if (photos.length) rec.photos = photos
      const li = w.logo ? info[w.logo.replace(/_/g, ' ')] : null
      if (li && (LICENSE_OK.test(li.license) || /^image\/(svg|png)/.test(li.mime ?? ''))) rec.logo = { url: `${fp(li.file)}?width=160`, source: 'wikidata', page: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(li.file.replace(/ /g, '_'))}`, license: li.license, author: li.author }
      if (w.wdWebsite) rec.wdWebsite = w.wdWebsite
    }
    if (s?.ok) {
      rec.site = { url: sites.get(key), final: s.final }
      if (s.icon && !rec.logo) rec.logo = { url: s.icon, source: 'website' }
      if (s.menu) rec.menu = { url: s.menu.url, how: s.menu.how, source: 'website' }
    } else if (sites.has(key)) rec.siteDown = true
    const osmMenu = t['website:menu'] || t['menu:url']
    if (osmMenu && !rec.menu) {
      let u = osmMenu.split(';')[0].trim()
      if (!/^https?:\/\//i.test(u)) u = `https://${u}`
      if (!SOCIAL.test(hostOf(u)) && !AGGREGATOR.test(hostOf(u))) rec.menu = { url: u, how: 'osm-tag', source: 'osm' }
    }
    if (Object.keys(rec).length) places[key] = rec
  }
  writeFileSync('data/enrichment.json', JSON.stringify({ fetchedAt: new Date().toISOString(), places, brands }, null, 0))
  const vals = Object.values(places)
  console.log(`wrote data/enrichment.json: ${vals.length} places; photos ${vals.filter((v) => v.photos).length}, logos ${vals.filter((v) => v.logo).length} (website ${vals.filter((v) => v.logo?.source === 'website').length}), menu links ${vals.filter((v) => v.menu).length}, sites down ${vals.filter((v) => v.siteDown).length}; brands ${Object.keys(brands).length} (foreign ${Object.values(brands).filter((b) => b.foreign).length})`)
}

main().catch((e) => { console.error(e); process.exit(1) })

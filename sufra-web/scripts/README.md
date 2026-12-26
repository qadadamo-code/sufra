# Data scripts

`data/restaurants.json` (`{ attribution, areas[], cuisines{}, restaurants[] }`) is what the site imports
(`src/lib/data.ts`). It can be built two ways.

## 1. Real places: OpenStreetMap + Wikidata/Commons + the places' own websites (default)

Egyptian restaurants & cafés plus hotels in **Cairo, Giza and Alexandria** (currently 400 restaurants+cafés
and 90 hotels: Cairo 240, Giza 130, Alexandria 120).

```sh
OSM_CACHE=/tmp/osm-cache        node scripts/fetch-osm.mjs      # → data/osm-places.json  (~130 requests, ≤ 1/s)
ENRICH_CACHE=/tmp/enrich-cache  node scripts/enrich-media.mjs   # → data/enrichment.json  (Wikidata, Commons, websites)
node scripts/build-real-data.mjs                                 # → data/restaurants.json (offline, deterministic)
node scripts/validate-data.mjs                                   # schema checks + coverage report (exit 1 on errors)
```

All network access is keyless. Every script identifies itself with the User-Agent
`SufraBuild/0.2 (https://sufra-planet-crm.vercel.app)` and caches raw responses (rerun = offline; `--refresh` re-downloads).

- **fetch-osm.mjs** tiles each box in `BOXES` (the Cairo areas, Giza: Haram/Pyramids and the Giza Nile bank,
  Alexandria: Anfoushi/Bahary, Raml Station/Mansheya, Sporting, Smouha, Stanley, Gleem, San Stefano, Sidi Bishr,
  Miami, Montaza) into ≤ 0.02° tiles and calls the OSM editing API `/api/0.6/map` (Overpass is blocked from the
  build machine); dense tiles are split in four. It keeps named `amenity=restaurant|cafe|fast_food|ice_cream`,
  `shop=bakery|pastry` and `tourism=hotel|guest_house|hostel` (ways → centroid) with a tag whitelist (contact,
  address, hours, stars, rooms, wikidata/wikipedia/image/wikimedia_commons, brand + brand:wikidata, website:menu…),
  plus thinned named-street points used for addresses. ≤ 1 request/s, back-off on 429.
- **enrich-media.mjs** (all optional; the build works without `data/enrichment.json`):
  - Wikidata `wbgetentities` (50 ids/request, ≥ 1.5 s apart, exponential back-off) for places with a `wikidata`
    tag → P18 image, P154 logo, P856 website; and for every `brand:wikidata` → country (P17/P495, or the HQ's
    country via P159) so the build can drop **international food chains**.
  - Wikimedia Commons file info (author `Artist`, `LicenseShortName`, `LicenseUrl`) for P18 / OSM `image` /
    `wikimedia_commons` files, queried through the Wikidata API (it serves the shared Commons repository and is
    not rate-limited like commons.wikimedia.org). Only CC0 / CC BY / CC BY-SA / public-domain JPEG/PNG/WebP
    ≥ 400 px are kept. Stored: `Special:FilePath/<file>?width=800` + Commons page + author + licence. Nothing is
    rehosted; the site shows the credit on/next to each photo.
  - Each place's own website (OSM `website`/`contact:website`/`url`, else P856; social and aggregator URLs are
    skipped): the declared `<link rel="apple-touch-icon"|"icon">` (else `/favicon.ico`), **verified to load as an
    image**, stored as the logo URL (shown small, monogram fallback; known platform default icons are ignored);
    and a menu link when the site clearly exposes one (same-site `/menu` link or "Menu"/"المنيو" link text,
    schema.org `hasMenu`/`Menu` JSON-LD, a menu PDF) — or the OSM `website:menu` tag. elmenus, Talabat,
    menuegypt, Instagram, Facebook… are never scraped or used as menus.
- **build-real-data.mjs** filters (nameless, disused/closed, non-food, junk `tourism=*` names, duplicates by name
  within 150 m), **drops international food/coffee chains** — the maintained `CHAIN_DENYLIST` in `chains.mjs`
  (KFC, McDonald's, Burger King, Pizza Hut, Domino's, Papa John's, Hardee's, Subway, Starbucks, Costa, Cinnabon,
  Krispy Kreme, Dunkin', Chili's, Applebee's, TGI Fridays, Johnny Rockets, Hard Rock, Texas Chicken, Popeyes,
  Little Caesars, Baskin Robbins, Dairy Queen, Caribou, Tim Hortons, Pinkberry, Fuddruckers, Paul, Ladurée, …)
  plus any `brand:wikidata` whose company is not Egyptian. International **hotel** chains (Marriott, Hilton,
  Four Seasons, Steigenberger…) are real hotels in Egypt and stay. It ranks by how much real information a place
  has (incl. real photo/logo/menu link), caps chains (3 branches by brand, 1 per area) and areas
  (`--perArea=32`, hotels `--perAreaHotels=10`), keeps `--max=400` restaurants+cafés and `--maxHotels=90` hotels.
  Per field:
  - **Real (OSM):** names, `lat`/`lng`, `area` + `city` (`cairo` | `giza` | `alex`; Dokki, Mohandessin, Sheikh Zayed,
    6th of October and Haram are Giza), address (`addressSource`), cuisine, `hours` (`hoursSource: "osm"` or
    `"estimated"`), `phone`, `website` (never a social URL), `socials` (facebook/instagram/x/tiktok), `email`,
    `brand`, `kind` (`restaurant` | `cafe` | `hotel`), hotels' `stars` / `rooms` / `stayType`, real amenity tags.
  - **Real (enrichment):** `photos[]` (Commons, with author/licence), `logo` (`source: "website" | "wikidata"`),
    `menuUrl` (`menuUrlSource: "website" | "osm"`).
  - **Sample (generated, deterministic, flagged in `sample`):** menus & prices, Sufra ratings/reviews/visits,
    offers, popular times, moods, descriptions (restaurants), delivery fee/ETA, `since`, sampled amenities, and the
    stock photos (`cover`/`gallery`, labelled "صورة تعبيرية" on the site; `sample.photos` is false only when a real
    Commons photo exists). Hotels carry **no** menu, delivery, offers or reviews.
  - `google` / `googleCount` stay `null`: the site uses no Google key. Google Maps appears only keyless: a
    click-to-load `output=embed` map per place and "Open in Google Maps" / "Directions" links.
  - Provenance: `source: { kind: "osm", type, id, url }`, `verified`, `openingHoursRaw`, `osmType`, `lastEdited`.
- **validate-data.mjs** checks the schema, city bounds, area↔city, Commons URLs + reusable licences, logo/menu
  shapes, no social/aggregator website or menu, hotels without menus, and **0 denylisted chains**; it prints counts
  per city × type and coverage (phone / website / socials / hours / real photo / logo / menu link / stars).

`data/restaurants.json` is ~2.2 MB raw (~280 KB gzipped in the bundle); if it grows past ~2.5 MB, split the
generated menus/reviews into a lazily loaded file.

### The live map

`src/components/sufra/map/MapLibreEngine.tsx`: MapLibre GL JS (pinned `maplibre-gl@6.19.0`) with the free,
keyless **OpenFreeMap** vector styles (`liberty`, `dark` in dark mode), Arabic labels (`name:ar` → `name`) or
English, category pins, clustering, user dot, cooperative gestures. Attribution "© OpenFreeMap © OpenStreetMap
contributors" is always visible. Without WebGL or when tiles are unreachable the drawn offline map is used.

### Licence obligations (ODbL 1.0)

OpenStreetMap data is © OpenStreetMap contributors and licensed under the
[Open Database Licence](https://opendatacommons.org/licenses/odbl/1-0/). Using it here requires:

1. **Attribution** wherever the data is shown: “Place data © OpenStreetMap contributors (ODbL)”
   linking to <https://www.openstreetmap.org/copyright>. The strings are exported from
   `src/data/osm-attribution.ts` (`OSM_ATTRIBUTION`) and stored in `restaurants.json` → `attribution`.
2. **Share-alike** for the derived database: `data/osm-places.json` and `data/restaurants.json` are
   derivatives of OSM. If they (or a database made from them) are distributed publicly, they must be
   offered under ODbL, with this file documenting how they were produced. Mixing in sample data does not
   change that; the generated sample fields are our own and may be shared under the same terms.
3. **Wikimedia Commons photos** keep their own licence: show author + licence + a link to the file page next to
   the photo (done on cards and place pages). **Logos** are linked from each place's own site, not copied.
4. Keep the OSM API usage policy: identify the client (User-Agent), stay ≤ 1 request/s, use the cache
   instead of re-downloading, and never bulk-scrape — refresh at most occasionally.

## 1b. Egypt-wide places (OSM extract + Overture Maps)

Adds restaurants, cafés, cafeterias (كافتيريا) and ahwas (قهوة بلدي) in all 27 governorates on top of the
Cairo/Giza/Alex base. No Overpass (rate-limited); everything comes from bulk, freely licensed files:

```sh
pip install osmium duckdb shapely
# 1. OSM Egypt extract (ODbL): https://download.openstreetmap.fr/extracts/africa/egypt-latest.osm.pbf
# 2. Overture Maps places (CDLA-Permissive-2.0 / Apache-2.0 / CC0 by upstream), read over HTTPS by DuckDB
python3 scripts/extract-egypt.py --pbf egypt-latest.osm.pbf --overture 2026-12-16.0 --min-confidence 0.5 --out egypt-raw.json
node scripts/build-real-data.mjs                      # Cairo/Giza/Alex base (as above)
node scripts/build-egypt.mjs --raw=egypt-raw.json     # adds the rest, writes data/restaurants.json
```

- `extract-egypt.py` assigns each point its governorate from OSM `admin_level=4` boundaries and keeps food
  places (OSM `amenity=restaurant|cafe|fast_food|…`, Overture restaurant/café/coffee shop/cafeteria/hookah…)
  plus settlements (for area names).
- `build-egypt.mjs` classifies (ahwa / cafeteria / café / restaurant), drops closed, non-food, chain and
  page-like names, de-duplicates within 200 m, caps per area and per chain, and picks the best-attested
  places up to `--restaurants=2500 --cafes=1200 --cafeterias=600 --ahwas=600`. Real fields only: name,
  location, phone/website/socials when listed, the place's own address. No menus, prices, ratings, hours
  or photos are invented; Overture places are «لم يتم التأكد» unless confidence ≥ 0.9 with a phone.
- The JSON is compact: fields equal to `defaults` are dropped and `source` is a short code (`n123` = OSM
  node, `ov:meta` = Overture + upstream). `src/lib/data.ts` (`hydrate`) restores them on load.
- Credit: each Overture place page names Overture Maps + its upstream dataset and licence; the footer and
  About page credit both sources.

## 2. Fictional fallback

```sh
node scripts/gen-data.mjs           # 120 invented restaurants → data/restaurants.json (seeded)
```

`gen-data.mjs` still works standalone (byte-identical output) and exports its helpers, word lists and
`setSeed()`; `build-real-data.mjs` imports them (and the menu templates in `menus.mjs`) for the sample
fields. Note: this overwrites `data/restaurants.json`; rerun `build-real-data.mjs` to restore the real data.


#!/usr/bin/env python3
"""Real food & drink places across Egypt from two free, open datasets.

  * OpenStreetMap — the Egypt extract (download.openstreetmap.fr/extracts/africa/egypt-latest.osm.pbf), ODbL.
  * Overture Maps Foundation "places" (release given by --overture-release), read straight from the public
    bucket with DuckDB; sources are Meta, Microsoft, Foursquare, AllThePlaces… under CDLA-Permissive-2.0 /
    Apache-2.0 / CC0 (per-record licence kept in `license`).

Writes a compact JSON (places + governorates + named settlements) that scripts/build-egypt.mjs turns into
site records. Nothing is invented here: every field is copied from one of the two sources.

  pip install osmium duckdb shapely
  python3 scripts/extract-egypt.py --pbf egypt-latest.osm.pbf --overture egypt_places.parquet --out /tmp/egypt-raw.json
  (--overture can also be the release id, e.g. 2026-12-16.0, to read the bucket directly — ~70 MB is fetched)
"""
import argparse, json, re, sys
import osmium, duckdb
from shapely import wkb as swkb
from shapely.geometry import Point
from shapely.strtree import STRtree

ap = argparse.ArgumentParser()
ap.add_argument('--pbf', required=True)
ap.add_argument('--overture', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--min-confidence', type=float, default=0.6)
a = ap.parse_args()

# ---------------------------------------------------------------- governorates (OSM admin_level=4)
govs = []
fab = osmium.geom.WKBFactory()
for o in osmium.FileProcessor(a.pbf).with_areas(osmium.filter.TagFilter(('admin_level', '4'))).with_filter(osmium.filter.EntityFilter(osmium.osm.AREA)):
    t = o.tags
    if t.get('boundary') != 'administrative':
        continue
    try:
        g = swkb.loads(fab.create_multipolygon(o), hex=True)
    except Exception:
        continue
    en = t.get('name:en') or t.get('name')
    govs.append({'en': re.sub(r'\s*Governorate$', '', en or '').strip(), 'ar': re.sub(r'^محافظة\s*', '', t.get('name:ar') or t.get('name') or '').strip(), 'iso': t.get('ISO3166-2'), 'geom': g})
govs = [g for g in govs if g['iso'] and g['iso'].startswith('EG-')]
print('governorates', len(govs), file=sys.stderr)
tree = STRtree([g['geom'] for g in govs])
def gov_of(lng, lat):
    p = Point(lng, lat)
    for i in tree.query(p):
        if govs[i]['geom'].contains(p):
            return govs[i]['iso']
    return None

# ---------------------------------------------------------------- OSM places + settlements
FOOD = {'restaurant', 'cafe', 'fast_food', 'ice_cream', 'hookah_lounge', 'food_court'}
SETTLE = {'city', 'town', 'village', 'suburb', 'neighbourhood', 'quarter'}
KEEP = re.compile(r'^(name|name:ar|name:en|cuisine|opening_hours|phone|contact:phone|contact:mobile|phone:mobile|website|contact:website|contact:instagram|contact:facebook|facebook|instagram|addr:.*|outdoor_seating|internet_access|wheelchair|delivery|takeaway|smoking|brand|brand:ar|brand:en|brand:wikidata|amenity|disused|was:.*|email|contact:email|wikidata|image|wikimedia_commons|website:menu|shisha|check_date)$')
places, settlements = [], []
fp = osmium.FileProcessor(a.pbf).with_locations().with_filter(osmium.filter.KeyFilter('amenity', 'place'))
for o in fp:
    t = dict(o.tags)
    if o.is_node():
        lat, lng = o.location.lat, o.location.lon
    elif o.is_way():
        try:
            pts = [(n.lon, n.lat) for n in o.nodes if n.location.valid()]
        except Exception:
            continue
        if not pts:
            continue
        lng, lat = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
    else:
        continue
    if t.get('place') in SETTLE and o.is_node() and (t.get('name:ar') or t.get('name')):
        settlements.append({'type': t['place'], 'ar': t.get('name:ar') or t.get('name'), 'en': t.get('name:en') or '', 'lat': round(lat, 5), 'lng': round(lng, 5), 'pop': t.get('population'), 'gov': gov_of(lng, lat)})
        continue
    if t.get('amenity') not in FOOD:
        continue
    if not (t.get('name') or t.get('name:ar') or t.get('name:en')):
        continue
    g = gov_of(lng, lat)
    if not g:
        continue
    places.append({'src': 'osm', 'id': f"{'node' if o.is_node() else 'way'}/{o.id}", 'lat': round(lat, 6), 'lng': round(lng, 6), 'gov': g,
                   'version': getattr(o, 'version', None), 'timestamp': o.timestamp.isoformat() if o.timestamp else None,
                   'tags': {k: v for k, v in t.items() if KEEP.match(k)}})
print('osm places', len(places), 'settlements', len(settlements), file=sys.stderr)

# ---------------------------------------------------------------- Overture
con = duckdb.connect()
src = a.overture
if re.match(r'^\d{4}-\d{2}-\d{2}\.\d+$', src):
    con.execute("INSTALL httpfs; LOAD httpfs;")
    src = f"s3://overturemaps-us-west-2/release/{src}/theme=places/type=place/*"
CATS = ('restaurant', 'cafe', 'coffee_shop', 'casual_eatery', 'fast_food_restaurant')
TAX = ('hookah_bar', 'tea_room', 'juice_bar', 'cafeteria', 'sandwich_shop')
rows = con.execute(f"""
  select id, (bbox.ymin + bbox.ymax) / 2 lat, (bbox.xmin + bbox.xmax) / 2 lng, names.primary, names.common['ar'], names.common['en'], basic_category, taxonomy.primary,
         confidence, websites, socials, phones, emails, addresses[1].freeform, addresses[1].locality, brand.names.primary, brand.wikidata,
         operating_status, sources[1].dataset, sources[1].license, sources[1].update_time
  from read_parquet('{src}')
  where bbox.xmin between 24.6 and 37.0 and bbox.ymin between 21.9 and 31.8
    and addresses[1].country = 'EG' and confidence >= {a.min_confidence}
    and (operating_status is null or operating_status = 'open')
    and (basic_category in {CATS} or taxonomy.primary in {TAX})
    and taxonomy.primary not in ('internet_cafe', 'pet_cafe', 'cat_cafe')
""").fetchall()
n0 = len(places)
for r in rows:
    (oid, lat, lng, nm, nar, nen, basic, tax, conf, webs, socials, phones, emails, addr, loc, bname, bwd, status, ds, lic, upd) = r
    if not nm:
        continue
    g = gov_of(lng, lat)
    if not g:
        continue
    places.append({'src': 'overture', 'id': oid, 'lat': round(lat, 6), 'lng': round(lng, 6), 'gov': g, 'name': nm, 'nameAr': nar, 'nameEn': nen,
                   'basic': basic, 'tax': tax, 'confidence': round(conf, 3), 'websites': webs or [], 'socials': socials or [], 'phones': phones or [],
                   'emails': emails or [], 'address': addr, 'locality': loc, 'brand': bname, 'brandWikidata': bwd, 'dataset': ds, 'license': lic, 'updated': upd})
print('overture places', len(places) - n0, file=sys.stderr)

json.dump({'governorates': [{k: v for k, v in g.items() if k != 'geom'} | {'lat': round(g['geom'].representative_point().y, 4), 'lng': round(g['geom'].representative_point().x, 4)} for g in govs],
           'settlements': settlements, 'places': places}, open(a.out, 'w'), ensure_ascii=False)

/** Required attribution for the place data in data/restaurants.json (OpenStreetMap, ODbL 1.0). */
export const OSM_ATTRIBUTION = {
  ar: "بيانات الأماكن: © مساهمو OpenStreetMap (ODbL)",
  en: "Place data © OpenStreetMap contributors (ODbL)",
  url: "https://www.openstreetmap.org/copyright",
} as const;

/** The live map: vector tiles and style by OpenFreeMap, built from OpenStreetMap data (keyless, free). */
export const MAP_ATTRIBUTION = {
  html: '<a href="https://openfreemap.org" target="_blank" rel="noopener">© OpenFreeMap</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>',
  text: "© OpenFreeMap © OpenStreetMap contributors",
} as const;

/**
 * Real photos and logos come from Wikimedia Commons (via Wikidata / OSM tags). Each file keeps its own author
 * and licence (CC0, CC BY, CC BY-SA or public domain), shown next to the photo with a link to its Commons page.
 */
export const COMMONS_ATTRIBUTION = {
  ar: "الصور الحقيقية من ويكيميديا كومنز — المصوّر والرخصة مكتوبين على كل صورة",
  en: "Real photos from Wikimedia Commons — author and licence shown on each photo",
  url: "https://commons.wikimedia.org",
} as const;

/** Logos are the icons each place's own website declares (linked, not rehosted) or Wikidata logos. */
export const LOGO_NOTE = {
  ar: "اللوجو من موقع المكان الرسمي",
  en: "Logo from the place's own website",
} as const;

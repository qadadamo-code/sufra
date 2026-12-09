// Shared lists for the real-data pipeline (fetch → enrich → build → validate).
//
// CHAIN_DENYLIST: international food & coffee chains. Sufra lists Egyptian
// restaurants and cafés, so branches of these are dropped even when they are
// real places in Egypt. Matched against the OSM name / name:ar / name:en /
// brand (case- and diacritic-insensitive). build-real-data.mjs additionally
// drops any food place whose OSM `brand:wikidata` points to a company whose
// Wikidata country (P17 / P495 / P159 HQ) is not Egypt (see enrich-media.mjs).
// International HOTEL chains are fine: they are real hotels in Egypt.
//
// Add to the list when a new chain shows up in `validate-data.mjs` output.
export const CHAIN_DENYLIST = [
  // burgers / chicken / pizza
  ['KFC', /\bk\.?f\.?c\b|kentucky|كنتاكي|كي اف سي/],
  ["McDonald's", /mc ?donald|ماكدونالد|ماك دونالد/],
  ['Burger King', /burger ?king|برجر كينج|برغر كينغ|بيرجر كينج/],
  ['Pizza Hut', /pizza ?hut|بيتزا ?هت/],
  ["Domino's", /domino'?s|دومينوز/],
  ["Papa John's", /papa ?john|بابا ?جونز/],
  ["Hardee's", /hardee'?s|هارديز/],
  ['Subway', /\bsubway\b|صب ?واي/],
  ['Popeyes', /popeyes|بوبايز/],
  ['Texas Chicken', /texas chicken|church'?s chicken|تكساس تشيكن|تكساس شيكن/],
  ['Little Caesars', /little caesar|ليتل سيزر/],
  ["Wendy's", /\bwendy'?s\b|وينديز/],
  ["Carl's Jr.", /carl'?s jr|كارلز جونيور/],
  ['Shake Shack', /shake ?shack|شيك شاك/],
  ['Five Guys', /five guys|فايف جايز/],
  ['Johnny Rockets', /johnny rockets|جوني روكتس/],
  ['Fuddruckers', /fudd?ruckers|فادركرز|فدركرز/],
  ['Taco Bell', /taco bell|تاكو بيل/],
  ["Nando's", /nando'?s|ناندوز/],
  ['Pizza Inn', /pizza inn|بيتزا ان/],
  ['Sbarro', /sbarro|سبارو/],
  ["Arby's", /\barby'?s\b|أربيز/],
  ['Quiznos', /quiznos/],
  ['Burger Fuel', /burger ?fuel/],
  ['Steak Escape', /steak escape/],
  ['Debonairs', /debonairs/],
  // casual dining
  ["Chili's", /chili'?s|تشيليز|شيليز/],
  ["Applebee's", /applebee|أبلبيز|ابلبيز/],
  ["TGI Fridays", /t\.?g\.?i\.? ?friday|\bfridays\b|فرايديز/],
  ['Hard Rock Cafe', /hard rock|هارد روك/],
  ["P.F. Chang's", /p\.?\s?f\.? chang|بي اف تشانج/],
  ['The Cheesecake Factory', /cheesecake factory|تشيز كيك فاكتوري/],
  ['Texas Roadhouse', /texas roadhouse/],
  ['Outback Steakhouse', /outback steak/],
  ['Benihana', /benihana/],
  ['Wagamama', /wagamama/],
  ['Eataly', /\beataly\b/],
  ['Le Pain Quotidien', /pain quotidien/],
  ['Ladurée', /ladur(e|é)e|لادوريه/],
  ['Ruby Tuesday', /ruby tuesday/],
  ['Sizzler', /\bsizzler\b|سيزلر/],
  ['Coffeeshop Company', /coffeeshop company/],
  ['Mikel Coffee', /mikel coffee|ميكيل/],
  ['Paul', /^paul$|^paul (bakery|boulangerie|café|cafe)|^بول$/],
  // coffee / donuts / desserts
  ['Starbucks', /starbucks|ستاربكس|ستار بكس/],
  ['Costa Coffee', /\bcosta\b(?! ?rica)|كوستا/],
  ['Caribou Coffee', /caribou|كاريبو/],
  ['Tim Hortons', /tim hortons?|تيم هورتنز|تيم هورتن/],
  ['Second Cup', /second cup|سكند كب/],
  ["Gloria Jean's", /gloria jean/],
  ['The Coffee Bean & Tea Leaf', /coffee bean (&|and) tea leaf/],
  ['Dean & DeLuca', /dean (&|and) deluca/],
  ['Dunkin', /dunkin|دانكن/],
  ['Krispy Kreme', /krispy kreme|كريسبي كريم/],
  ['Cinnabon', /cinnabon|سينابون/],
  ["Auntie Anne's", /auntie anne/],
  ['Baskin Robbins', /baskin|باسكن/],
  ['Dairy Queen', /dairy queen|ديري كوين/],
  ['Pinkberry', /pinkberry|بينك بيري/],
  ['Cold Stone', /cold stone|كولد ستون/],
  ['Häagen-Dazs', /h(a|ä)agen|هاجن داز/],
  ['Magnolia Bakery', /magnolia bakery/],
  ['Joe & the Juice', /joe (&|and) the juice/],
  ['Mado', /^mado\b|مادو/],
  ['Simit Sarayı', /simit saray/],
  ['Kahve Dünyası', /kahve d(u|ü)nyas/],
  ['Lavazza', /^lavazza/],
  ['Nespresso', /nespresso/],
]

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim()

/** The chain a place belongs to (by its names/brand), or null. */
export function chainOf(...names) {
  for (const raw of names) {
    const s = fold(raw)
    if (!s) continue
    for (const [label, re] of CHAIN_DENYLIST) if (re.test(s)) return label
  }
  return null
}

// URLs that are not a place's "own website"
export const SOCIAL_HOST = /(^|\.)(facebook\.com|fb\.com|fb\.me|instagram\.com|instagr\.am|twitter\.com|x\.com|tiktok\.com|linktr\.ee|wa\.me|whatsapp\.com|youtube\.com|t\.me|snapchat\.com|linkedin\.com)$/i
export const AGGREGATOR_HOST = /(^|\.)(elmenus\.com|talabat\.com|otlob\.com|tripadvisor\.[a-z.]+|booking\.com|google\.[a-z.]+|goo\.gl|zomato\.com|foursquare\.com|yelp\.[a-z.]+|hotels\.com|expedia\.[a-z.]+|agoda\.com|trivago\.[a-z.]+|deliveroo\.[a-z.]+|ubereats\.com|mrsool\.co|breadfast\.com|instashop\.com|menuegypt\.com|menuegy\.com)$/i
export const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase() } catch { return '' } }

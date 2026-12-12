/**
 * Spoken order → lines (spec 3.1–3.3, also used by the guest voice waiter and WhatsApp orders).
 *   "ترابيزة ٥، اتنين كشري كبير من غير بصل وواحد بيبسي زيادة تلج لـ ٤ أفراد"
 *   → table "5", guests 4, [2× كشري (كبير) note «بدون بصل»], [1× بيبسي note «زيادة تلج»]
 * Nothing is ever sent from here: the caller shows a review sheet first.
 */
import { norm } from "@/lib/arabic";
import { firstNumber, numberToken } from "./numbers";
import { matchItems, modifiersOf, stemTokens, tokenLike, type VoiceItem, type VoiceMenu, type VoiceModifier } from "./menuMatch";

export interface DictLine {
  itemId: string;
  qty: number;
  modifierIds: string[];
  notes: string;
  /** the words this line came from */
  heard: string;
  /** 0..1 */
  confidence: number;
}

export interface Dictation {
  table: string | null;
  guests: number | null;
  lines: DictLine[];
  /** phrases that matched nothing on the menu */
  unknown: string[];
}

const SEP_WORDS = new Set(["و", "وكمان", "كمان", "and", "plus", "also", "then", "ثم", "وبعدين", "وبعد", "مع", "with"].map(norm));
const FILLER = new Set(
  ["عايز", "عاوز", "عايزه", "عاوزه", "ابغي", "ابغى", "بدي", "اريد", "هات", "هاتلي", "ضيف", "زود", "لو", "سمحت", "من", "فضلك", "يا", "please", "i", "want", "id", "like", "give", "me", "add", "get", "to", "the", "order", "طلب", "اطلب", "عندك", "عندكم", "ممكن", "can", "have", "we", "us", "احنا", "نبغي", "بس", "خلاص", "كده", "تمام", "قطعه", "طبق", "حته", "plate", "piece", "pieces", "portion", "واحده", "unit"].map(norm),
);
const NEG = /(?:^|\s)(?:من غير|بدون|بلاش|مش عايز|without|no)\s+(\S+(?:\s(?!و\S)\S+)?)/g;
const EXTRA = /(?:^|\s)(?:زياده|زيادة|اكسترا|extra|more|زود)\s+(\S+)/g;

/** table + guests out of the phrase; returns the rest */
export function extractTableGuests(text: string): { table: string | null; guests: number | null; rest: string } {
  // keep the separators through normalising (norm drops punctuation)
  let t = ` ${norm(text.replace(/[،,+\n؛;]/g, " zzsepzz "))} `;
  let table: string | null = null;
  let guests: number | null = null;
  const tm = /\s(?:ترابيزه|طرابيزه|طربيزه|طاوله|طاولة|سفره|table|tbl)\s+(?:رقم\s+|no\s+|number\s+)?(\S+)/.exec(t);
  if (tm) {
    const n = numberToken(tm[1]);
    table = n !== null ? String(n) : tm[1].toUpperCase();
    t = t.replace(tm[0], " ");
  }
  const gm = /\s(?:ل|لـ|for\s+)?(\S+)\s+(?:افراد|اشخاص|نفر|انفار|people|persons|guests|pax)(?=\s)/.exec(t) ?? /\s(?:احنا|we are|were)\s+(\S+)(?=\s)/.exec(t);
  if (gm) {
    const raw = gm[1].replace(/^ل/, "");
    const n = numberToken(raw);
    if (n !== null && n > 0 && n <= 60) {
      guests = n;
      t = t.replace(gm[0], " ");
    }
  }
  return { table, guests, rest: t.replace(/(?:\s*zzsepzz\s*)+$/, "").replace(/^(?:\s*zzsepzz\s*)+/, "").trim() };
}

/** split a phrase into one-item segments */
export function segments(text: string, menu: VoiceMenu): string[] {
  const out: string[] = [];
  for (const chunk of text.split(/[،,+\n؛;]|\s-\s|zzsepzz/)) {
    const toks = norm(chunk).split(" ").filter(Boolean);
    let cur: string[] = [];
    const flush = () => {
      if (cur.length) out.push(cur.join(" "));
      cur = [];
    };
    for (const tok of toks) {
      if (SEP_WORDS.has(tok)) {
        if (cur.length && matchItems(cur.join(" "), menu).length) flush();
        else if (cur.length) cur.push(tok);
        continue;
      }
      const bare = tok.startsWith("و") && tok.length > 2 ? tok.slice(1) : tok;
      const isNum = numberToken(bare) !== null && !/^و?(?:a|an)$/.test(tok);
      if (isNum && cur.length && matchItems(cur.join(" "), menu).length) flush();
      // "وبيبسي": a joined "و" starts a new item, unless it continues the item's name/options or a "من غير x وy" list
      else if (tok !== bare && !isNum && bare.length >= 3 && cur.length && (!/^(?:غير|بدون|بلاش|زياده|اكسترا|without|no|extra)$/.test(cur[cur.length - 2] ?? "") || matchItems(bare, menu).length)) {
        const cm = matchItems(cur.join(" "), menu)[0]?.item;
        if (cm && !ownWords(cm, menu).some((w) => tokenLike(stemTokens(bare)[0] ?? bare, w))) {
          flush();
          cur.push(bare);
          continue;
        }
      }
      cur.push(tok === bare ? tok : isNum || !cur.length ? bare : tok);
    }
    flush();
  }
  return out;
}

/** the words of an item's name and of its options */
const ownWords = (item: VoiceItem, menu: VoiceMenu) => [item.name.ar, item.name.en, ...modifiersOf(menu, item).flatMap((m) => [m.name.ar, m.name.en])].flatMap((s) => stemTokens(s));

const pickMods = (mods: VoiceModifier[], words: string): VoiceModifier[] => {
  const said = stemTokens(words);
  return mods.filter((m) => {
    const toks = [stemTokens(m.name.ar), stemTokens(m.name.en)].filter((x) => x.length);
    return toks.some((nt) => nt.length > 0 && nt.every((n) => said.some((s) => tokenLike(s, n))));
  });
};

/** Options + free-text notes for an item from the words around it. */
export function extractOptions(segment: string, item: VoiceItem, menu: VoiceMenu): { modifierIds: string[]; notes: string[] } {
  const mods = modifiersOf(menu, item);
  const notes: string[] = [];
  const ids: string[] = [];
  let rest = ` ${norm(segment)} `;
  const takeGroup = (m: VoiceModifier) => {
    const g = menu.groups.find((x) => x.id === m.groupId);
    if (g && g.max === 1) {
      for (let i = ids.length - 1; i >= 0; i--) if (menu.modifiers.find((x) => x.id === ids[i])?.groupId === g.id) ids.splice(i, 1);
    }
    if (!ids.includes(m.id)) ids.push(m.id);
  };
  for (const [re, kind] of [[NEG, "neg"], [EXTRA, "extra"]] as const) {
    re.lastIndex = 0;
    for (const m of [...rest.matchAll(re)]) {
      const what = m[1].trim();
      // an option that already says it ("بدون بصل", "No onion", "زيادة جبنة")
      const opt = mods.find((o) => {
        const n = norm(`${o.name.ar} ${o.name.en}`);
        const marker = kind === "neg" ? /(?:بدون|من غير|بلاش|without|no)\s/.test(n) : /(?:زياده|اكسترا|extra|double|دبل)/.test(n);
        return marker && stemTokens(what).some((w) => stemTokens(n).some((x) => tokenLike(w, x)));
      });
      if (opt) takeGroup(opt);
      else notes.push(kind === "neg" ? `بدون ${what}` : `زيادة ${what}`);
      rest = rest.replace(m[0], " ");
    }
  }
  // plain option names (sizes, sauces, sides) — not the words of the item's own name
  const nameToks = new Set([...stemTokens(item.name.ar), ...stemTokens(item.name.en)]);
  const restNoName = stemTokens(rest).filter((t) => !nameToks.has(t)).join(" ");
  for (const m of pickMods(mods, restNoName)) takeGroup(m);
  if (/(?:^|\s)(?:حار|سبايسي|spicy|hot)(?:\s|$)/.test(rest) && !ids.some((id) => /حار|spicy|hot/i.test(norm(JSON.stringify(menu.modifiers.find((x) => x.id === id)?.name ?? ""))))) {
    const hot = mods.find((o) => /حار|حراق|spicy|hot/.test(norm(`${o.name.ar} ${o.name.en}`)));
    if (hot) takeGroup(hot);
    else notes.push("حار");
  }
  return { modifierIds: ids, notes };
}

const isFiller = (seg: string) => norm(seg).split(" ").every((w) => !w || FILLER.has(w) || numberToken(w) !== null);

export function parseDictation(text: string, menu: VoiceMenu): Dictation {
  const { table, guests, rest } = extractTableGuests(text);
  const lines: DictLine[] = [];
  const unknown: string[] = [];
  for (const seg of segments(rest, menu)) {
    const best = matchItems(seg, menu)[0];
    if (!best) {
      if (!isFiller(seg)) unknown.push(seg);
      continue;
    }
    const qty = Math.min(50, Math.max(1, firstNumber(seg) ?? 1));
    const { modifierIds, notes } = extractOptions(seg, best.item, menu);
    const prev = lines.find((l) => l.itemId === best.item.id && l.modifierIds.join() === modifierIds.join() && l.notes === notes.join("، "));
    if (prev) prev.qty = Math.min(50, prev.qty + qty);
    else lines.push({ itemId: best.item.id, qty, modifierIds, notes: notes.join("، "), heard: seg, confidence: Math.min(1, best.score) });
  }
  return { table, guests, lines, unknown };
}

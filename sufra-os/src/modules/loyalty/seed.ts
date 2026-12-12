/**
 * Generic Egyptian demo data for Loyalty & Growth (no real people). Deterministic: the same `now` gives the same state.
 * Members' visits drive points (through the real engine), tiers, stamps, campaigns and the smart layer.
 */
import { major } from "@/lib/money";
import type { AdCampaign, GrowthState, JourneyDef, LoyaltyCard, Member, MemberTier, NetworkMember, PointsTxn, Reward } from "@/data/loyaltyTypes";
import { cardNumber } from "./cards";
import { computeEarn, type EarnLine } from "./points";
import { DEFAULT_SETTINGS } from "./settings";
import { evaluateTier, qualifyingValue } from "./tiers";
import { issueCard } from "./gifts";
import { DAY_MS } from "./time";

export const DEMO_RESTAURANT = "rest-demo";

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ["أحمد", "محمد", "مصطفى", "كريم", "عمر", "يوسف", "محمود", "طارق", "هشام", "شريف", "منى", "سارة", "نهى", "ياسمين", "مريم", "دينا", "هبة", "رنا", "إيمان", "نورهان"];
const LAST = ["عبد الرحمن", "السيد", "حسن", "إبراهيم", "فؤاد", "الشريف", "سليمان", "منصور", "عادل", "رشدي"];
const CATS = ["cat-coffee", "cat-grills", "cat-sandwich", "cat-dessert", "cat-salads", "cat-drinks"];
const BRANCHES = ["br-zamalek", "br-maadi", "br-nasr"];

export const DEMO_NETWORK: NetworkMember[] = [
  { restaurantId: DEMO_RESTAURANT, name: { ar: "مطعمك", en: "Your restaurant" }, area: "zamalek", earn: true, burn: true, status: "active", joinedAt: "2026-01-01T00:00:00Z" },
  { restaurantId: "net-koshary", name: { ar: "كشري الحارة", en: "Hara Koshary" }, area: "downtown", earn: true, burn: true, status: "active", joinedAt: "2026-02-01T00:00:00Z" },
  { restaurantId: "net-cafe", name: { ar: "كافيه على النيل", en: "Nile-side Café" }, area: "maadi", earn: true, burn: true, status: "active", joinedAt: "2026-03-10T00:00:00Z" },
  { restaurantId: "net-grill", name: { ar: "مشويات الصحبة", en: "Sohba Grills" }, area: "nasr-city", earn: true, burn: false, status: "active", joinedAt: "2026-04-01T00:00:00Z" },
  { restaurantId: "net-bakery", name: { ar: "مخبز الفجر", en: "Fajr Bakery" }, area: "heliopolis", earn: false, burn: false, status: "invited", joinedAt: "2026-11-20T00:00:00Z" },
];

export const DEMO_REWARDS: Reward[] = [
  { id: "rw-coffee", name: { ar: "قهوة مجانية", en: "Free coffee" }, cost: 150, kind: "free_item", value: 0, itemId: "item-coffee", stock: null, perCustomerLimit: null, tierIds: [], active: true },
  { id: "rw-50", name: { ar: "خصم ٥٠ جنيه", en: "EGP 50 off" }, cost: 500, kind: "amount", value: major(50), itemId: null, stock: null, perCustomerLimit: 2, tierIds: [], active: true },
  { id: "rw-dessert", name: { ar: "حلو مجاني", en: "Free dessert" }, cost: 250, kind: "free_item", value: 0, itemId: "item-dessert", stock: 40, perCustomerLimit: null, tierIds: [], active: true },
  { id: "rw-15pct", name: { ar: "خصم ١٥٪ على الفاتورة", en: "15% off the bill" }, cost: 900, kind: "percent", value: 1500, itemId: null, stock: null, perCustomerLimit: 1, tierIds: ["gold", "platinum"], active: true },
  { id: "rw-chef", name: { ar: "طبق الشيف للمميزين", en: "Chef's plate (platinum)" }, cost: 1500, kind: "free_item", value: 0, itemId: "item-chef", stock: 10, perCustomerLimit: 1, tierIds: ["platinum"], active: true },
];

export const DEMO_JOURNEYS: JourneyDef[] = [
  { id: "jr-winback", trigger: "winback", name: { ar: "وحشتنا", en: "We miss you" }, enabled: true, channel: "whatsapp", text: { ar: "{name} وحشتنا! معاك {points} نقطة، وعليك قهوة مجانية الزيارة الجاية ☕", en: "{name}, we miss you! You have {points} points and a free coffee on your next visit ☕" }, offerRewardId: "rw-coffee", stats: { sent: 64, converted: 13, revenue: major(5850) } },
  { id: "jr-birthday", trigger: "birthday", name: { ar: "عيد ميلاد", en: "Birthday" }, enabled: true, channel: "whatsapp", text: { ar: "كل سنة وانت طيب يا {name} 🎂 نقاطك ×٢ الأسبوع ده وعليك حلو مجاني", en: "Happy birthday {name} 🎂 double points this week and a free dessert" }, offerRewardId: "rw-dessert", stats: { sent: 22, converted: 11, revenue: major(4120) } },
  { id: "jr-review", trigger: "post_visit_review", name: { ar: "رأيك بعد الزيارة", en: "Review ask" }, enabled: true, channel: "whatsapp", text: { ar: "نورتنا يا {name}! قولنا رأيك في دقيقة 🙏 {link}", en: "Thanks for visiting, {name}! Rate us in a minute 🙏 {link}" }, offerRewardId: null, stats: { sent: 210, converted: 74, revenue: 0 } },
  { id: "jr-cart", trigger: "abandoned_cart", name: { ar: "السلة مستنياك", en: "Abandoned cart" }, enabled: false, channel: "push", text: { ar: "طلبك لسه مستنيك 🛒 كمّله ووصّلهولك سخن", en: "Your order is waiting 🛒 finish it and we deliver it hot" }, offerRewardId: null, stats: { sent: 0, converted: 0, revenue: 0 } },
  { id: "jr-welcome", trigger: "welcome", name: { ar: "أهلاً بيك", en: "Welcome" }, enabled: true, channel: "whatsapp", text: { ar: "أهلاً بيك في نادي {restaurant} يا {name}! كسبت {points} نقطة 🎉", en: "Welcome to {restaurant} club, {name}! You earned {points} points 🎉" }, offerRewardId: null, stats: { sent: 38, converted: 17, revenue: major(6200) } },
  { id: "jr-grace", trigger: "tier_grace", name: { ar: "حافظ على مستواك", en: "Keep your tier" }, enabled: true, channel: "whatsapp", text: { ar: "يا {name} زورنا قبل نهاية الشهر وحافظ على مستوى {tier} 👑", en: "{name}, visit before month end to keep your {tier} tier 👑" }, offerRewardId: null, stats: { sent: 9, converted: 4, revenue: major(1900) } },
];

function demoAds(now: number): AdCampaign[] {
  const d = (n: number) => new Date(now + n * DAY_MS).toISOString().slice(0, 10);
  const daily = (seed: number, imp: number, ctr: number, br: number, cpc: number) => {
    const r = rng(seed);
    return Array.from({ length: 14 }, (_, i) => {
      const impressions = Math.round(imp * (0.7 + r() * 0.6));
      const clicks = Math.round(impressions * ctr * (0.8 + r() * 0.4));
      const bookings = Math.round(clicks * br);
      return { date: d(i - 13), impressions, clicks, bookings, spend: clicks * cpc };
    });
  };
  const mk = (x: Partial<AdCampaign> & Pick<AdCampaign, "id" | "restaurantId" | "restaurantName" | "slug" | "placement" | "status">, dd: AdCampaign["daily"]): AdCampaign => {
    const stats = dd.reduce((a, r) => ({ impressions: a.impressions + r.impressions, clicks: a.clicks + r.clicks, bookings: a.bookings + r.bookings, spend: a.spend + r.spend, spentToday: dd[dd.length - 1].spend }), { impressions: 0, clicks: 0, bookings: 0, spend: 0, spentToday: 0 });
    return {
      bidModel: "cpc",
      bid: major(3),
      dailyBudget: major(150),
      totalBudget: major(3000),
      pacing: "even",
      targeting: { cities: ["cairo"], areas: [], cuisines: [] },
      creative: { headline: { ar: "", en: "" }, body: { ar: "", en: "" }, imageUrl: null },
      startsOn: d(-13),
      endsOn: d(16),
      review: { by: "platform@sufra", at: new Date(now - 14 * DAY_MS).toISOString(), note: "", violations: [] },
      rating: 4.4,
      ...x,
      stats: x.status === "pending_review" || x.status === "draft" ? { impressions: 0, clicks: 0, bookings: 0, spend: 0, spentToday: 0 } : stats,
      daily: x.status === "pending_review" || x.status === "draft" ? [] : dd,
    };
  };
  return [
    mk({ id: "ad-1", restaurantId: DEMO_RESTAURANT, restaurantName: { ar: "مطعمك", en: "Your restaurant" }, slug: "sufra-zamalek", placement: "search_top", status: "live", targeting: { cities: ["cairo"], areas: ["zamalek"], cuisines: ["egyptian"] }, creative: { headline: { ar: "مشويات على الفحم في الزمالك", en: "Charcoal grills in Zamalek" }, body: { ar: "احجز ترابيزتك واكسب نقاط ×٢ الويك إند", en: "Book a table, double points on weekends" }, imageUrl: null } }, daily(11, 900, 0.035, 0.18, major(2.6))),
    mk({ id: "ad-2", restaurantId: DEMO_RESTAURANT, restaurantName: { ar: "مطعمك", en: "Your restaurant" }, slug: "sufra-zamalek", placement: "home_banner", status: "paused", bidModel: "cpb", bid: major(25), dailyBudget: major(300), totalBudget: major(6000), creative: { headline: { ar: "فطار يوم الجمعة للعيلة", en: "Friday family breakfast" }, body: { ar: "بوفيه مفتوح من ٩ لـ ١٢", en: "Open buffet 9–12" }, imageUrl: null } }, daily(12, 2500, 0.018, 0.12, major(3.1))),
    mk({ id: "ad-3", restaurantId: "net-cafe", restaurantName: { ar: "كافيه على النيل", en: "Nile-side Café" }, slug: "nile-cafe", placement: "suggested", status: "pending_review", targeting: { cities: ["cairo"], areas: ["maadi"], cuisines: ["cafe"] }, creative: { headline: { ar: "أحسن قهوة في مصر رقم ١", en: "BEST COFFEE in Egypt #1" }, body: { ar: "كلمنا 01012345678", en: "Call 01012345678" }, imageUrl: null }, review: { by: null, at: null, note: "", violations: [] } }, []),
    mk({ id: "ad-4", restaurantId: "net-koshary", restaurantName: { ar: "كشري الحارة", en: "Hara Koshary" }, slug: "hara-koshary", placement: "search_top", status: "pending_review", targeting: { cities: ["cairo"], areas: ["downtown"], cuisines: ["koshary"] }, creative: { headline: { ar: "كشري سخن في وسط البلد", en: "Hot koshary downtown" }, body: { ar: "طبق كبير وتقلية زيادة", en: "Big bowl, extra crispy onions" }, imageUrl: null }, review: { by: null, at: null, note: "", violations: [] } }, []),
    mk({ id: "ad-5", restaurantId: "net-grill", restaurantName: { ar: "مشويات الصحبة", en: "Sohba Grills" }, slug: "sohba-grills", placement: "search_top", status: "live", bid: major(4), targeting: { cities: ["cairo"], areas: ["nasr-city"], cuisines: ["grills"] }, creative: { headline: { ar: "كفتة وريش بالكيلو", en: "Kofta & chops by the kilo" }, body: { ar: "توصيل لمدينة نصر", en: "Delivery to Nasr City" }, imageUrl: null }, rating: 4.1 }, daily(15, 700, 0.028, 0.1, major(3.4))),
  ];
}

/** Build the whole demo state at `now`. */
export function buildSeed(nowIso: string = new Date().toISOString()): GrowthState {
  const now = Date.parse(nowIso);
  const r = rng(20261212);
  const s = DEFAULT_SETTINGS;
  const members: Member[] = [];
  const txns: PointsTxn[] = [];
  const tiers: MemberTier[] = [];
  const cards: LoyaltyCard[] = [];
  for (let i = 0; i < 48; i++) {
    const id = `mem-${String(i + 1).padStart(3, "0")}`;
    const name = `${FIRST[i % FIRST.length]} ${LAST[Math.floor(r() * LAST.length)]}`;
    const phone = `01${["0", "1", "2", "5"][i % 4]}${String(10_000_000 + Math.floor(r() * 89_999_999)).slice(0, 8)}`;
    // personas: loyal weekly, monthly, lapsed, new
    const persona = i % 6;
    const cadence = persona === 0 ? 6 : persona === 1 ? 12 : persona === 2 ? 25 : persona === 3 ? 9 : persona === 4 ? 40 : 15;
    const lapsedDays = persona === 2 ? 70 + Math.floor(r() * 60) : persona === 4 ? 100 : Math.floor(r() * cadence);
    const count = persona === 5 ? 1 + Math.floor(r() * 2) : 3 + Math.floor(r() * (persona === 0 ? 40 : 14));
    const visits: Member["visits"] = [];
    let t = now - lapsedDays * DAY_MS - Math.floor(r() * 6) * 3_600_000;
    for (let k = 0; k < count; k++) {
      const hour = [9, 13, 14, 16, 19, 20, 21, 23][Math.floor(r() * 8)];
      const d = new Date(t);
      d.setUTCHours(hour - 2, Math.floor(r() * 60), 0, 0);
      const cats = [CATS[Math.floor(r() * CATS.length)], CATS[Math.floor(r() * CATS.length)]];
      visits.unshift({ at: d.toISOString(), spend: major(120 + Math.floor(r() * 900)), branchId: BRANCHES[Math.floor(r() * (persona === 0 ? 3 : 1.4))], restaurantId: DEMO_RESTAURANT, categories: [...new Set(cats)], rating: r() < 0.3 ? (r() < 0.15 ? 2 : 5) : undefined });
      t -= Math.max(1, cadence * (0.6 + r() * 0.8)) * DAY_MS;
    }
    if (persona === 0 && i % 12 === 0) visits.push({ at: new Date(now - 20 * DAY_MS).toISOString(), spend: major(240), branchId: BRANCHES[0], restaurantId: "net-cafe", categories: ["cat-coffee"] });
    const bdayMonth = 1 + Math.floor(r() * 12);
    const m: Member = {
      id,
      restaurantId: DEMO_RESTAURANT,
      name,
      phone,
      birthday: i % 5 === 0 ? `19${80 + (i % 20)}-${String(new Date(now).getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(28, new Date(now).getUTCDate() + 2)).padStart(2, "0")}` : `19${80 + (i % 20)}-${String(bdayMonth).padStart(2, "0")}-${String(1 + Math.floor(r() * 28)).padStart(2, "0")}`,
      joinedAt: visits[0]?.at ?? nowIso,
      visits,
      consent: { whatsapp: i % 7 !== 3, sms: i % 3 === 0, email: i % 4 === 0, push: i % 2 === 0 },
      unsubscribed: i % 17 === 5 ? ["whatsapp"] : [],
      stamps: [{ cardId: "st-coffee", stamps: Math.floor(r() * 9), firstStampAt: new Date(now - 20 * DAY_MS).toISOString(), rewardsIssued: Math.floor(r() * 3), rewardsUsed: 0 }],
      birthdayUsedYear: null,
      openHours: Array.from({ length: 3 + Math.floor(r() * 4) }, () => [12, 13, 18, 19, 20, 21][Math.floor(r() * 6)]),
      referredBy: i > 3 && i % 9 === 0 ? `mem-${String(i - 2).padStart(3, "0")}` : null,
      blocked: false,
    };
    members.push(m);
    // earn through the real engine, visit by visit
    const mine: PointsTxn[] = [];
    visits.forEach((v, k) => {
      const lines: EarnLine[] = v.categories.map((c, j) => ({ itemId: `item-${c}-${j}`, categoryId: c, qty: 1, net: Math.round(v.spend / v.categories.length) }));
      const e = computeEarn(
        { restaurantId: v.restaurantId, branchId: v.branchId, customerId: id, checkId: `chk-${id}-${k}`, at: v.at, channel: "dine_in", lines, tierMultiplierBp: 10_000, birthday: null, birthdayUsedYear: null, isFirstOrder: k === 0, inNetwork: true, history: mine },
        s.points,
        s.network,
      );
      mine.push(...e.txns.map((x, j) => ({ ...x, id: `pt-${id}-${k}-${j}` })));
      // some members spend points
      if (k > 2 && k % 5 === 0) {
        const bal = mine.filter((x) => x.wallet === "restaurant").reduce((a, x) => a + x.points, 0);
        if (bal >= 300) mine.push({ id: `pt-${id}-${k}-burn`, restaurantId: v.restaurantId, branchId: v.branchId, customerId: id, kind: "redeem", wallet: "restaurant", points: -200, spend: 0, checkId: `chk-${id}-${k}`, rule: null, at: new Date(Date.parse(v.at) + 60_000).toISOString(), lockedUntil: null, expiresAt: null, ofTxnId: null, note: "partial pay" });
      }
    });
    txns.push(...mine);
    const value = qualifyingValue(
      mine.filter((x) => x.wallet === "restaurant" && (x.kind === "earn" || x.kind === "bonus")).map((x) => ({ at: x.at, points: x.points, spend: x.spend, visit: x.kind === "earn" })),
      s.tiers,
      new Date(now),
    );
    const ev = evaluateTier(null, value, s.tiers, new Date(now));
    const grace = persona === 2 && ev.tierId !== "bronze" ? null : null;
    tiers.push({ customerId: id, tierId: persona === 2 && i % 4 === 2 ? "gold" : ev.tierId, since: visits[0]?.at ?? nowIso, graceUntil: persona === 2 && i % 4 === 2 ? new Date(now + 40 * DAY_MS).toISOString() : grace, lastReviewAt: new Date(now - 12 * DAY_MS).toISOString(), history: [{ at: visits[0]?.at ?? nowIso, from: null, to: ev.tierId, reason: "upgrade" }] });
    cards.push({ id: `card-${id}`, restaurantId: DEMO_RESTAURANT, customerId: id, number: cardNumber(id, s.cards.numberPrefix), status: i === 7 ? "blocked" : "active", issuedAt: visits[0]?.at ?? nowIso, replacedBy: null, walletApple: i % 3 === 0 ? "installed" : "none", walletGoogle: i % 4 === 1 ? "installed" : "none" });
  }

  // gift cards: a mix of sources, ages and states
  const giftCards: GrowthState["giftCards"] = [];
  const giftLedger: GrowthState["giftLedger"] = [];
  const gr = rng(7);
  for (let i = 0; i < 26; i++) {
    const at = new Date(now - Math.floor(gr() * 500) * DAY_MS).toISOString();
    const amount = s.gifts.denominations[i % 4];
    const { card, ledger } = issueCard({ restaurantId: DEMO_RESTAURANT, amount, at, source: i % 5 === 0 ? "egift" : i % 7 === 0 ? "corporate" : "pos", random: gr }, { ...s.gifts, expiryMonths: i % 6 === 0 ? 12 : 36 });
    giftCards.push(card);
    giftLedger.push(ledger);
    const used = Math.floor(amount * gr() * (i % 3 === 0 ? 1 : 0.6) / 1000) * 1000;
    if (used > 0) {
      card.balance -= used;
      if (card.balance === 0) card.status = "redeemed";
      giftLedger.push({ id: `gl-${card.code}-r`, restaurantId: DEMO_RESTAURANT, branchId: BRANCHES[0], code: card.code, kind: "redeem", amount: used, balanceAfter: card.balance, at: new Date(Date.parse(at) + 20 * DAY_MS).toISOString(), actorId: null });
    }
    if (card.expiresAt && Date.parse(card.expiresAt) <= now && card.status === "active") {
      giftLedger.push({ id: `gl-${card.code}-x`, restaurantId: DEMO_RESTAURANT, branchId: null, code: card.code, kind: "expire", amount: card.balance, balanceAfter: 0, at: card.expiresAt, actorId: null });
      card.balance = 0;
      card.status = "expired";
    }
  }

  const iso = (days: number) => new Date(now + days * DAY_MS).toISOString();
  return {
    restaurantId: DEMO_RESTAURANT,
    settings: DEFAULT_SETTINGS,
    members,
    txns,
    tiers,
    cards,
    rewards: DEMO_REWARDS,
    networkMembers: DEMO_NETWORK,
    giftCards,
    giftLedger,
    eGifts: [],
    corporate: [],
    campaigns: [
      { id: "cmp-1", restaurantId: DEMO_RESTAURANT, name: "عرض الويك إند", audience: { tierIds: [], minVisits: 2, lastVisitOlderThanDays: null, churnAbove: null }, channel: "whatsapp", variants: [{ id: "A", label: "A", text: { ar: "يا {name} نقاطك ×٢ الجمعة والسبت 🔥", en: "{name}, double points Fri & Sat 🔥" }, share: 50 }, { id: "B", label: "B", text: { ar: "يا {name} عليك قهوة مجانية الويك إند ☕", en: "{name}, free coffee this weekend ☕" }, share: 50 }], holdoutPct: 10, scheduleAt: iso(-9), sendTimeOpt: true, offerRewardId: "rw-coffee", status: "sent", stats: { targeted: 31, sent: 27, excluded: 4, clicked: 11, converted: 8, revenue: major(3920), cost: major(22.95), holdoutRevenue: major(180), holdoutSize: 3 }, createdAt: iso(-10) },
      { id: "cmp-2", restaurantId: DEMO_RESTAURANT, name: "رجّع الغايبين", audience: { tierIds: [], minVisits: null, lastVisitOlderThanDays: 45, churnAbove: 50 }, channel: "whatsapp", variants: [{ id: "A", label: "A", text: { ar: "{name} وحشتنا! خصم ٥٠ جنيه مستنيك", en: "{name}, we miss you! EGP 50 off is waiting" }, share: 100 }], holdoutPct: 10, scheduleAt: iso(1), sendTimeOpt: true, offerRewardId: "rw-50", status: "scheduled", stats: { targeted: 0, sent: 0, excluded: 0, clicked: 0, converted: 0, revenue: 0, cost: 0, holdoutRevenue: 0, holdoutSize: 0 }, createdAt: iso(-1) },
    ],
    sends: [],
    journeys: DEMO_JOURNEYS,
    ads: demoAds(now),
    audit: [],
  };
}

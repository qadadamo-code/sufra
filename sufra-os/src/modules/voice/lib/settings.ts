/**
 * Defaults + safe merge for settings.voice and settings.conversations (spec §settings tables).
 * Stored rows may be partial or older: every reader goes through voiceSettingsOf / conversationSettingsOf.
 */
import { DIALECT_IDS, type ConversationSettings, type Dialect, type VoiceSettings } from "@/data/voiceTypes";

export const DEFAULT_VOICE: VoiceSettings = {
  dialect: "eg",
  dialectByBranch: {},
  ttsProvider: "browser",
  sttProvider: "browser",
  serverVoiceId: "",
  rate: 1,
  pitch: 1,
  voicePreference: "auto",
  cacheDays: 30,
  menu: { enabled: true, readPrices: true, readDescriptions: true, readAllergens: true, readbackBeforeConfirm: true },
  a11y: { defaultOn: false, textScale: 1.25, highContrast: false, autoReadOnFocus: false },
  chat: {
    enabled: true,
    mode: "push_to_talk",
    bargeIn: true,
    confirmBy: "voice_or_tap",
    storeAudio: false,
    storeTranscripts: true,
    guestTranscripts: false,
    transcriptRetentionDays: 30,
    silenceTimeoutMs: 1500,
    maxListenSec: 15,
    wakeWord: "",
    allowBooking: true,
    allowBillRequest: true,
    spokenReplyMaxChars: 240,
  },
  staff: {
    dictationEnabled: true,
    dictationRequireReview: true,
    dictationSendToKitchen: false,
    kitchenAlerts: true,
    lateMin: 15,
    rushThreshold: 8,
    repeatMin: 5,
    quietFrom: "",
    quietTo: "",
    alertChime: true,
    notesEnabled: true,
    notesKeepAudio: false,
    notesAudioRetentionDays: 14,
    notesMaxSec: 60,
    aliases: [],
  },
};

export const DEFAULT_QUICK_REPLIES: ConversationSettings["quickReplies"] = [
  { id: "qr-hi", title: "ترحيب", body: "أهلًا بيك يا {name} 👋 تحب تطلب ولا تحجز؟", lang: "ar" },
  { id: "qr-menu", title: "المنيو", body: "ده لينك المنيو، تقدر تطلب منه على طول: {menu}", lang: "ar" },
  { id: "qr-eta", title: "الوقت", body: "طلبك بيتجهز دلوقتي وهيوصلك خلال ٣٥–٤٥ دقيقة إن شاء الله.", lang: "ar" },
  { id: "qr-loc", title: "العنوان", body: "عنوانا: {address} — ومفتوحين من ١٠ الصبح لـ ٢ بالليل.", lang: "ar" },
  { id: "qr-sorry", title: "اعتذار", body: "متأسفين جدًا على اللي حصل، هنعوضك وهنكلمك حالًا.", lang: "ar" },
  { id: "qr-en", title: "Hello (EN)", body: "Hi {name}! Would you like to order or book a table?", lang: "en" },
];

export const DEFAULT_CONVERSATIONS: ConversationSettings = {
  numberMode: "both",
  routing: "least_busy",
  maxOpenPerAgent: 12,
  sla: { firstResponseMin: 5, resolutionMin: 60, warnPct: 80, businessHoursOnly: true, hours: { from: "10:00", to: "02:00" } },
  autoTags: true,
  quickReplies: DEFAULT_QUICK_REPLIES,
  waOrders: { enabled: true, sendToKitchen: false },
  waBookings: { enabled: true },
  automations: { bookingConfirm: true, orderReady: true, driverOnWay: true, reviewAsk: true, reviewDelayMin: 60, reviewMinTotal: 0, supplierNotify: true },
  optOutKeywords: ["stop", "unsubscribe", "إلغاء", "الغاء", "وقف", "ايقاف"],
  analytics: {
    responseTargetSec: 300,
    conversionWindowHours: 24,
    sentimentEnabled: true,
    topQuestions: 10,
    excludeAutomated: true,
    branchCompare: true,
    alertOnNegative: true,
    businessHoursOnly: true,
    minForRanking: 3,
    export: true,
  },
};

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** Deep merge of plain objects: only keys of `base` are kept, with the type of the base value. */
export function mergeShape<T>(base: T, over: unknown): T {
  if (!isObj(base) || !isObj(over)) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(base)) {
    const o = over[k];
    if (o === undefined || o === null) continue;
    if (Array.isArray(v)) out[k] = Array.isArray(o) ? o : v;
    else if (isObj(v)) out[k] = k === "dialectByBranch" ? (isObj(o) ? o : v) : mergeShape(v, o);
    else if (typeof v === typeof o) out[k] = o;
  }
  return out as T;
}

export const clamp = (n: number, lo: number, hi: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo);

export function normalizeVoice(v: VoiceSettings): VoiceSettings {
  const dialect = DIALECT_IDS.includes(v.dialect) ? v.dialect : "eg";
  const byBranch = Object.fromEntries(Object.entries(v.dialectByBranch).filter(([, d]) => DIALECT_IDS.includes(d)));
  return {
    ...v,
    dialect,
    dialectByBranch: byBranch,
    rate: clamp(v.rate, 0.5, 2),
    pitch: clamp(v.pitch, 0.5, 2),
    cacheDays: clamp(Math.round(v.cacheDays), 1, 365),
    a11y: { ...v.a11y, textScale: clamp(v.a11y.textScale, 1, 1.6) },
    chat: {
      ...v.chat,
      silenceTimeoutMs: clamp(Math.round(v.chat.silenceTimeoutMs), 600, 5000),
      maxListenSec: clamp(Math.round(v.chat.maxListenSec), 5, 60),
      spokenReplyMaxChars: clamp(Math.round(v.chat.spokenReplyMaxChars), 60, 600),
      transcriptRetentionDays: clamp(Math.round(v.chat.transcriptRetentionDays), 1, 365),
    },
    staff: {
      ...v.staff,
      // dictated orders are always reviewed before they go anywhere
      dictationRequireReview: true,
      lateMin: clamp(Math.round(v.staff.lateMin), 3, 120),
      rushThreshold: clamp(Math.round(v.staff.rushThreshold), 2, 100),
      repeatMin: clamp(Math.round(v.staff.repeatMin), 1, 60),
      notesMaxSec: clamp(Math.round(v.staff.notesMaxSec), 10, 300),
      notesAudioRetentionDays: clamp(Math.round(v.staff.notesAudioRetentionDays), 1, 90),
    },
  };
}

export function voiceSettingsOf(row: { voice?: unknown } | null | undefined): VoiceSettings {
  return normalizeVoice(mergeShape(DEFAULT_VOICE, row?.voice));
}

export function conversationSettingsOf(row: { conversations?: unknown } | null | undefined): ConversationSettings {
  const c = mergeShape(DEFAULT_CONVERSATIONS, row?.conversations);
  return {
    ...c,
    numberMode: (["central", "own", "both"] as const).includes(c.numberMode) ? c.numberMode : "both",
    routing: (["round_robin", "least_busy", "manual"] as const).includes(c.routing) ? c.routing : "least_busy",
    maxOpenPerAgent: clamp(Math.round(c.maxOpenPerAgent), 1, 200),
    sla: { ...c.sla, firstResponseMin: clamp(c.sla.firstResponseMin, 1, 1440), resolutionMin: clamp(c.sla.resolutionMin, 5, 10080), warnPct: clamp(c.sla.warnPct, 10, 99) },
  };
}

/** The dialect for a branch (override) or the restaurant default. */
export const dialectFor = (v: VoiceSettings, branchId: string | null | undefined): Dialect => (branchId && v.dialectByBranch[branchId]) || v.dialect;

/** Suggest a dialect from the restaurant's country. */
export const suggestDialect = (country: string | null | undefined): Dialect => (country === "SA" || country === "AE" || country === "KW" || country === "QA" ? "gulf" : country === "JO" || country === "LB" || country === "SY" || country === "PS" ? "lev" : "eg");

/** the restaurant's voice defaults as a public guest page sees them (owner settings stay private): Gulf for riyal menus */
export function guestVoiceDefaults(currency: string): VoiceSettings {
  return { ...DEFAULT_VOICE, dialect: currency === "SAR" ? "gulf" : "eg" };
}

/**
 * What a public guest page may know, from guest_voice_settings(slug, table) (0113): dialect (branch override applied),
 * speed, voice, menu reading and accessibility defaults, chat basics. Missing / older / failed → currency defaults.
 */
export function publicVoiceFrom(raw: unknown, currency: string): VoiceSettings {
  const base = guestVoiceDefaults(currency);
  if (!raw || typeof raw !== "object" || (raw as { configured?: unknown }).configured !== true) return base;
  const r = raw as Record<string, unknown>;
  const pick = (k: string) => (r[k] && typeof r[k] === "object" ? r[k] : undefined);
  const merged = mergeShape(base, {
    // an unknown dialect keeps the currency default (normalizeVoice alone would turn it into Egyptian)
    dialect: DIALECT_IDS.includes(r.dialect as Dialect) ? r.dialect : undefined,
    rate: r.rate,
    pitch: r.pitch,
    voicePreference: r.voicePreference,
    ttsProvider: r.ttsProvider,
    serverVoiceId: r.serverVoiceId,
    menu: pick("menu"),
    a11y: pick("a11y"),
    chat: pick("chat"),
  });
  const v = normalizeVoice(merged);
  // guests never get staff-only behaviour, whatever the payload says
  const ttsProvider = v.ttsProvider === "server" ? "server" : "browser";
  const voicePreference = (["auto", "female", "male"] as const).includes(v.voicePreference) ? v.voicePreference : "auto";
  const serverVoiceId = /^[A-Za-z0-9]{8,40}$/.test(v.serverVoiceId) ? v.serverVoiceId : "";
  const mode = v.chat.mode === "hands_free" ? "hands_free" : "push_to_talk";
  return { ...v, ttsProvider, voicePreference, serverVoiceId, dialectByBranch: {}, sttProvider: base.sttProvider, chat: { ...v.chat, mode, storeAudio: false, storeTranscripts: v.chat.guestTranscripts }, staff: base.staff };
}

/**
 * Voice & Conversations — types (spec: docs/spec/voice-conversations.md).
 * Settings live in `settings.voice` / `settings.conversations` (jsonb, 0112_voice_conversations.sql); defaults in
 * src/modules/voice/lib/settings.ts. Rows: conversationNotes, voiceNotes, voiceSessions.
 */
import type { TenantRow } from "./types";

/** Egyptian (default), Levantine, Gulf, Modern Standard Arabic, English */
export type Dialect = "eg" | "lev" | "gulf" | "msa" | "en";
export const DIALECT_IDS: Dialect[] = ["eg", "lev", "gulf", "msa", "en"];

export type TtsProvider = "browser" | "server";
export type SttProvider = "browser" | "server";
export type VoicePreference = "auto" | "female" | "male";
export type VoiceChatMode = "push_to_talk" | "hands_free";

export interface VoiceSettings {
  dialect: Dialect;
  /** branch id → dialect (a branch in another city) */
  dialectByBranch: Record<string, Dialect>;
  ttsProvider: TtsProvider;
  sttProvider: SttProvider;
  /** ElevenLabs voice id (empty = env ELEVENLABS_VOICE_ID / provider default) */
  serverVoiceId: string;
  rate: number;
  pitch: number;
  voicePreference: VoicePreference;
  cacheDays: number;
  menu: { enabled: boolean; readPrices: boolean; readDescriptions: boolean; readAllergens: boolean; readbackBeforeConfirm: boolean };
  a11y: { defaultOn: boolean; textScale: number; highContrast: boolean; autoReadOnFocus: boolean };
  chat: {
    enabled: boolean;
    mode: VoiceChatMode;
    bargeIn: boolean;
    confirmBy: "voice_or_tap" | "tap_only";
    storeAudio: boolean;
    storeTranscripts: boolean;
    /** guests' (anonymous) session transcripts — off unless the restaurant turns it on; counts are always logged */
    guestTranscripts: boolean;
    transcriptRetentionDays: number;
    silenceTimeoutMs: number;
    maxListenSec: number;
    wakeWord: string;
    allowBooking: boolean;
    allowBillRequest: boolean;
    spokenReplyMaxChars: number;
  };
  staff: {
    dictationEnabled: boolean;
    dictationRequireReview: boolean;
    dictationSendToKitchen: boolean;
    kitchenAlerts: boolean;
    lateMin: number;
    rushThreshold: number;
    repeatMin: number;
    quietFrom: string;
    quietTo: string;
    alertChime: boolean;
    notesEnabled: boolean;
    notesKeepAudio: boolean;
    /** kept note audio is deleted after this many days (private bucket voice-notes) */
    notesAudioRetentionDays: number;
    notesMaxSec: number;
    aliases: { say: string; itemId: string }[];
  };
}

export type NumberMode = "central" | "own" | "both";
export type RoutingMode = "round_robin" | "least_busy" | "manual";

export interface QuickReply {
  id: string;
  title: string;
  body: string;
  lang: "ar" | "en";
}

export interface ConversationSettings {
  numberMode: NumberMode;
  routing: RoutingMode;
  maxOpenPerAgent: number;
  sla: { firstResponseMin: number; resolutionMin: number; warnPct: number; businessHoursOnly: boolean; hours: { from: string; to: string } };
  autoTags: boolean;
  quickReplies: QuickReply[];
  waOrders: { enabled: boolean; sendToKitchen: boolean };
  waBookings: { enabled: boolean };
  automations: { bookingConfirm: boolean; orderReady: boolean; driverOnWay: boolean; reviewAsk: boolean; reviewDelayMin: number; reviewMinTotal: number; supplierNotify: boolean };
  optOutKeywords: string[];
  analytics: {
    responseTargetSec: number;
    conversionWindowHours: number;
    sentimentEnabled: boolean;
    topQuestions: number;
    excludeAutomated: boolean;
    branchCompare: boolean;
    alertOnNegative: boolean;
    businessHoursOnly: boolean;
    minForRanking: number;
    export: boolean;
  };
}

/** Internal note on a WhatsApp conversation (never sent to the customer). */
export interface ConversationNote extends TenantRow {
  conversationId: string;
  body: string;
  /** membership id */
  authorId: string | null;
  /** membership ids */
  mentions: string[];
  pinned: boolean;
}

/** A manager's voice note on a staff task (transcript; audio only when settings allow). */
export interface VoiceNote extends TenantRow {
  branchId: string | null;
  taskId: string | null;
  taskTitle: string;
  transcript: string;
  durationSec: number;
  /** storage path or data URL (demo) — null unless voice.staff.notesKeepAudio */
  audioPath: string | null;
  /** when kept audio is deleted (server trigger from staff.notesAudioRetentionDays) */
  audioExpiresAt?: string | null;
  authorId: string | null;
  lang: "ar" | "en";
  status: "open" | "done";
  doneBy: string | null;
  doneAt: string | null;
}

export type VoiceSurface = "guest" | "waiter" | "kitchen" | "manager";
/** One voice session (analytics). Never holds audio; transcript only when chat.storeTranscripts. */
export interface VoiceSession extends TenantRow {
  branchId: string | null;
  surface: VoiceSurface;
  mode: VoiceChatMode;
  turns: number;
  intents: Record<string, number>;
  ordersPlaced: number;
  durationSec: number;
  transcript: string[] | null;
  audioStored: boolean;
}

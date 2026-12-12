/**
 * Scheduled journey runner (pure) — spec §5.4 / §8. Called hourly by the Vercel schedule `growth-journeys`
 * (root api/journeys-run.ts); also usable in the app for a "what would go out now" preview.
 *
 * For every enabled journey × member: journeyDue → channel on → not blocked → consent / unsubscribe → phone →
 * frequency caps (marketing only) → quiet hours (deferred to the next run, never dropped) → channel keys.
 * A channel whose provider keys are missing is a dry run: the item says what would be sent and
 * "needs owner setup: <ENV>". Planned sends feed the frequency gate within the same run, and each item's key is
 * the lg_docs `send` key, so re-running the same occurrence inserts nothing twice.
 *
 * Runtime imports stay alias-free (./campaigns, ./time) so the Edge function can bundle this file directly.
 */
import type { CampaignSend, Channel, JourneyDef, JourneyTriggerKind, MarketingSettings, Member, MemberTier } from "@/data/loyaltyTypes";
import { frequencyGate, inQuietHours, journeyDue, renderText, type ExcludeReason } from "./campaigns";

/** Provider keys per channel — must match OWNER_SETUP in settings.ts (checked by a test). */
export const CHANNEL_SETUP: Record<Channel, readonly string[]> = {
  whatsapp: ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_ID"],
  sms: ["SMS_API_KEY", "SMS_SENDER_ID"],
  email: ["EMAIL_API_KEY"],
  push: ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"],
};

/** Service notices (not marketing): no consent needed beyond the channel, and they don't count toward caps. */
export const TRANSACTIONAL: ReadonlySet<JourneyTriggerKind> = new Set(["tier_grace"]);

export interface JourneyRunInput {
  restaurantId: string;
  marketing: MarketingSettings;
  members: Member[];
  tiers: MemberTier[];
  sends: CampaignSend[];
  journeys: JourneyDef[];
  /** customerId → when the cart was abandoned (online ordering), if known */
  cartAbandonedAt?: ReadonlyMap<string, string>;
}

export type SkipReason = ExcludeReason | "quiet_hours";

export interface JourneyRunItem {
  restaurantId: string;
  journeyId: string;
  trigger: JourneyTriggerKind;
  customerId: string;
  channel: Channel;
  /** lg_docs `send` key — idempotent per occurrence */
  key: string;
  status: "send" | "dry_run" | "skipped";
  reason?: SkipReason;
  /** "needs owner setup: <ENV>" when the channel's keys are missing */
  setup?: string;
  text: string;
  send?: CampaignSend;
}

export interface JourneyRunResult {
  items: JourneyRunItem[];
  sends: CampaignSend[];
  counts: { send: number; dry_run: number; skipped: number };
}

export const journeyCampaignId = (journeyId: string) => `journey:${journeyId}`;
export const sendKey = (s: Pick<CampaignSend, "campaignId" | "customerId" | "at">) => `${s.campaignId}:${s.customerId}:${s.at}`;

export function channelSetup(channel: Channel, env: ReadonlySet<string>): string | null {
  const miss = CHANNEL_SETUP[channel].filter((k) => !env.has(k));
  return miss.length ? `needs owner setup: ${miss.join(", ")}` : null;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

/**
 * Plan one run. `env` = names of configured server env vars (values never needed). `dryRun` forces every
 * would-be send to `dry_run` (no keys, preview, or the owner switched live sending off).
 */
export function planJourneyRun(input: JourneyRunInput, now: string, opts: { env: ReadonlySet<string>; dryRun?: boolean; lang?: "ar" | "en"; maxItems?: number; vars?: (m: Member) => Record<string, string | number> }): JourneyRunResult {
  const s = input.marketing;
  const sends = [...input.sends];
  const items: JourneyRunItem[] = [];
  const max = opts.maxItems ?? 5000;
  const tierOf = new Map(input.tiers.map((t) => [t.customerId, t]));
  const at = new Date(Date.parse(now));
  at.setUTCSeconds(0, 0);
  const atIso = at.toISOString();
  const quiet = inQuietHours(atIso, s);

  for (const j of input.journeys) {
    if (!j.enabled) continue;
    const campaignId = journeyCampaignId(j.id);
    const marketing = !TRANSACTIONAL.has(j.trigger);
    const setup = channelSetup(j.channel, opts.env);
    for (const m of input.members) {
      if (items.length >= max) break;
      if (m.restaurantId && m.restaurantId !== input.restaurantId) continue;
      const tier = tierOf.get(m.id);
      const graceAt = tier?.graceUntil ? [...tier.history].reverse().find((h) => h.reason === "grace")?.at ?? tier.since : null;
      const due = journeyDue(
        j.trigger,
        {
          member: m,
          now: atIso,
          tierGraceStartedAt: graceAt,
          cartAbandonedAt: input.cartAbandonedAt?.get(m.id) ?? null,
          lastSentFor: () => {
            const mine = sends.filter((x) => x.campaignId === campaignId && x.customerId === m.id).map((x) => x.at).sort();
            return mine[mine.length - 1] ?? null;
          },
        },
        s,
      );
      if (!due) continue;
      const base = { restaurantId: input.restaurantId, journeyId: j.id, trigger: j.trigger, customerId: m.id, channel: j.channel };
      const text = renderText(opts.lang === "en" ? j.text.en : j.text.ar, { ...(opts.vars?.(m) ?? {}), name: firstName(m.name) });
      const send: CampaignSend = { campaignId, customerId: m.id, variantId: marketing ? j.id : null, channel: j.channel, at: atIso, marketing };
      const key = sendKey(send);
      const skip = (reason: SkipReason) => items.push({ ...base, key, status: "skipped", reason, text });

      if (!s.channels[j.channel]) skip("channel_off");
      else if (m.blocked) skip("blocked");
      else if (m.unsubscribed.includes(j.channel)) skip("unsubscribed");
      else if (marketing && s.consentRequired && !m.consent[j.channel]) skip("no_consent");
      else if ((j.channel === "whatsapp" || j.channel === "sms") && !m.phone) skip("no_phone");
      else {
        const gate = marketing ? frequencyGate(sends, m.id, atIso, s) : null;
        if (gate) skip(gate);
        else if (quiet && marketing) skip("quiet_hours");
        else {
          const dry = !!opts.dryRun || !!setup;
          items.push({ ...base, key, status: dry ? "dry_run" : "send", ...(setup ? { setup } : {}), text, send });
          sends.push(send); // later journeys in this run see it
        }
      }
    }
  }
  const counts = { send: 0, dry_run: 0, skipped: 0 };
  for (const i of items) counts[i.status]++;
  return { items, sends: items.filter((i) => i.status === "send").map((i) => i.send!), counts };
}

/** One log line per item — ids and template only, never phone numbers or names. */
export function describeItem(i: JourneyRunItem): string {
  const head = `[journeys] ${i.status === "send" ? "queue" : i.status === "dry_run" ? "would send" : "skip"} ${i.trigger} → customer ${i.customerId} via ${i.channel} (restaurant ${i.restaurantId})`;
  if (i.status === "skipped") return `${head}: ${i.reason}`;
  return i.setup ? `${head} — ${i.setup}` : head;
}

/** Minimal rebuild of a runner input from lg_docs rows (Edge function; no settings defaults import). */
export function inputFromDocs(restaurantId: string, rows: { kind: string; data: Record<string, unknown> }[]): JourneyRunInput | null {
  const of = <T,>(k: string) => rows.filter((r) => r.kind === k).map((r) => r.data as unknown as T);
  const settings = of<{ marketing?: MarketingSettings }>("settings")[0];
  if (!settings?.marketing) return null;
  return { restaurantId, marketing: settings.marketing, members: of<Member>("member"), tiers: of<MemberTier>("tier"), sends: of<CampaignSend>("send"), journeys: of<JourneyDef>("journey") };
}

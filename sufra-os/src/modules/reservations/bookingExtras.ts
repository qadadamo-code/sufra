/**
 * Public booking extras (pure): occasions, deposit / policy copy, WhatsApp click-to-chat confirmation, reminder times
 * and the waitlist entry. Settings come from settings.guest.booking (src/data/guestTypes.ts).
 */
import { depositFor, zonedDayHour, type BookingSettings } from "../../data/guestTypes";

export interface Occasion {
  id: string;
  ar: string;
  en: string;
  emoji: string;
  /** reservation tag the floor already understands */
  tag?: "birthday" | "kids" | "vip" | "quiet";
}

export const OCCASIONS: Record<string, Occasion> = {
  birthday: { id: "birthday", ar: "عيد ميلاد", en: "Birthday", emoji: "🎂", tag: "birthday" },
  anniversary: { id: "anniversary", ar: "عيد جواز", en: "Anniversary", emoji: "💍" },
  date: { id: "date", ar: "خروجة رومانسية", en: "Date night", emoji: "🌹", tag: "quiet" },
  business: { id: "business", ar: "اجتماع شغل", en: "Business", emoji: "💼", tag: "quiet" },
  family: { id: "family", ar: "عزومة عيلة", en: "Family", emoji: "👨‍👩‍👧", tag: "kids" },
  graduation: { id: "graduation", ar: "تخرّج", en: "Graduation", emoji: "🎓" },
  engagement: { id: "engagement", ar: "خطوبة", en: "Engagement", emoji: "💐", tag: "vip" },
};

export const occasionsFor = (s: BookingSettings): Occasion[] => s.occasions.map((id) => OCCASIONS[id] ?? { id, ar: id, en: id, emoji: "✨" });

/** the note line the floor sees, e.g. "🎂 عيد ميلاد · Birthday — <guest note>" */
export function bookingNote(occasion: Occasion | null, note: string): string {
  const head = occasion ? `${occasion.emoji} ${occasion.ar} · ${occasion.en}` : "";
  return [head, note.trim()].filter(Boolean).join(" — ").slice(0, 300);
}

export interface DepositQuote {
  amount: number;
  perGuest: number;
  refundUntil: Date | null;
}

export function depositQuote(s: BookingSettings, party: number, startsAt: Date, timeZone = "Africa/Cairo"): DepositQuote {
  const amount = depositFor(s, party, startsAt, timeZone);
  return { amount, perGuest: amount ? s.depositPerGuest : 0, refundUntil: amount ? new Date(startsAt.getTime() - s.refundHours * 3600_000) : null };
}

/** is this slot a "peak" one (for the hint next to the time) */
export function isPeak(s: BookingSettings, at: Date, timeZone = "Africa/Cairo"): boolean {
  const z = zonedDayHour(at, timeZone);
  return s.peakDays.includes(z.day) && z.hour >= s.peakFromHour;
}

/** Egyptian mobile → international digits for wa.me (01xxxxxxxxx → 201xxxxxxxxx); null when not a phone */
export function waNumber(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/[٠-٩]/g, (x) => String("٠١٢٣٤٥٦٧٨٩".indexOf(x))).replace(/[^\d]/g, "");
  if (/^01[0125]\d{8}$/.test(d)) return "2" + d;
  if (/^201[0125]\d{8}$/.test(d)) return d;
  if (/^0\d{8,9}$/.test(d)) return "20" + d.slice(1); // landline (WhatsApp Business on a landline)
  if (/^\d{10,15}$/.test(d)) return d;
  return null;
}

export function confirmationText(p: { restaurant: string; when: string; party: number; name: string; occasion: Occasion | null; lang: "ar" | "en" }): string {
  return p.lang === "ar"
    ? `أهلاً ${p.restaurant} 👋\nحجزت عن طريق سُفرة: ${p.when} لـ ${p.party} أفراد باسم ${p.name}${p.occasion ? ` (${p.occasion.ar} ${p.occasion.emoji})` : ""}.\nممكن تأكدوا؟ شكرًا`
    : `Hi ${p.restaurant} 👋\nI booked via Sufra: ${p.when} for ${p.party} under ${p.name}${p.occasion ? ` (${p.occasion.en} ${p.occasion.emoji})` : ""}.\nCould you confirm? Thanks`;
}

/** WhatsApp click-to-chat link (no API, no key) — null when the restaurant has no usable number */
export function whatsappLink(phone: string | null | undefined, text: string): string | null {
  const n = waNumber(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null;
}

/** when reminders should go out (future only, newest first) — the Voice & Conversations team sends them */
export function reminderTimes(startsAt: Date, hours: number[], now: Date): Date[] {
  return [...new Set(hours)]
    .filter((h) => h > 0)
    .sort((a, b) => b - a)
    .map((h) => new Date(startsAt.getTime() - h * 3600_000))
    .filter((t) => t.getTime() > now.getTime());
}

/** .ics for "add to calendar" (no server needed) */
export function icsFor(p: { title: string; startsAt: Date; minutes: number; location: string; id: string }): string {
  const f = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const esc = (s: string) => s.replace(/[\\,;]/g, (m) => `\\${m}`).replace(/\n/g, "\\n");
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Sufra//Booking//EN", "BEGIN:VEVENT", `UID:${p.id}@sufra`, `DTSTAMP:${f(new Date())}`, `DTSTART:${f(p.startsAt)}`, `DTEND:${f(new Date(p.startsAt.getTime() + p.minutes * 60000))}`, `SUMMARY:${esc(p.title)}`, `LOCATION:${esc(p.location)}`, "BEGIN:VALARM", "TRIGGER:-PT2H", "ACTION:DISPLAY", "DESCRIPTION:Reminder", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
}

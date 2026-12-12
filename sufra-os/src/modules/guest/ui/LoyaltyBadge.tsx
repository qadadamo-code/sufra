/**
 * Fills SmartWaiter's `loyaltySlot` on the guest pages: the guest's points + tier (from the Loyalty module's public
 * pure exports, ../club.ts) when they joined on this device, otherwise a "join the club" CTA with a two-field join
 * through the existing public guest_join_loyalty RPC. No loyalty internals touched.
 */
import { useEffect, useState } from "react";
import { Gift, Sparkles } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { Button, Input } from "@/ui";
import { normalizePhone, type GuestService } from "../api/service";
import { CLUB_EVENT, clubView, readClub, saveClub, type GuestClub } from "../club";

export function LoyaltyBadge({ svc, slug, checkId }: { svc: GuestService; slug: string; checkId?: string | null }) {
  const { L, loc } = useT();
  const [club, setClub] = useState<GuestClub | null>(() => readClub(slug));
  const [joining, setJoining] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<string>).detail === slug && setClub(readClub(slug));
    window.addEventListener(CLUB_EVENT, on);
    return () => window.removeEventListener(CLUB_EVENT, on);
  }, [slug]);

  const join = async () => {
    if (!normalizePhone(phone)) return setErr(L("رقم موبايل مصري صحيح (01xxxxxxxxx)", "A valid Egyptian mobile (01xxxxxxxxx)"));
    setErr(null);
    setBusy(true);
    try {
      const r = await svc.joinLoyalty(slug, { name, phone, checkId });
      saveClub(slug, r.points);
      setClub(readClub(slug) ?? { points: r.points, at: new Date().toISOString() });
      setJoining(false);
    } catch {
      setErr(L("حصلت مشكلة، جرّب تاني", "Something went wrong, try again"));
    } finally {
      setBusy(false);
    }
  };

  if (club) {
    const v = clubView(club.points);
    return (
      <div className="flex items-center gap-2.5 rounded-2xl border border-brass/30 bg-brass-soft/60 px-3 py-2" aria-label={L("نادي سُفرة", "Sufra club")}>
        <span className="grid size-8 shrink-0 place-items-center rounded-full text-white" style={{ background: v.tier?.color ?? "var(--sf-brass)" }} aria-hidden>
          <Sparkles className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-bold">
            {v.tier ? loc(v.tier.name) : L("عضو", "Member")} · <span className="num">{v.points}</span> {L("نقطة", "pts")}
          </p>
          {v.next ? (
            <>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v.pct} aria-label={L(`للمستوى ${loc(v.next.name)}`, `To ${loc(v.next.name)}`)}>
                <div className="h-full rounded-full bg-brass" style={{ width: `${v.pct}%` }} />
              </div>
              <p className="mt-0.5 text-[11.5px] text-muted">{L(`فاضل ${v.missing} نقطة لـ${loc(v.next.name)}`, `${v.missing} pts to ${loc(v.next.name)}`)}</p>
            </>
          ) : null}
        </div>
      </div>
    );
  }

  if (!joining) {
    return (
      <button type="button" onClick={() => setJoining(true)} className="flex w-full items-center gap-2.5 rounded-2xl border border-brass/30 bg-brass-soft/60 px-3 py-2 text-start text-[13px] hover:brightness-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass">
        <Gift className="size-5 shrink-0 text-brass" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block font-bold">{L("انضم لنادي سُفرة", "Join the Sufra club")}</span>
          <span className="block text-[11.5px] text-muted">{L("نقط على كل طلب وهدية في عيد ميلادك", "Points on every order and a birthday treat")}</span>
        </span>
        <span className="text-[12.5px] font-semibold text-brass">{L("انضم", "Join")}</span>
      </button>
    );
  }

  return (
    <div className="grid gap-2 rounded-2xl border border-brass/30 bg-brass-soft/60 p-3">
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={L("اسمك", "Your name")} autoComplete="name" aria-label={L("اسمك", "Your name")} />
      <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01xxxxxxxxx" inputMode="tel" autoComplete="tel" dir="ltr" aria-label={L("الموبايل", "Mobile")} error={err ?? undefined} />
      <div className="flex gap-2">
        <Button variant="brass" size="md" block onClick={join} loading={busy}>{L("انضم", "Join")}</Button>
        <Button variant="ghost" size="md" onClick={() => setJoining(false)}>{L("بعدين", "Later")}</Button>
      </div>
      <p className="text-[11.5px] text-muted">{L("هنستخدم رقمك للنقط بس", "We only use your number for points")}</p>
    </div>
  );
}

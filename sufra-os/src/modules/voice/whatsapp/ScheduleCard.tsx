/**
 * «Runs by itself» — what the unattended schedule (api/voice-cron.ts, every 15 minutes) did: one row per automated
 * WhatsApp event (wa_automation_runs, 0113), live or dry run. Read-only; owners/admins/managers (RLS).
 */
import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { useSession } from "@/auth/session";
import { useRepo } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { Badge, Card, CardHeader, EmptyState } from "@/ui";
import { SKIP_LABEL, type SkipReason } from "../lib/waAutomations";

interface Run {
  kind: string;
  event_key: string;
  mode: "live" | "dry";
  status: "claimed" | "sent" | "failed" | "skipped" | "dry_run";
  reason: string | null;
  error: string | null;
  created_at: string;
}
type Q = { select(c: string): Q; eq(c: string, v: string): Q; order(c: string, o: { ascending: boolean }): Q; limit(n: number): PromiseLike<{ data: Run[] | null; error: unknown }> };
type Client = { from(t: string): Q };

const TONE = { sent: "ok", dry_run: "info", skipped: "neutral", failed: "danger", claimed: "warn" } as const;

export function ScheduleCard() {
  const { L, lang } = useT();
  const repo = useRepo();
  const { restaurant, can } = useSession();
  const [runs, setRuns] = useState<Run[] | null | "local">(null);
  useEffect(() => {
    if (repo.kind === "local") return setRuns("local");
    const c = (repo as unknown as { client?: Client }).client;
    if (!c || !restaurant) return;
    let off = false;
    void Promise.resolve(c.from("wa_automation_runs").select("kind,event_key,mode,status,reason,error,created_at").eq("restaurant_id", restaurant.id).order("created_at", { ascending: false }).limit(30))
      .then(({ data }) => !off && setRuns(data ?? []))
      .catch(() => !off && setRuns([]));
    return () => {
      off = true;
    };
  }, [repo, restaurant]);
  if (!can("settings.view")) return null;
  const dry = Array.isArray(runs) && runs.length > 0 && runs.every((r) => r.mode === "dry");
  return (
    <Card>
      <CardHeader
        icon={<Clock />}
        title={L("بيشتغل لوحده", "Runs by itself")}
        subtitle={L("كل ١٥ دقيقة على السيرفر — كل حدث بيتبعت مرة واحدة بس", "Every 15 minutes on the server — each event is sent once, ever")}
        action={dry ? <Badge tone="info">{L("تجريبي: بيسجل اللي كان هيتبعت", "Dry run: logs what it would send")}</Badge> : null}
      />
      {runs === "local" ? (
        <p className="p-4 text-[13px] text-muted">{L("النسخة التجريبية: الجدول بيشتغل على السيرفر بس. محتاج CRON_SECRET و SUPABASE_SERVICE_ROLE_KEY.", "Demo copy: the schedule runs on the server only. Needs CRON_SECRET and SUPABASE_SERVICE_ROLE_KEY.")}</p>
      ) : runs && runs.length ? (
        <ul className="divide-y divide-line">
          {runs.map((r) => (
            <li key={`${r.kind}:${r.event_key}:${r.mode}`} className="flex flex-wrap items-center gap-2 p-3 text-[13px]">
              <Badge tone={TONE[r.status]}>{r.status === "dry_run" ? L("تجريبي", "dry run") : r.status}</Badge>
              <span className="font-bold">{r.kind}</span>
              <span className="min-w-0 flex-1 truncate text-muted">{r.reason && r.reason in SKIP_LABEL ? L(SKIP_LABEL[r.reason as SkipReason].ar, SKIP_LABEL[r.reason as SkipReason].en) : (r.error ?? "")}</span>
              <span className="num text-muted">{new Date(r.created_at).toLocaleString(lang === "ar" ? "ar-EG" : "en-GB", { dateStyle: "short", timeStyle: "short" })}</span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState compact icon={<Clock />} title={L("لسه ما اشتغلش", "No runs yet")} body={L("محتاج CRON_SECRET على Vercel", "Needs CRON_SECRET on Vercel")} />
      )}
    </Card>
  );
}

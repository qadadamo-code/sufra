/**
 * /messages/analytics — conversation analytics (spec headline 5): response times, chat → order conversion, top
 * questions, sentiment, branch & staff comparison, volume by hour, SLA compliance, voice usage, CSV export.
 */
import { useMemo, useState } from "react";
import { BarChart3, Download, Frown, Gauge, MessageCircleQuestion, ShoppingBag, Smile, Timer } from "lucide-react";
import { useSession } from "@/auth/session";
import { useLive } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, CardHeader, EmptyState, KpiStrip, Segmented } from "@/ui";
import { byGroup, conversationSentiment, conversion, QUESTION_LABEL, responseTimes, since, toCsv, topQuestions, volumeByHour, voiceSummary } from "../lib/analytics";
import { slaState, type Conv } from "../lib/waInbox";
import { useVoiceSettings } from "../ui/useVoice";

const mins = (sec: number | null, lang: "ar" | "en") => (sec === null ? "—" : sec < 90 ? (lang === "ar" ? `${Math.round(sec)} ث` : `${Math.round(sec)} s`) : lang === "ar" ? `${Math.round(sec / 60)} د` : `${Math.round(sec / 60)} min`);

export default function AnalyticsPage() {
  const { L, lang } = useT();
  const { can } = useSession();
  const { conv: cs } = useVoiceSettings();
  const [period, setPeriod] = useState<"today" | "7d" | "30d">("7d");
  const now = useMemo(() => new Date(), []);
  const from = since(period, now);
  const convsAll = useLive("conversations").data as Conv[];
  const msgsAll = useLive("messages").data;
  const ordersAll = useLive("orders").data;
  const branches = useLive("branches").data;
  const members = useLive("memberships").data;
  const sessions = useLive("voiceSessions").data.filter((s) => Date.parse(s.createdAt) >= from);

  const data = useMemo(() => {
    // automated sends are kept for volume; response times skip them when excludeAutomated (inside responseTimes)
    const msgs = msgsAll.filter((m) => Date.parse(m.createdAt) >= from);
    const ids = new Set(msgs.map((m) => m.conversationId));
    const convs = convsAll.filter((c) => ids.has(c.id));
    const rt = responseTimes(msgs, cs.analytics.responseTargetSec, cs.analytics.excludeAutomated);
    const conv = conversion(convs, msgs, ordersAll, cs.analytics.conversionWindowHours);
    const sentiments = convs.map((c) => conversationSentiment(msgs.filter((m) => m.conversationId === c.id && m.direction === "in").map((m) => m.body)));
    const neg = sentiments.filter((s) => s === "negative").length;
    const pos = sentiments.filter((s) => s === "positive").length;
    const top = topQuestions(msgs, cs.analytics.topQuestions);
    const hours = volumeByHour(msgs);
    const byBranch = byGroup(convs, msgs, (c) => c.branchId ?? "central", cs.analytics.responseTargetSec);
    const byAgent = byGroup(convs.filter((c) => c.assignedTo), msgs, (c) => c.assignedTo ?? "", cs.analytics.responseTargetSec).filter((r) => r.conversations >= cs.analytics.minForRanking);
    const slaMet = convs.filter((c) => {
      const s = slaState({ ...c, status: "open" }, msgs, new Date(Date.parse(c.lastMessageAt ?? c.createdAt) + 1), cs.sla);
      return s.state === "met";
    }).length;
    return { msgs, convs, rt, conv, neg, pos, top, hours, byBranch, byAgent, slaMet };
  }, [msgsAll, convsAll, ordersAll, from, cs]);
  const voice = useMemo(() => voiceSummary(sessions), [sessions]);

  if (!can("reports.view")) return <EmptyState icon={<BarChart3 />} title={L("مش متاح لدورك", "Not available for your role")} />;
  const maxHour = Math.max(1, ...data.hours);
  const branchName = (k: string) => (k === "central" ? L("الرقم الرئيسي", "Central") : (branches.find((b) => b.id === k)?.name[lang] ?? "—"));

  const exportCsv = () => {
    const rows = data.convs.map((c) => {
      const ms = data.msgs.filter((m) => m.conversationId === c.id);
      const first = responseTimes(ms, cs.analytics.responseTargetSec, cs.analytics.excludeAutomated).first[0] ?? null;
      return [c.name, c.phone, branchName(c.branchId ?? "central"), members.find((m) => m.id === c.assignedTo)?.name ?? "", c.status, ms.length, first === null ? null : Math.round(first), data.conv.convertedIds.includes(c.id) ? 1 : 0, conversationSentiment(ms.filter((m) => m.direction === "in").map((m) => m.body)), c.tags.join(" ")];
    });
    const csv = toCsv(["name", "phone", "branch", "assignee", "status", "messages", "first_reply_sec", "converted", "sentiment", "tags"], rows);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `conversations-${period}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented size="sm" label={L("الفترة", "Period")} value={period} onChange={setPeriod} options={[{ value: "today", label: L("النهارده", "Today") }, { value: "7d", label: L("٧ أيام", "7 days") }, { value: "30d", label: L("٣٠ يوم", "30 days") }]} />
        {cs.analytics.export ? (
          <Button size="sm" variant="outline" icon={<Download />} onClick={exportCsv} disabled={!data.convs.length}>
            {L("صدّر CSV", "Export CSV")}
          </Button>
        ) : null}
      </div>
      <KpiStrip
        items={[
          { key: "first", label: L("وسيط أول رد", "Median first reply"), value: mins(data.rt.medianFirst, lang), icon: <Timer />, hint: L(`٩٠٪ خلال ${mins(data.rt.p90First, "ar")}`, `90% within ${mins(data.rt.p90First, "en")}`), tone: data.rt.medianFirst !== null && data.rt.medianFirst > cs.analytics.responseTargetSec ? "warn" : "ok" },
          { key: "target", label: L("في الهدف", "Within target"), value: `${Math.round(data.rt.withinTarget * 100)}%`, icon: <Gauge />, hint: L(`هدف ${mins(cs.analytics.responseTargetSec, "ar")}`, `Target ${mins(cs.analytics.responseTargetSec, "en")}`) },
          { key: "conv", label: L("محادثة → طلب", "Chat → order"), value: `${Math.round(data.conv.rate * 100)}%`, icon: <ShoppingBag />, hint: L(`${data.conv.converted} من ${data.conv.conversations}`, `${data.conv.converted} of ${data.conv.conversations}`) },
          { key: "sent", label: L("زعلانين", "Negative"), value: data.neg, icon: <Frown />, tone: data.neg ? "danger" : "ok", hint: L(`${data.pos} مبسوطين`, `${data.pos} positive`) },
          { key: "sla", label: L("التزام SLA", "SLA met"), value: data.convs.length ? `${Math.round((data.slaMet / data.convs.length) * 100)}%` : "—", icon: <Smile /> },
        ]}
      />
      {!data.convs.length ? (
        <EmptyState icon={<BarChart3 />} title={L("مفيش محادثات في الفترة دي", "No conversations in this period")} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader icon={<MessageCircleQuestion />} title={L("أكتر الأسئلة", "Top questions")} />
            <ol className="grid gap-2 p-4">
              {data.top.map((q) => (
                <li key={q.kind} className="grid gap-0.5">
                  <span className="flex justify-between gap-2 text-[14px] font-semibold">
                    {L(QUESTION_LABEL[q.kind].ar, QUESTION_LABEL[q.kind].en)} <span className="num">{q.count}</span>
                  </span>
                  <span className="truncate text-[12px] text-muted">«{q.sample}»</span>
                </li>
              ))}
            </ol>
          </Card>
          <Card>
            <CardHeader icon={<BarChart3 />} title={L("الرسايل بالساعة", "Messages by hour")} />
            <div className="flex h-40 items-end gap-0.5 p-4" role="img" aria-label={L("رسم الرسايل بالساعة", "Messages by hour chart")}>
              {data.hours.map((v, h) => (
                <div key={h} className="flex flex-1 flex-col items-center gap-1" title={`${h}:00 — ${v}`}>
                  <div className="w-full rounded-t bg-primary/80" style={{ height: `${(v / maxHour) * 100}%`, minHeight: v ? 2 : 0 }} />
                  {h % 6 === 0 ? <span className="num text-[10px] text-faint">{h}</span> : null}
                </div>
              ))}
            </div>
          </Card>
          {cs.analytics.branchCompare ? (
            <Card>
              <CardHeader title={L("مقارنة الفروع", "Branch comparison")} />
              <table className="w-full text-[14px]">
                <thead className="text-[12px] text-muted">
                  <tr>
                    <th className="p-2 text-start">{L("الفرع", "Branch")}</th>
                    <th className="p-2">{L("محادثات", "Chats")}</th>
                    <th className="p-2">{L("أول رد", "First reply")}</th>
                    <th className="p-2">{L("زعلانين", "Negative")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byBranch.map((r) => (
                    <tr key={r.key} className="border-t border-line">
                      <td className="p-2">{branchName(r.key)}</td>
                      <td className="num p-2 text-center">{r.conversations}</td>
                      <td className="num p-2 text-center">{mins(r.medianFirst, lang)}</td>
                      <td className="num p-2 text-center">{r.negative ? <Badge tone="danger">{r.negative}</Badge> : 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}
          <Card>
            <CardHeader title={L("أداء الموظفين", "Staff performance")} subtitle={L(`من ${cs.analytics.minForRanking} محادثات فأكتر`, `${cs.analytics.minForRanking}+ conversations`)} />
            {data.byAgent.length ? (
              <ul className="grid gap-1 p-4 text-[14px]">
                {data.byAgent.map((r) => (
                  <li key={r.key} className="flex justify-between gap-2">
                    <span>{members.find((m) => m.id === r.key)?.name ?? "—"}</span>
                    <span className="num text-muted">
                      {r.conversations} · {mins(r.medianFirst, lang)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState compact title={L("لسه مفيش كفاية", "Not enough yet")} />
            )}
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader title={L("الصوت", "Voice")} subtitle={L("جلسات الجرسون الصوتي والإملاء والمطبخ (من غير أي تسجيل صوت)", "Voice waiter, dictation and kitchen sessions (no audio kept)")} />
            <div className="grid gap-2 p-4 sm:grid-cols-4">
              <p>
                <span className="num text-[22px] font-bold">{voice.sessions}</span> <span className="text-muted">{L("جلسة", "sessions")}</span>
              </p>
              <p>
                <span className="num text-[22px] font-bold">{voice.orders}</span> <span className="text-muted">{L("طلب بالصوت", "voice orders")}</span>
              </p>
              <p>
                <span className="num text-[22px] font-bold">{voice.minutes}</span> <span className="text-muted">{L("دقيقة", "minutes")}</span>
              </p>
              <p className="flex flex-wrap gap-1">
                {Object.entries(voice.intents)
                  .sort((a, b) => b[1] - a[1])
                  .slice(0, 4)
                  .map(([k, v]) => (
                    <Badge key={k} tone="info">
                      {k} {v}
                    </Badge>
                  ))}
              </p>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

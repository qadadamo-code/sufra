/**
 * H6 — Platform admin control room (/partners, platform_admin only). Spec: docs/spec/partners-trust.md §H6.
 * Tabs (?tab=): overview · queue · partners · desk · money · risk · policy · audit.
 */
import { lazy, Suspense, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, ClipboardCheck, Clock, FileSearch, Gauge, Handshake, History, Inbox, PlayCircle, RotateCcw, Scale, ShieldAlert, SlidersHorizontal, Users, Wallet } from "lucide-react";
import type { PartnerApplication, PartnerKind, RejectReason } from "@/data/partnerTypes";
import { PARTNER_KINDS } from "@/data/partnerTypes";
import { useT } from "@/i18n/i18n";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Button, Card, CardHeader, Dialog, Sheet, StatTile, Tabs, Textarea, useToast } from "@/ui";
import { cn } from "@/lib/cn";
import { usePartnersState, resetDemo } from "./store";
import { funnel, queueHealth, queueOrder, shortage, slaState, nudgeFor } from "./smart";
import { KIND_LABEL, REJECT_LABEL, SLOT_LABEL } from "./policy";
import { GOVERNORATES, checklistFor, STEP_LABEL } from "./checklist";
import { acceptanceScore, PART_LABEL, suggestOutcome } from "./scoring";
import { completion } from "./checks";
import { assign, decide, logDocView, requestInfo, rerunChecks, REVIEWERS, runDaily, setDocStatus, tick, type RunReport } from "./service";
import { remaining } from "./escrow";
import { isOpen } from "./disputes";
import { viewUrl } from "./docs";
import { useActor, useNow, useRun } from "./hooks";
import { usePartnersSync } from "./sync";
import { Countdown, Empty, fmtDateTime, KindBadge, KV, Pill, RiskPill, ScorePill, StatusBadge, SyncGate, useMoney } from "./ui";
import { useRepo } from "@/data/hooks";

const Directory = lazy(() => import("./admin/Directory"));
const Desk = lazy(() => import("./admin/Desk"));
const MoneyTab = lazy(() => import("./admin/Money"));
const RiskTab = lazy(() => import("./admin/Risk"));
const PolicyTab = lazy(() => import("./admin/PolicyEditor"));
const AuditTab = lazy(() => import("./admin/Audit"));

type Tab = "overview" | "queue" | "partners" | "desk" | "money" | "risk" | "policy" | "audit";
const TABS: Tab[] = ["overview", "queue", "partners", "desk", "money", "risk", "policy", "audit"];

export default function ControlRoom() {
  const { L } = useT();
  const [sp, setSp] = useSearchParams();
  const tab = (TABS.includes(sp.get("tab") as Tab) ? sp.get("tab") : "overview") as Tab;
  const sync = usePartnersSync();
  const s = usePartnersState((x) => x);
  const nowIso = useNow();
  const q = useMemo(() => queueHealth(s.applications, s.policy, nowIso), [s.applications, s.policy, nowIso]);
  const openDisputes = s.disputes.filter(isOpen).length;
  const openFlags = s.flags.filter((f) => f.status === "open").length;
  const setTab = (t: Tab) => setSp((p) => { const n = new URLSearchParams(p); n.set("tab", t); return n; }, { replace: true });
  return (
    <div className="grid gap-5">
      <PageHeader icon={<Handshake />} kicker={L("منصة سُفرة", "Sufra platform")} title={L("الشركاء والثقة", "Partners & trust")} subtitle={L("الطلبات والمراجعة والمستويات والنزاعات والضمان — كله في مكان واحد", "Applications, review, tiers, disputes and escrow in one place")} />
      <Tabs
        label={L("أقسام الشركاء", "Partner sections")}
        value={tab}
        onChange={setTab}
        items={[
          { value: "overview", label: L("نظرة عامة", "Overview"), icon: <Gauge /> },
          { value: "queue", label: L("المراجعة", "Review queue"), icon: <Inbox />, count: q.waiting },
          { value: "partners", label: L("الشركاء", "Partners"), icon: <Users /> },
          { value: "desk", label: L("النزاعات والتظلمات", "Disputes & appeals"), icon: <Scale />, count: openDisputes },
          { value: "money", label: L("الضمان والدفتر", "Escrow & ledger"), icon: <Wallet /> },
          { value: "risk", label: L("المخاطر", "Risk"), icon: <ShieldAlert />, count: openFlags },
          { value: "policy", label: L("السياسات", "Policy"), icon: <SlidersHorizontal /> },
          { value: "audit", label: L("السجل", "Audit"), icon: <History /> },
        ]}
      />
      {sync.error || (sync.cloud && !sync.ready) ? <SyncGate sync={sync} /> : null}
      {sync.cloud && !sync.ready ? null : (
      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-surface-2" />}>
        {tab === "overview" ? <Overview onGo={setTab} /> : null}
        {tab === "queue" ? <Queue /> : null}
        {tab === "partners" ? <Directory /> : null}
        {tab === "desk" ? <Desk /> : null}
        {tab === "money" ? <MoneyTab /> : null}
        {tab === "risk" ? <RiskTab /> : null}
        {tab === "policy" ? <PolicyTab /> : null}
        {tab === "audit" ? <AuditTab /> : null}
      </Suspense>
      )}
    </div>
  );
}

/* ───────── overview (H6.1, H6.2, S.11) ───────── */

function Overview({ onGo }: { onGo: (t: Tab) => void }) {
  const { L, loc } = useT();
  const s = usePartnersState((x) => x);
  const nowIso = useNow();
  const money = useMoney();
  const actor = useActor();
  const [report, setReport] = useState<RunReport | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const f = useMemo(() => funnel(s.applications, s.partners, s.policy, nowIso), [s, nowIso]);
  const q = useMemo(() => queueHealth(s.applications, s.policy, nowIso), [s.applications, s.policy, nowIso]);
  const active = s.partners.filter((p) => p.status === "active").length;
  const suspended = s.partners.filter((p) => p.status === "suspended").length;
  const held = s.escrows.reduce((a, e) => a + Math.max(0, remaining(e)), 0);
  const frozen = s.escrows.reduce((a, e) => a + e.frozen, 0);
  const short = useMemo(() => shortage(s.partners, "driver", GOVERNORATES.slice(0, 8).map((g) => g.id)).slice(0, 4), [s.partners]);
  const run = () => setReport(runDaily(actor));
  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} label={L("مستني مراجعة", "Waiting review")} value={<span className="num">{q.waiting}</span>} sub={q.overdue ? L(`${q.overdue} متأخر`, `${q.overdue} overdue`) : L("كله في الميعاد", "All on time")} tone={q.alert ? "danger" : "primary"} icon={<Inbox />} />
        <StatTile index={1} label={L("شركاء نشطين", "Active partners")} value={<span className="num">{active}</span>} sub={L(`${suspended} موقوف`, `${suspended} suspended`)} tone="ok" icon={<Users />} />
        <StatTile index={2} label={L("نزاعات مفتوحة", "Open disputes")} value={<span className="num">{s.disputes.filter(isOpen).length}</span>} sub={L(`${s.flags.filter((x) => x.status === "open").length} علامة مخاطرة`, `${s.flags.filter((x) => x.status === "open").length} risk flags`)} tone="warn" icon={<Scale />} />
        <StatTile index={3} label={L("فلوس في الضمان", "Held in escrow")} value={money(held)} sub={L(`${money(frozen)} مجمّد`, `${money(frozen)} frozen`)} tone="brass" icon={<Wallet />} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader icon={<ClipboardCheck />} title={L("قمع الانضمام", "Onboarding funnel")} subtitle={L(`آخر ${s.policy.admin.funnelRangeDays} يوم`, `Last ${s.policy.admin.funnelRangeDays} days`)} />
          <div className="overflow-x-auto px-5 pb-4">
            <table className="w-full min-w-[30rem] text-[13.5px]">
              <thead className="text-start text-muted">
                <tr>
                  <th className="py-2 text-start font-medium">{L("النوع", "Type")}</th>
                  <th className="py-2 text-end font-medium">{L("قدّم", "Applied")}</th>
                  <th className="py-2 text-end font-medium">{L("اتقبل", "Approved")}</th>
                  <th className="py-2 text-end font-medium">{L("اشتغل", "Working")}</th>
                  <th className="py-2 text-end font-medium">{L("اترفض", "Rejected")}</th>
                  <th className="py-2 text-end font-medium">{L("التحويل", "Conversion")}</th>
                </tr>
              </thead>
              <tbody>
                {f.map((r) => (
                  <tr key={r.kind} className={cn("border-t border-line", r.kind === "all" && "font-semibold")}>
                    <td className="py-2">{r.kind === "all" ? L("الكل", "All") : loc(KIND_LABEL[r.kind])}</td>
                    <td className="num py-2 text-end">{r.applied}</td>
                    <td className="num py-2 text-end">{r.verified}</td>
                    <td className="num py-2 text-end">{r.active}</td>
                    <td className="num py-2 text-end">{r.rejected}</td>
                    <td className="num py-2 text-end">{r.applied ? Math.round((r.verified / r.applied) * 100) : 0}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <CardHeader icon={<Clock />} title={L("صحة طابور المراجعة", "Queue health")} action={<Button size="sm" variant="soft" onClick={() => onGo("queue")}>{L("افتح الطابور", "Open queue")}</Button>} />
          <div className="grid gap-3 px-5 pb-5">
            <KV
              rows={[
                [L("متأخر عن الـSLA", "Past SLA"), <span key="o" className={cn("num", q.overdue ? "text-danger" : "")}>{q.overdue}</span>],
                [L("قرب ينتهي", "Due soon"), <span key="d" className="num">{q.dueSoon}</span>],
                [L("مستني رد المتقدم", "Waiting on applicant"), <span key="p" className="num">{q.paused}</span>],
                [L("متوسط وقت القرار", "Median time to decide"), q.p50Hours === null ? "—" : <span key="h" className="num">{L(`${q.p50Hours} ساعة`, `${q.p50Hours} h`)}</span>],
                [L("اتقرر جوّه الـSLA", "Decided within SLA"), q.withinSlaPct === null ? "—" : <span key="w" className="num">{q.withinSlaPct}%</span>],
              ]}
            />
            <div className="flex flex-wrap gap-1.5">
              {q.byAssignee.map((x) => (
                <Badge key={x.who} tone="neutral" size="sm">
                  {x.who === "—" ? L("مش متوزّع", "Unassigned") : x.who} · <span className="num">{x.n}</span>
                </Badge>
              ))}
            </div>
            {q.alert ? (
              <div className="flex items-center gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] text-danger">
                <AlertTriangle className="size-4" /> {L("الطابور متأخر — وزّع الحالات أو زوّد المراجعين", "The queue is late — reassign cases or add reviewers")}
              </div>
            ) : null}
          </div>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader icon={<PlayCircle />} title={L("التشغيل اليومي", "Daily run")} subtitle={L("ترقية/تنزيل المستويات، فك الإيقاف، المستندات المنتهية، تصعيد النزاعات، صرف الضمان، التذكيرات، علامات المخاطرة", "Tier moves, suspension lifts, expired documents, dispute escalation, escrow release, nudges, risk flags")} />
          <div className="grid gap-3 px-5 pb-5">
            <div className="flex flex-wrap gap-2">
              <Button icon={<PlayCircle />} onClick={run}>{L("شغّل دلوقتي", "Run now")}</Button>
              <Button variant="ghost" icon={<RotateCcw />} onClick={() => setConfirmReset(true)}>{L("رجّع بيانات التجربة", "Reset demo data")}</Button>
            </div>
            {report ? (
              <div className="grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-3">
                {(
                  [
                    [L("ترقية", "Promoted"), report.promoted],
                    [L("تنزيل", "Demoted"), report.demoted],
                    [L("فك إيقاف", "Lifted"), report.lifted],
                    [L("مستندات منتهية", "Expired docs"), report.expiredActions],
                    [L("نزاعات اتصعّدت", "Disputes escalated"), report.disputesEscalated],
                    [L("ضمان اتصرف", "Escrows released"), report.escrowsReleased],
                    [L("استلام تلقائي", "Auto receipts"), report.autoReceipts],
                    [L("تذكيرات", "Nudges"), report.nudges],
                    [L("علامات مخاطرة", "Risk flags"), report.flags],
                  ] as const
                ).map(([k, v]) => (
                  <div key={String(k)} className="rounded-xl bg-surface-2 px-3 py-2">
                    <div className="text-muted">{k}</div>
                    <div className="num text-[17px] font-bold">{v}</div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </Card>
        <Card>
          <CardHeader icon={<Users />} title={L("محافظات محتاجة سوّاقين", "Governorates short of drivers")} subtitle={L("علشان حملات الاستقطاب", "For recruitment campaigns")} />
          <ul className="grid gap-2 px-5 pb-5">
            {short.map((x) => (
              <li key={x.governorate} className="flex items-center justify-between rounded-xl bg-surface-2 px-3 py-2 text-[13.5px]">
                <span>{loc(GOVERNORATES.find((g) => g.id === x.governorate)!.name)}</span>
                <Badge tone={x.count === 0 ? "danger" : x.count < 2 ? "warn" : "ok"} size="sm">
                  <span className="num">{x.count}</span> {L("سوّاق", "drivers")}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Dialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title={L("ترجع بيانات التجربة؟", "Reset the demo data?")}
        description={L("كل الطلبات والقرارات اللي عملتها هنا هتتمسح من الجهاز ده.", "Everything you changed here is erased from this device.")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmReset(false)}>{L("لا", "Cancel")}</Button>
            <Button variant="danger" onClick={() => { resetDemo(); setReport(null); setConfirmReset(false); }}>{L("رجّع", "Reset")}</Button>
          </>
        }
      />
    </div>
  );
}

/* ───────── queue (H2.4) ───────── */

function Queue() {
  const { L, loc, lang } = useT();
  const s = usePartnersState((x) => x);
  const nowIso = useNow();
  const [kind, setKind] = useState<PartnerKind | "all">("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const rows = useMemo(() => {
    const q = showDone ? [...s.applications].filter((a) => a.status !== "draft").sort((a, b) => (b.submittedAt ?? "").localeCompare(a.submittedAt ?? "")) : queueOrder(s.applications, s.policy, nowIso);
    return kind === "all" ? q : q.filter((a) => a.kind === kind);
  }, [s.applications, s.policy, nowIso, kind, showDone]);
  const drafts = s.applications.filter((a) => a.status === "draft");
  const open = openId ? s.applications.find((a) => a.id === openId) ?? null : null;
  return (
    <div className="grid gap-4">
      <div className="flex gap-2 overflow-x-auto pb-1">
        <Pill active={kind === "all"} onClick={() => setKind("all")}>{L("الكل", "All")}</Pill>
        {PARTNER_KINDS.map((k) => (
          <Pill key={k} active={kind === k} onClick={() => setKind(k)}>{loc(KIND_LABEL[k])}</Pill>
        ))}
        <span className="mx-1 w-px shrink-0 bg-line" />
        <Pill active={showDone} onClick={() => setShowDone((v) => !v)}>{L("كل الطلبات المرسلة", "All submitted")}</Pill>
      </div>
      {rows.length === 0 ? (
        <Empty icon={<Inbox />} title={L("الطابور فاضي", "The queue is empty")} body={L("مفيش طلبات مستنية مراجعة دلوقتي.", "No applications are waiting for review.")} />
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {rows.map((a) => {
              const st = slaState(a, s.policy, nowIso);
              return (
                <li key={a.id}>
                  <button type="button" onClick={() => setOpenId(a.id)} className="grid w-full gap-2 px-4 py-3 text-start transition-colors hover:bg-surface-2 sm:grid-cols-[1fr_auto] sm:items-center">
                    <div className="grid gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{a.profile.name || L("بدون اسم", "No name")}</span>
                        <span className="num text-[12px] text-faint">{a.code}</span>
                        <KindBadge kind={a.kind} size="sm" />
                        <StatusBadge status={a.status} size="sm" />
                        {a.pendingApproval ? <Badge tone="brass" size="sm">{L("مستني موافقة تانية", "Needs 2nd approval")}</Badge> : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                        <ScorePill score={a.score} />
                        <RiskPill score={a.risk} />
                        <span>{a.assignee ?? L("مش متوزّع", "Unassigned")}</span>
                        <span>· {fmtDateTime(a.submittedAt, lang)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {st === "paused" ? <Badge tone="warn" size="sm">{L("مستني المتقدم", "On applicant")}</Badge> : a.slaDueAt && !a.decision ? <Countdown deadline={a.slaDueAt} now={nowIso} /> : a.decision ? <Badge tone={a.decision.outcome === "approved" ? "ok" : "danger"} size="sm">{a.decision.outcome === "approved" ? L("اتقبل", "Approved") : L("اترفض", "Rejected")}</Badge> : null}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {drafts.length ? (
        <Card>
          <CardHeader icon={<FileSearch />} title={L("طلبات لسه بتتكتب", "Drafts in progress")} subtitle={L("التذكير الذكي بيبعت لهم لو وقفوا", "Smart nudges go out when they stall")} />
          <ul className="grid gap-2 px-5 pb-5 text-[13.5px]">
            {drafts.map((a) => {
              const n = nudgeFor(a, s.policy, nowIso);
              return (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-2">
                  <span className="font-semibold">{a.profile.name || a.code}</span>
                  <span className="text-muted">{loc(KIND_LABEL[a.kind])} · {L("مكتمل", "Done")} <span className="num">{completion(a, s.policy, nowIso)}%</span></span>
                  {n ? <Badge tone="info" size="sm">{L("تذكير جاهز", "Nudge due")}: {loc(STEP_LABEL[n.step])}</Badge> : null}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
      <CaseSheet app={open} onClose={() => setOpenId(null)} />
    </div>
  );
}

/* ───────── the case (H2.1–H2.10) ───────── */

const REASONS: RejectReason[] = ["docs_invalid", "docs_missing", "duplicate", "fraud_suspected", "area_not_served", "fleet_too_small", "quiz_failed", "criminal_record", "unverifiable", "other"];

function CaseSheet({ app, onClose }: { app: PartnerApplication | null; onClose: () => void }) {
  const { L, loc, lang } = useT();
  const s = usePartnersState((x) => x);
  const nowIso = useNow();
  const actor = useActor();
  const run = useRun();
  const repo = useRepo();
  const { toast } = useToast();
  const money = useMoney();
  const [mode, setMode] = useState<null | "approve" | "reject" | "info">(null);
  const [note, setNote] = useState("");
  const [reasons, setReasons] = useState<RejectReason[]>([]);
  const [items, setItems] = useState<string[]>([]);
  const [docNote, setDocNote] = useState("");
  if (!app) return <Sheet open={false} onClose={onClose} title="" />;
  const breakdown = acceptanceScore(app, app.checks, s.policy, nowIso);
  const hint = s.policy.smart.reviewerHints ? suggestOutcome(app.score ?? 0, app.risk ?? 0, app.checks, s.policy, app.kind) : null;
  const decidable = ["submitted", "under_review", "info_requested"].includes(app.status);
  const list = checklistFor(app.kind);
  const p = app.profile;
  const close = () => { setMode(null); setNote(""); setReasons([]); setItems([]); onClose(); };
  const view = async (slot: (typeof app.docs)[number]) => {
    logDocView(app.id, slot.slot, actor);
    const url = await viewUrl(slot.path, repo);
    if (url) window.open(url, "_blank", "noopener");
    else toast({ title: L("نسخة تجريبية", "Demo copy"), description: L("الملف محفوظ محلياً — الرابط الموقّع بيشتغل بعد إعداد التخزين (needs owner setup: SUPABASE_SERVICE_ROLE_KEY)", "Stored locally — signed links work once storage is set up (needs owner setup: SUPABASE_SERVICE_ROLE_KEY)"), tone: "info" });
  };
  const submit = () => {
    if (mode === "info") {
      if (run(() => requestInfo(app.id, items, note, actor), L("اتبعت طلب البيانات", "Info requested")) !== undefined) setMode(null);
      return;
    }
    if (!mode) return;
    const r = run(() => decide(app.id, mode === "approve" ? "approved" : "rejected", mode === "reject" ? reasons : [], note, actor));
    if (r === "needs_second") toast({ title: L("اتسجلت موافقتك الأولى", "First approval recorded"), description: L("مخاطرة عالية: لازم مراجع تاني يوافق", "High risk: a second reviewer must approve"), tone: "info" });
    else if (r) toast({ title: mode === "approve" ? L("اتقبل الشريك", "Partner approved") : L("اترفض الطلب", "Application rejected"), tone: "success" });
    if (r) setMode(null);
  };
  return (
    <Sheet
      open
      onClose={close}
      size="xl"
      title={<span className="flex flex-wrap items-center gap-2">{p.name || app.code} <StatusBadge status={app.status} size="sm" /></span>}
      description={<span className="flex flex-wrap items-center gap-2"><KindBadge kind={app.kind} size="sm" /> <span className="num">{app.code}</span> {app.slaDueAt && decidable ? <Countdown deadline={app.slaDueAt} now={nowIso} /> : null}</span>}
      footer={
        decidable ? (
          <div className="flex w-full flex-wrap gap-2">
            <Button onClick={() => setMode("approve")}>{app.pendingApproval && app.pendingApproval.by !== actor ? L("موافقة تانية", "Second approval") : L("اقبل", "Approve")}</Button>
            <Button variant="danger-soft" onClick={() => setMode("reject")}>{L("ارفض", "Reject")}</Button>
            <Button variant="secondary" onClick={() => setMode("info")} disabled={app.status === "info_requested"}>{L("اطلب بيانات", "Request info")}</Button>
            <Button variant="ghost" onClick={() => run(() => rerunChecks(app.id, actor), L("اتعادت الفحوصات", "Checks re-run"))}>{L("أعد الفحص", "Re-run checks")}</Button>
          </div>
        ) : undefined
      }
    >
      <div className="grid gap-5">
        {hint ? (
          <div className={cn("rounded-xl px-3 py-2 text-[13.5px]", hint.outcome === "approve" ? "bg-ok-soft text-ok" : hint.outcome === "reject" ? "bg-danger-soft text-danger" : "bg-info-soft text-info")}>
            <b>{L("اقتراح:", "Suggestion:")}</b> {hint.outcome === "approve" ? L("قبول", "approve") : hint.outcome === "reject" ? L("رفض", "reject") : L("طلب بيانات", "request info")} — {loc(hint.why)}
          </div>
        ) : null}
        <section className="grid gap-3 sm:grid-cols-2">
          <Card className="p-4">
            <div className="mb-2 font-semibold">{L("البيانات", "Details")}</div>
            <KV
              rows={[
                [L("الاسم القانوني", "Legal name"), p.legalName || "—"],
                [L("المسؤول", "Contact"), p.contactName || "—"],
                [L("الموبايل", "Phone"), <span key="ph" className="num" dir="ltr">{p.phone}</span>],
                [L("المحافظة", "Governorate"), loc(GOVERNORATES.find((g) => g.id === p.governorate)?.name ?? { ar: p.governorate, en: p.governorate })],
                [app.kind === "driver" ? L("الرقم القومي", "National ID") : L("الرقم الضريبي", "Tax id"), <span key="id" className="num" dir="ltr">{app.kind === "driver" ? (p.nationalId ? `${p.nationalId.slice(0, 3)}••••••••${p.nationalId.slice(-3)}` : "—") : p.taxId || "—"}</span>],
                [L("الحساب", "Payout"), app.bank ? <span key="b" className="num" dir="ltr">{app.bank.bankName} ••{app.bank.last4}</span> : "—"],
                [L("الشروط", "Terms"), app.terms ? `${app.terms.version} · ${fmtDateTime(app.terms.acceptedAt, lang)}` : "—"],
                ...(app.kind === "restaurant" ? ([[L("مشتريات شهرية متوقعة", "Expected monthly purchases"), money(p.monthlyVolume)]] as [string, string][]) : []),
              ]}
            />
          </Card>
          <Card className="p-4">
            <div className="mb-2 flex items-center justify-between font-semibold">
              {L("الدرجة", "Score")} <span className="flex gap-1.5"><ScorePill score={app.score} /><RiskPill score={app.risk} /></span>
            </div>
            <ul className="grid gap-1.5 text-[13px]">
              {breakdown.parts.map((x) => (
                <li key={x.key} className="grid grid-cols-[7rem_1fr_3rem] items-center gap-2">
                  <span className="text-muted">{loc(PART_LABEL[x.key])}</span>
                  <span className="h-1.5 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full bg-primary" style={{ width: `${x.weight ? (x.got / x.weight) * 100 : 0}%` }} /></span>
                  <span className="num text-end">{Math.round(x.got)}/{x.weight}</span>
                </li>
              ))}
            </ul>
            {breakdown.capped ? <p className="mt-2 text-[12.5px] text-danger">{L("الدرجة متقفلة على 40 بسبب فحص فاشل", "Capped at 40 because a check failed")}</p> : null}
          </Card>
        </section>

        <section>
          <div className="mb-2 font-semibold">{L("الفحوصات التلقائية", "Automatic checks")}</div>
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {app.checks.map((c) => (
              <li key={c.id} className="flex items-start gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[13px]">
                <Badge tone={c.result === "pass" ? "ok" : c.result === "warn" ? "warn" : "danger"} size="sm">{c.result === "pass" ? "✓" : c.result === "warn" ? "!" : "✕"}</Badge>
                <span>{loc(c.detail)}</span>
              </li>
            ))}
            {app.checks.length === 0 ? <li className="text-[13px] text-muted">{L("لسه ماتعملتش", "Not run yet")}</li> : null}
          </ul>
        </section>

        <section>
          <div className="mb-2 font-semibold">{L("قائمة المراجعة", "Reviewer checklist")}</div>
          <ul className="grid gap-1.5">
            {list.map((it) => {
              const autoPass = it.auto ? app.checks.find((c) => c.id === it.auto)?.result === "pass" : false;
              const on = !!app.ticks[it.id] || autoPass;
              return (
                <li key={it.id}>
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-[13.5px] hover:bg-surface-2">
                    <input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={on} disabled={!decidable || autoPass} onChange={() => run(() => tick(app.id, it.id, actor))} />
                    <span className={cn(on && "text-muted line-through")}>{loc(it.label)}</span>
                    {it.required ? <Badge size="sm" tone="neutral">{L("مطلوب", "Required")}</Badge> : null}
                    {autoPass ? <Badge size="sm" tone="ok">{L("تلقائي", "Auto")}</Badge> : null}
                  </label>
                </li>
              );
            })}
          </ul>
        </section>

        <section>
          <div className="mb-2 font-semibold">{L("المستندات", "Documents")}</div>
          <ul className="grid gap-2">
            {app.docs.map((d) => (
              <li key={d.slot} className="grid gap-2 rounded-xl border border-line px-3 py-2 text-[13.5px] sm:grid-cols-[1fr_auto] sm:items-center">
                <div>
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    {loc(SLOT_LABEL[d.slot])}
                    <Badge size="sm" tone={d.status === "accepted" ? "ok" : d.status === "rejected" || d.status === "expired" ? "danger" : "info"}>{d.status}</Badge>
                  </div>
                  <div className="text-[12px] text-muted">{d.fileName} · {d.expiresAt ? L(`ينتهي ${d.expiresAt.slice(0, 10)}`, `expires ${d.expiresAt.slice(0, 10)}`) : L("بدون تاريخ انتهاء", "no expiry")}{d.note ? ` · ${d.note}` : ""}</div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="ghost" onClick={() => void view(d)}>{L("اعرض", "View")}</Button>
                  {decidable ? (
                    <>
                      <Button size="sm" variant="soft" onClick={() => run(() => setDocStatus({ appId: app.id }, d.slot, "accepted", "", actor))}>{L("سليم", "Accept")}</Button>
                      <Button size="sm" variant="danger-soft" onClick={() => run(() => setDocStatus({ appId: app.id }, d.slot, "rejected", docNote || L("غير واضح", "Unclear"), actor))}>{L("ارفض", "Reject")}</Button>
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {decidable && app.docs.length ? <input className="mt-2 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13.5px]" placeholder={L("سبب رفض المستند (اختياري)", "Reason to reject a document (optional)")} value={docNote} onChange={(e) => setDocNote(e.target.value)} /> : null}
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
          <div>
            <div className="mb-2 font-semibold">{L("التوزيع", "Assignment")}</div>
            <div className="flex flex-wrap gap-2">
              {REVIEWERS.concat(actor).filter((v, i, a) => a.indexOf(v) === i).map((r) => (
                <Pill key={r} active={app.assignee === r} onClick={() => run(() => assign(app.id, r, actor))}>{r}</Pill>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-2 font-semibold">{L("طلبات البيانات", "Info requests")}</div>
            {app.infoRequests.length === 0 ? <p className="text-[13px] text-muted">{L("مفيش", "None")}</p> : (
              <ul className="grid gap-1.5 text-[13px]">
                {app.infoRequests.map((r, i) => (
                  <li key={i} className="rounded-xl bg-surface-2 px-3 py-2">
                    <div>{r.message}</div>
                    <div className="text-[12px] text-muted">{fmtDateTime(r.at, lang)} · {r.answeredAt ? L("اترد", "answered") : L("مستني", "waiting")}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section>
          <div className="mb-2 font-semibold">{L("سجل الحالة", "Case history")}</div>
          <ol className="grid gap-1 border-s border-line ps-3 text-[12.5px]">
            {[...app.events].reverse().map((e, i) => (
              <li key={i}>
                <span className="text-muted">{fmtDateTime(e.at, lang)}</span> · <b>{e.by}</b> · {e.action}
              </li>
            ))}
          </ol>
        </section>
      </div>

      <Dialog
        open={mode !== null}
        onClose={() => setMode(null)}
        title={mode === "approve" ? L("قبول الطلب", "Approve") : mode === "reject" ? L("رفض الطلب", "Reject") : L("طلب بيانات ناقصة", "Request information")}
        description={mode === "approve" && (app.risk ?? 0) >= s.policy.review.fourEyesAboveRisk ? L("مخاطرة عالية: القبول محتاج مراجعين اتنين مختلفين", "High risk: approval needs two different reviewers") : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setMode(null)}>{L("رجوع", "Back")}</Button>
            <Button variant={mode === "reject" ? "danger" : "primary"} onClick={submit}>{L("تأكيد", "Confirm")}</Button>
          </>
        }
      >
        <div className="grid gap-3">
          {mode === "reject" ? (
            <div className="flex flex-wrap gap-2">
              {REASONS.map((r) => (
                <Pill key={r} active={reasons.includes(r)} onClick={() => setReasons((x) => (x.includes(r) ? x.filter((y) => y !== r) : [...x, r]))}>{loc(REJECT_LABEL[r])}</Pill>
              ))}
            </div>
          ) : null}
          {mode === "info" ? (
            <div className="flex flex-wrap gap-2">
              {[...s.policy.kinds[app.kind].apply.requiredDocs.map((d) => ({ id: d, label: loc(SLOT_LABEL[d]) })), { id: "bank", label: L("الحساب", "Payout") }, { id: "areas", label: L("المناطق", "Areas") }, { id: "references", label: L("مراجع", "References") }].map((it) => (
                <Pill key={it.id} active={items.includes(it.id)} onClick={() => setItems((x) => (x.includes(it.id) ? x.filter((y) => y !== it.id) : [...x, it.id]))}>{it.label}</Pill>
              ))}
            </div>
          ) : null}
          <Textarea label={mode === "info" ? L("الرسالة للمتقدم", "Message to the applicant") : L("ملاحظة (بتتسجل)", "Note (recorded)")} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          {mode === "info" ? <p className="text-[12.5px] text-muted">{L(`عدّاد الـSLA بيقف لحد ما يرد. أقصى عدد جولات: ${s.policy.review.maxInfoRounds}`, `The SLA clock pauses until they answer. Max rounds: ${s.policy.review.maxInfoRounds}`)}</p> : null}
        </div>
      </Dialog>
    </Sheet>
  );
}

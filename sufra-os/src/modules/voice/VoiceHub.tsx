/** /voice — the staff side of Voice & Conversations: guest preview, dictation, kitchen alerts, manager notes. */
import { lazy, Suspense, useMemo } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { AudioLines, BellRing, Eye, Mic, NotebookPen, Settings2 } from "lucide-react";
import { useBranch, useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Card, CardHeader, EmptyState, KpiStrip, LinkButton, Skeleton } from "@/ui";
import { GuestProvider } from "@/modules/guest/ui/context";
import { voiceSummary } from "./lib/analytics";
import { DIALECTS } from "./lib/dialects";
import { A11yPanel, AudibleMenu } from "./guest/AudibleMenu";
import { VoiceWaiter, type VoiceSessionStats } from "./guest/VoiceWaiter";
import { useServerVoiceStatus } from "./ui/speech";
import { useVoiceSettings } from "./ui/useVoice";

const DictationPage = lazy(() => import("./staff/DictationPage"));
const KitchenVoicePage = lazy(() => import("./staff/KitchenVoicePage"));
const VoiceNotesPage = lazy(() => import("./staff/VoiceNotesPage"));

export default function VoiceHub() {
  const { L } = useT();
  const { can } = useSession();
  const { dialect } = useVoiceSettings();
  const tabs = [
    { to: "/voice", end: true, icon: <Eye />, label: L("المنيو المسموع والجرسون", "Audible menu & waiter"), show: true },
    { to: "/voice/dictation", icon: <Mic />, label: L("إملاء الطلب", "Dictation"), show: can("waiter.use") || can("pos.use") },
    { to: "/voice/kitchen", icon: <BellRing />, label: L("تنبيهات المطبخ", "Kitchen alerts"), show: can("kitchen.view") },
    { to: "/voice/notes", icon: <NotebookPen />, label: L("ملاحظات المدير", "Manager notes"), show: true },
  ].filter((t) => t.show);
  return (
    <div className="grid gap-5">
      <PageHeader
        icon={<AudioLines />}
        title={L("الصوت", "Voice")}
        subtitle={<span className="inline-flex flex-wrap items-center gap-2">{L("منيو بيتقري ويتسمع، جرسون صوتي، وصوت للمطبخ والموظفين", "A menu you can read and hear, a voice waiter, and voice for kitchen and staff")} <Badge tone="primary">{L(DIALECTS[dialect].label.ar, DIALECTS[dialect].label.en)}</Badge></span>}
        actions={can("settings.view") ? <LinkButton to="/settings/voice" variant="outline" icon={<Settings2 />}><span className="max-sm:hidden">{L("إعدادات الصوت", "Voice settings")}</span></LinkButton> : null}
      />
      <nav className="-mb-2 flex gap-1 overflow-x-auto border-b border-line no-scrollbar" aria-label={L("أقسام الصوت", "Voice sections")}>
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => cn("relative -mb-px inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-[14.5px] font-semibold transition-colors [&_svg]:size-4", isActive ? "border-primary text-primary" : "border-transparent text-muted hover:text-ink")}>
            {t.icon}
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Suspense fallback={<Skeleton className="h-96" rounded="rounded-[20px]" />}>
        <Routes>
          <Route index element={<Preview />} />
          <Route path="dictation" element={<DictationPage />} />
          <Route path="kitchen" element={<KitchenVoicePage />} />
          <Route path="notes" element={<VoiceNotesPage />} />
          <Route path="*" element={<Preview />} />
        </Routes>
      </Suspense>
    </div>
  );
}

/** what the guest hears, inside the staff app (nothing is sent: demo mode) + voice usage */
function Preview() {
  const { L } = useT();
  const { restaurant } = useSession();
  const branch = useBranch();
  const db = useDb();
  const { voice, dialect } = useVoiceSettings();
  const sessions = useLive("voiceSessions").data;
  const sum = useMemo(() => voiceSummary(sessions), [sessions]);
  const server = useServerVoiceStatus();
  const slug = restaurant?.slug ?? "";
  const onEnd = (s: VoiceSessionStats) =>
    void db.insert("voiceSessions", { branchId: branch?.id ?? null, surface: "manager", mode: s.mode, turns: s.turns, intents: s.intents, ordersPlaced: 0, durationSec: s.durationSec, transcript: s.transcript, audioStored: false }).catch(() => undefined);

  return (
    <div className="grid gap-4">
      <KpiStrip
        items={[
          { key: "s", label: L("جلسات صوتية", "Voice sessions"), value: sum.sessions },
          { key: "t", label: L("جمل اتقالت", "Turns"), value: sum.turns, hint: L(`${sum.minutes} دقيقة كلام`, `${sum.minutes} min of talk`) },
          { key: "o", label: L("طلبات بالصوت", "Voice orders"), value: sum.orders },
          { key: "srv", label: L("صوت السيرفر", "Server voice"), value: server && server !== "unreachable" ? (server.tts.server ? L("شغال", "On") : "—") : "—", hint: server && server !== "unreachable" && !server.tts.server ? `needs owner setup: ${server.tts.needs.join(", ")}` : L("المتصفح بيقرا من غير مفاتيح", "The browser reads with no keys") },
        ]}
      />
      {!slug ? (
        <EmptyState icon={<Eye />} title={L("مفيش مطعم", "No restaurant")} />
      ) : (
        <GuestProvider slug={slug} tableCode={null}>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader icon={<Mic />} title={L("جرّب الجرسون الصوتي", "Try the voice waiter")} subtitle={L("عرض تجريبي: مفيش طلبات بتتبعت من هنا", "Preview: nothing is sent from here")} />
              <div className="p-4">
                <VoiceWaiter mode="online" settings={voice} demo onSessionEnd={onEnd} />
              </div>
            </Card>
            <div className="grid content-start gap-4">
              <Card>
                <CardHeader icon={<AudioLines />} title={L("المنيو المسموع", "Audible menu")} subtitle={L(`الضيف يفتحه من /r/${slug}/voice`, `Guests open it at /r/${slug}/voice`)} />
                <div className="max-h-[560px] overflow-y-auto p-4">
                  <AudibleMenu settings={voice} dialect={dialect} />
                </div>
              </Card>
              <A11yPanel settings={voice} />
            </div>
          </div>
        </GuestProvider>
      )}
    </div>
  );
}

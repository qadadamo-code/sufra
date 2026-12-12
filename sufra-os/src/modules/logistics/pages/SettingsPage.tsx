import { useState } from "react";
import { RotateCcw, Save } from "lucide-react";
import { useDb } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { major, UNITS_PER_MAJOR } from "@/lib/money";
import { Badge, Button, Card, CardHeader, Input, Select, Switch, useToast } from "@/ui";
import { DEFAULT_SETTINGS, HEADLINES, SETTINGS, type Headline, type LogisticsSettings, type SettingDef } from "../lib/settings";
import { saveSettings } from "../ops";
import { useFmt } from "../ui";
import type { LgxView } from "../useLgx";

const SCOPE: Record<SettingDef["scope"], [string, string]> = { platform: ["المنصة", "Platform"], org: ["المطعم/المورد", "Organisation"], branch: ["الفرع", "Branch"] };

export default function SettingsPage({ v }: { v: LgxView }) {
  const { L } = useT();
  const { loc } = useFmt();
  const db = useDb();
  const { toast } = useToast();
  const [draft, setDraft] = useState<LogisticsSettings>(() => ({ ...v.settings }));
  const [h, setH] = useState<Headline>("carriers");
  const dirty = SETTINGS.some((s) => draft[s.key] !== v.settings[s.key]);
  const set = (k: string, val: number | boolean | string) => setDraft((d) => ({ ...d, [k]: val }));

  const field = (s: SettingDef) => {
    const val = draft[s.key];
    const label = <span className="flex items-center gap-2">{loc(s.label)}<Badge size="sm" tone="neutral">{L(SCOPE[s.scope][0], SCOPE[s.scope][1])}</Badge></span>;
    if (s.type === "bool") return <Switch checked={Boolean(val)} onChange={(x) => set(s.key, x)} label={label} description={s.hint ? loc(s.hint) : undefined} />;
    if (s.type === "select") return <Select label={label} hint={s.hint ? loc(s.hint) : undefined} value={String(val)} onChange={(e) => set(s.key, e.target.value)} options={(s.options ?? []).map((o) => ({ value: o.value, label: loc(o.label) }))} />;
    if (s.type === "time") return <Input type="time" label={label} value={String(val)} onChange={(e) => set(s.key, e.target.value)} />;
    const shown = s.type === "money" ? Number(val) / UNITS_PER_MAJOR : s.type === "bp" ? Number(val) / 100 : Number(val);
    return (
      <Input label={label} hint={s.hint ? loc(s.hint) : undefined} inputMode="decimal" value={String(shown)} end={s.unit ? <span className="text-[13px] text-muted">{loc(s.unit)}</span> : undefined}
        onChange={(e) => { const x = Number(e.target.value); if (!Number.isFinite(x)) return; set(s.key, s.type === "money" ? major(x) : s.type === "bp" ? Math.round(x * 100) : x); }} />
    );
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <nav aria-label={L("أقسام الإعدادات", "Settings sections")} className="flex gap-1 overflow-x-auto lg:flex-col">
        {HEADLINES.map((x) => (
          <button key={x.id} type="button" onClick={() => setH(x.id)} aria-current={h === x.id ? "page" : undefined}
            className={`shrink-0 rounded-lg px-3 py-2 text-start text-[14px] ${h === x.id ? "bg-primary-soft font-semibold text-ink" : "text-muted hover:bg-surface-2"}`}>
            <span className="num me-1.5 text-muted">{x.n}.</span>{loc(x.label)} <span className="num text-[12px] text-muted">({SETTINGS.filter((s) => s.headline === x.id).length})</span>
          </button>
        ))}
      </nav>
      <Card className="min-w-0">
        <CardHeader title={loc(HEADLINES.find((x) => x.id === h)!.label)}
          action={<div className="flex gap-2"><Button size="sm" variant="ghost" icon={<RotateCcw />} onClick={() => setDraft((d) => ({ ...d, ...Object.fromEntries(SETTINGS.filter((s) => s.headline === h).map((s) => [s.key, DEFAULT_SETTINGS[s.key]])) }))}>{L("الافتراضي", "Defaults")}</Button>
            <Button size="sm" icon={<Save />} disabled={!dirty} onClick={async () => { await saveSettings(db, draft); await db.audit("logistics.settings", "lgxDocs", v.settingsRow?.id ?? "settings", { headline: h }); toast({ title: L("اتحفظ", "Saved"), tone: "success" }); }}>{L("احفظ", "Save")}</Button></div>} />
        <div className="grid gap-4 px-5 pb-5 md:grid-cols-2">
          {SETTINGS.filter((s) => s.headline === h).map((s) => <div key={s.key}>{field(s)}</div>)}
        </div>
      </Card>
    </div>
  );
}

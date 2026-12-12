/** The settings registry (../settings.ts) as a form, grouped by the ten headlines; used by the restaurant, supplier and platform sides. */
import { useMemo, useState } from "react";
import { Save, SlidersHorizontal } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { Button, Input, Select, Switch } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import { HEADLINES, SETTINGS, type SettingScope } from "../settings";

export function SettingsForm({ scopes, values, onSave, readOnly, branchId, branchLabel }: { scopes: SettingScope[]; values: Record<string, unknown>; onSave: (v: Record<string, unknown>) => Promise<void>; readOnly?: boolean; branchId?: string | null; branchLabel?: string }) {
  const { L, loc } = useT();
  const [draft, setDraft] = useState<Record<string, unknown>>(values);
  const [perBranch, setPerBranch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const defs = useMemo(() => SETTINGS.filter((d) => scopes.includes(d.scope) && (!q || d.label.ar.includes(q) || d.label.en.toLowerCase().includes(q.toLowerCase()) || d.key.includes(q))), [scopes, q]);
  const keyOf = (k: string, scope: SettingScope) => (perBranch && branchId && scope === "branch" ? `branch:${branchId}:${k}` : k);
  const get = (k: string, scope: SettingScope, def: unknown) => draft[keyOf(k, scope)] ?? draft[k] ?? def;
  const set = (k: string, scope: SettingScope, v: unknown) => setDraft((x) => ({ ...x, [keyOf(k, scope)]: v }));
  const heads = [...new Set(defs.map((d) => d.headline))].sort((a, b) => a - b);
  const dirty = JSON.stringify(draft) !== JSON.stringify(values);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input wrapClassName="min-w-[200px] flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("دوّر في الإعدادات…", "Search settings…")} aria-label={L("بحث", "Search")} />
        {branchId && scopes.includes("branch") ? <Switch checked={perBranch} onChange={setPerBranch} label={L(`لفرع ${branchLabel ?? ""} بس`, `${branchLabel ?? ""} only`)} /> : null}
        {!readOnly ? <Button icon={<Save />} loading={busy} disabled={!dirty} onClick={async () => { setBusy(true); try { await onSave(draft); } finally { setBusy(false); } }}>{L("حفظ", "Save")}</Button> : null}
      </div>
      {heads.map((h) => (
        <Section key={h} icon={<SlidersHorizontal />} title={`${h}. ${loc(HEADLINES[h])}`}>
          <div className="grid gap-x-6 gap-y-3 md:grid-cols-2">
            {defs.filter((d) => d.headline === h).map((d) => {
              const v = get(d.key, d.scope, d.def);
              const label = <span>{loc(d.label)}{d.scope === "branch" ? <span className="ms-1 text-[11px] text-muted">({L("لكل فرع", "per branch")})</span> : null}</span>;
              if (d.type === "bool") return <Switch key={d.key} disabled={readOnly} checked={v === true || v === "true"} onChange={(x) => set(d.key, d.scope, x)} label={label} description={d.help ? loc(d.help) : undefined} />;
              if (d.type === "select") return <Select key={d.key} disabled={readOnly} label={label} value={String(v)} onChange={(e) => set(d.key, d.scope, e.target.value)} options={(d.options ?? []).map((o) => ({ value: o.value, label: loc(o.label) }))} />;
              if (d.type === "number" || d.type === "money") return <Input key={d.key} disabled={readOnly} label={label} inputMode="decimal" type="number" min={d.min} max={d.max} value={String(v)} onChange={(e) => set(d.key, d.scope, Number(e.target.value))} end={d.type === "money" ? <span className="text-[12px] text-muted">{L("ج.م", "EGP")}</span> : undefined} />;
              return <Input key={d.key} disabled={readOnly} label={label} type={d.type === "time" ? "time" : "text"} value={String(v)} onChange={(e) => set(d.key, d.scope, e.target.value)} />;
            })}
          </div>
        </Section>
      ))}
    </div>
  );
}

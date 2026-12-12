/**
 * لوحة التحكم: the settings centre (search + scope + validation), the permission matrix editor (owner), the approvals
 * engine (rules + a simulator), the audit-log viewer, xlsx import with a dry run, export, and backups / owner setup.
 */
import { useMemo, useState } from "react";
import { DatabaseBackup, FileUp, History, KeyRound, ListChecks, Search, Settings2 } from "lucide-react";
import { useSession } from "@/auth/session";
import { MATRIX, PERMISSIONS } from "@/auth/permissions";
import { ROLE_LABEL, type Role } from "@/auth/roles";
import { Badge, Button, Input, Segmented, useToast } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import type { ApprovalAction, Headline, SettingValue } from "@/data/backOfficeTypes";
import { ExportButton } from "../../ui";
import { useArea } from "../../useAccess";
import { readTable } from "../../xlsx";
import { auditDiff, canSetAt, chainFor, diffMatrix, filterAudit, IMPORT_SCHEMAS, matrixGuards, resolveSetting, searchSettings, togglePerm, validateImport, validateSetting, type ImportResult, type Matrix } from "../control";
import { useBo } from "../live";
import { applyImport, importMisses, resetSetting, saveMatrix, saveSetting } from "../ops";
import { SETTINGS } from "../settings";
import { fmtEgp } from "../money";
import { Grid, Kv, Table } from "../ui";

const HEADLINES: { value: Headline | "all"; label: string }[] = [
  { value: "all", label: "الكل" }, { value: "finance", label: "المالية" }, { value: "cash", label: "الصندوق" }, { value: "custody", label: "العهدة" }, { value: "stores", label: "المخازن" },
  { value: "recipes", label: "التكلفة" }, { value: "printing", label: "الطباعة" }, { value: "control", label: "التحكم" }, { value: "smart", label: "الذكاء" },
];
const ROLES: Role[] = ["owner", "admin", "manager", "accountant", "cashier", "waiter", "chef", "kitchen", "delivery"];
const ACTION_LABEL: Record<ApprovalAction, string> = { pay_out: "صرف من الدرج", pay_in: "إيداع في الدرج", adjustment: "تسوية مخزون", waste: "هالك", manual_journal: "قيد يدوي", custody_issue: "صرف عهدة", custody_writeoff: "شطب عهدة", reprint: "إعادة طباعة", period_unlock: "فك قفل شهر", price_change: "تغيير سعر", transfer: "تحويل", refund: "مرتجع" };

export default function ControlTab() {
  return (
    <div className="grid gap-5">
      <SettingsCentre />
      <PermissionEditor />
      <Grid>
        <Approvals />
        <Backups />
      </Grid>
      <AuditViewer />
      <ImportPanel />
    </div>
  );
}

function SettingsCentre() {
  const area = useArea();
  const { can, branchId } = useSession();
  const { d, rows, db } = useBo();
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [h, setH] = useState<Headline | "all">("all");
  // where a change is written: the whole company, or only the branch this device is on
  const [at, setAt] = useState<"org" | "branch">("org");
  const ORG = d.set.org;
  const vals: readonly SettingValue[] = d.set.settings;
  const ctx = { orgId: ORG, branchId: branchId ?? undefined };
  const scopeId = at === "branch" && branchId ? branchId : ORG;
  const editable = area.edit && can("settings.edit");
  const list = searchSettings(q).filter((s) => h === "all" || s.headline === h);
  const set = async (key: string, raw: string, type: string) => {
    const def = SETTINGS.find((s) => s.key === key)!;
    const v: unknown = type === "boolean" ? raw === "true" : ["number", "days", "percent"].includes(type) ? Number(raw) : type === "money" ? Math.round(Number(raw) * 100) : raw;
    const err = validateSetting(def, v);
    if (err) return toast({ tone: "error", title: `قيمة غير صحيحة (${err})` });
    const scope = at === "branch" && branchId && canSetAt(def, "branch") ? "branch" : "org";
    try {
      await saveSetting(db, rows, { key, scope, scopeId: scope === "branch" ? scopeId : ORG, value: v });
      toast({ tone: "success", title: "اتحفظ — واتسجل في سجل المراجعة" });
    } catch (e) {
      toast({ tone: "error", title: (e as Error).message });
    }
  };
  const reset = async (key: string) => {
    const r = resolveSetting(key, ctx, vals);
    if (r.from === "default" || r.from === "platform") return;
    try {
      await resetSetting(db, rows, key, r.from, r.from === "branch" ? (branchId ?? "") : ORG);
      toast({ tone: "success", title: "رجع للقيمة الأصلية" });
    } catch (e) {
      toast({ tone: "error", title: (e as Error).message });
    }
  };
  return (
    <Section icon={<Settings2 />} title="مركز الإعدادات" subtitle={`${SETTINGS.length} إعداد — الأدق يكسب: الجهاز › المستخدم › الدور › الفرع › الشركة › الافتراضي`}
      action={<ExportButton size="sm" file="إعدادات-المكتب-الخلفي" head={["المفتاح", "الإعداد", "النطاق", "القيمة"]} rows={() => SETTINGS.map((s) => [s.key, s.label.ar, s.scope, String(resolveSetting(s.key, ctx, vals).value)])} />}>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Input icon={<Search />} placeholder="دوّر على إعداد… (مثلاً: جرد، طابعة، ضريبة)" value={q} onChange={(e) => setQ(e.target.value)} wrapClassName="min-w-[220px] flex-1" />
        <Segmented size="sm" label="القسم" value={h} onChange={setH} options={HEADLINES} />
        {editable && branchId && <Segmented size="sm" label="التعديل على" value={at} onChange={setAt} options={[{ value: "org", label: "كل الشركة" }, { value: "branch", label: d.bn(branchId) }]} />}
      </div>
      <Table rows={list} rowKey={(s) => s.key} empty="مفيش إعداد بالاسم ده" cols={[
        { key: "l", head: "الإعداد", cell: (s) => <span><span className="font-semibold">{s.label.ar}</span><span className="block text-[11.5px] text-muted">{s.label.en} · <span className="num">{s.key}</span></span></span> },
        { key: "s", head: "النطاق", cell: (s) => <Badge size="sm">{({ platform: "المنصة", org: "الشركة", branch: "الفرع", role: "الدور", user: "المستخدم", device: "الجهاز" } as const)[s.scope]}</Badge> },
        { key: "v", head: "القيمة", cell: (s) => {
          const r = resolveSetting(s.key, ctx, vals);
          const shown = s.type === "money" ? String((r.value as number) / 100) : String(r.value);
          if (!editable) return <span className="num">{s.type === "money" ? fmtEgp(r.value as number) : shown}</span>;
          if (s.type === "boolean") return <select aria-label={s.label.ar} className="h-8 rounded-lg border border-line bg-surface px-2" value={shown} onChange={(e) => set(s.key, e.target.value, s.type)}><option value="true">نعم</option><option value="false">لا</option></select>;
          if (s.type === "enum") return <select aria-label={s.label.ar} className="h-8 rounded-lg border border-line bg-surface px-2" value={shown} onChange={(e) => set(s.key, e.target.value, s.type)}>{s.options!.map((o) => <option key={o} value={o}>{o}</option>)}</select>;
          return <input key={shown} aria-label={s.label.ar} className="num h-8 w-28 rounded-lg border border-line bg-surface px-2" defaultValue={shown} onBlur={(e) => e.target.value !== shown && set(s.key, e.target.value, s.type)} />;
        } },
        { key: "f", head: "من", cell: (s) => {
          const from = resolveSetting(s.key, ctx, vals).from;
          if (from === "default" || from === "platform") return <span className="text-[12px] text-muted">افتراضي</span>;
          return <span className="flex items-center gap-1.5 text-[12px]"><Badge size="sm" tone="brass">{from === "branch" ? "معدّل للفرع" : "معدّل"}</Badge>{editable && <button type="button" className="text-primary" onClick={() => void reset(s.key)}>رجّع</button>}</span>;
        } },
      ]} />
    </Section>
  );
}

function PermissionEditor() {
  const { role } = useSession();
  const { d, rows, db } = useBo();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  // the saved matrix (or the built-in one), and the owner's unsaved edits on top of it
  const stored = d.set.matrix;
  const base: Matrix = useMemo(() => Object.fromEntries(ROLES.map((r) => [r, [...(stored?.[r] ?? [...MATRIX[r]])].sort()])), [stored]);
  const [edit, setM0] = useState<Matrix | null>(null);
  const m = edit ?? base;
  const setM = (f: (x: Matrix) => Matrix) => setM0((x) => f(x ?? base));
  const save = async () => {
    setBusy(true);
    try {
      await saveMatrix(db, rows, base, m);
      setM0(null);
      toast({ tone: "success", title: "اتحفظت المصفوفة — والتعديلات في سجل المراجعة" });
    } catch (e) {
      toast({ tone: "error", title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const [filter, setFilter] = useState("");
  const owner = role === "owner";
  const changes = diffMatrix(base, m);
  const guards = matrixGuards(m);
  const perms = PERMISSIONS.filter((p) => p !== "platform.admin" && p.includes(filter.trim()));
  return (
    <Section icon={<KeyRound />} title="مصفوفة الصلاحيات" subtitle={`${owner ? "المالك بس يعدّل؛ أي تعديل بيتعرض كفرق ويتراجع قبل الحفظ" : "عرض فقط — التعديل للمالك"}${stored ? " · محفوظة" : " · الافتراضية"}`}
      action={<Input placeholder="فلتر (مثلاً accounting)" value={filter} onChange={(e) => setFilter(e.target.value)} wrapClassName="w-48" />}>
      <div className="-mx-5 max-h-[420px] overflow-auto px-5">
        <table className="w-full min-w-[760px] border-collapse text-[12.5px]">
          <thead className="sticky top-0 bg-card">
            <tr className="border-b border-line">
              <th className="px-2 py-2 text-start">الصلاحية</th>
              {ROLES.map((r) => <th key={r} className="px-1 py-2 text-center font-semibold">{ROLE_LABEL[r].ar}</th>)}
            </tr>
          </thead>
          <tbody>
            {perms.map((p) => (
              <tr key={p} className="border-b border-line/50">
                <td className="num px-2 py-1">{p}</td>
                {ROLES.map((r) => (
                  <td key={r} className="text-center">
                    <input type="checkbox" aria-label={`${r} ${p}`} className="size-4 accent-[var(--color-primary)]" checked={(m[r] ?? []).includes(p)} disabled={!owner} onChange={() => setM((x) => togglePerm(x, r, p))} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {changes.length > 0 && (
        <div className="mt-3 grid gap-2">
          <p className="text-[13px] font-semibold">التعديلات ({changes.length}):</p>
          <div className="flex flex-wrap gap-1.5">{changes.map((c) => <Badge key={`${c.role}${c.permission}`} size="sm" tone={c.change === "grant" ? "ok" : "danger"}>{c.change === "grant" ? "+" : "−"} {ROLE_LABEL[c.role as Role]?.ar} · {c.permission}</Badge>)}</div>
          {guards.length > 0 && <p className="text-[13px] text-danger">ممنوع: {guards.join("، ")}</p>}
          <div className="flex gap-2">
            <Button size="sm" loading={busy} disabled={guards.length > 0 || !owner} onClick={save}>احفظ</Button>
            <Button size="sm" variant="ghost" onClick={() => setM0(null)}>تراجع</Button>
          </div>
        </div>
      )}
    </Section>
  );
}

function Approvals() {
  const { d } = useBo();
  const APPROVAL_RULES = d.set.approvalRules;
  const [action, setAction] = useState<ApprovalAction>("pay_out");
  const [amount, setAmount] = useState("250");
  const [pick, setBranch] = useState<string | null>(null);
  const branch = pick ?? d.set.branches[0]?.id ?? "";
  const rule = chainFor(action, Math.round(Number(amount) * 100) || 0, branch, APPROVAL_RULES);
  return (
    <Section icon={<ListChecks />} title="محرك الموافقات" subtitle="القاعدة الأعلى حد ≤ المبلغ؛ قاعدة الفرع تكسب قاعدة الشركة. صاحب الطلب ميوافقش على نفسه.">
      <div className="flex flex-wrap items-end gap-2">
        <select aria-label="الإجراء" className="h-9 rounded-xl border border-line bg-surface px-2 text-[13px]" value={action} onChange={(e) => setAction(e.target.value as ApprovalAction)}>
          {Object.entries(ACTION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <Input label="المبلغ (ج)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} wrapClassName="w-28" />
        {d.set.branches.length > 1 && <Segmented size="sm" label="الفرع" value={branch} onChange={setBranch} options={d.set.branches.map((b) => ({ value: b.id, label: b.name }))} />}
      </div>
      <p className="mt-3 text-[13.5px]">{rule ? <>يحتاج: {rule.chain.map((r) => <Badge key={r} size="sm" tone="brass" className="ms-1">{ROLE_LABEL[r as Role].ar}</Badge>)} <span className="text-muted">— ينتهي بعد {rule.expiresMin} دقيقة</span></> : <Badge tone="ok" size="sm">بدون موافقة</Badge>}</p>
      <Table rows={APPROVAL_RULES} rowKey={(r) => r.id} cols={[
        { key: "a", head: "الإجراء", cell: (r) => ACTION_LABEL[r.action] },
        { key: "m", head: "من", num: true, cell: (r) => fmtEgp(r.minAmount) },
        { key: "c", head: "السلسلة", cell: (r) => r.chain.map((x) => ROLE_LABEL[x as Role].ar).join(" ← ") },
        { key: "b", head: "الفرع", cell: (r) => (r.branchId ? d.bn(r.branchId) : "الكل") },
      ]} />
    </Section>
  );
}

function Backups() {
  const { d } = useBo();
  return (
    <Section icon={<DatabaseBackup />} title="النسخ الاحتياطي والإعداد">
      <Kv k="الحالة" v={<Badge tone={d.backup.state === "ok" ? "ok" : "warn"} size="sm">{{ ok: "سليم", stale: "متأخر", failing: "بيفشل", never: "لم يتم" }[d.backup.state]}</Badge>} />
      <Kv k="آخر نسخة ناجحة" v={<span className="num">{d.backup.lastOk?.at.replace("T", " ").slice(0, 16) ?? "—"}</span>} />
      <Kv k="عمرها" v={<span className="num">{d.backup.ageHours?.toFixed(0)} ساعة</span>} />
      <Kv k="محاولات فاشلة متتالية" v={d.backup.failuresInRow} tone={d.backup.failuresInRow ? "danger" : undefined} />
      <Table rows={d.set.backups} rowKey={(b) => b.id} cols={[
        { key: "a", head: "الوقت", cell: (b) => <span className="num">{b.at.replace("T", " ").slice(0, 16)}</span> },
        { key: "k", head: "النوع", cell: (b) => (b.kind === "auto" ? "تلقائي" : "يدوي") },
        { key: "s", head: "الحجم", num: true, cell: (b) => `${b.sizeMb} MB` },
        { key: "o", head: "", cell: (b) => <Badge size="sm" tone={b.ok ? "ok" : "danger"}>{b.ok ? "نجح" : "فشل"}</Badge> },
      ]} />
    </Section>
  );
}

function AuditViewer() {
  const { d } = useBo();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const rows = filterAudit(d.set.audit, { q });
  return (
    <Section icon={<History />} title="سجل المراجعة" subtitle="مين عمل إيه، إمتى، من أي جهاز، وقبل/بعد"
      action={<div className="flex gap-2"><Input icon={<Search />} placeholder="بحث" value={q} onChange={(e) => setQ(e.target.value)} wrapClassName="w-44" /><ExportButton size="sm" file="سجل-المراجعة" head={["الوقت", "الشخص", "الدور", "الإجراء", "الكيان", "المعرف"]} rows={() => rows.map((r) => [r.at, r.actor, r.role, r.action, r.entity, r.entityId])} /></div>}>
      <Table rows={rows.slice(0, 200)} rowKey={(r) => r.id} empty="مفيش حاجة في السجل لسه" cols={[
        { key: "t", head: "الوقت", cell: (r) => <span className="num">{r.at.replace("T", " ").slice(0, 16)}</span> },
        { key: "a", head: "الشخص", cell: (r) => `${r.actor} (${ROLE_LABEL[r.role as Role]?.ar ?? r.role})` },
        { key: "x", head: "الإجراء", cell: (r) => <span className="num">{r.action}</span> },
        { key: "e", head: "على", cell: (r) => <span className="num text-muted">{r.entity}:{r.entityId}</span> },
        { key: "d", head: "التغيير", cell: (r) => (
          <button type="button" className="text-start text-[12px] text-primary" onClick={() => setOpen(open === r.id ? null : r.id)}>
            {open === r.id ? auditDiff(r).map((x) => `${x.field}: ${JSON.stringify(x.before) ?? "—"} ← ${JSON.stringify(x.after)}`).join(" · ") || "—" : "اعرض"}
          </button>
        ) },
      ]} />
    </Section>
  );
}

function ImportPanel() {
  const area = useArea();
  const { d, rows: boRows, db } = useBo();
  const { toast } = useToast();
  const [schema, setSchema] = useState<keyof typeof IMPORT_SCHEMAS>("items");
  const [res, setRes] = useState<ImportResult<Record<string, unknown>> | null>(null);
  const [file, setFile] = useState("");
  const [busy, setBusy] = useState(false);
  if (!area.import) return null;
  const misses = res ? importMisses(schema, res.ok, d.set) : [];
  const store = async () => {
    if (!res) return;
    setBusy(true);
    try {
      const r = await applyImport(db, boRows, d.set, schema, res.ok, file);
      setRes(null);
      toast({ tone: "success", title: `اتحفظ ${r.written} سجل — واتسجل في سجل المراجعة` });
    } catch (e) {
      toast({ tone: "error", title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setFile(f.name);
    try {
      const { head, body } = await readTable(f);
      const rows = body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
      setRes(validateImport(rows, IMPORT_SCHEMAS[schema]));
    } catch {
      toast({ tone: "error", title: "الملف ده مش اكسل أو CSV مقروء" });
    }
  };
  return (
    <Section icon={<FileUp />} title="استيراد من اكسل (تجربة قبل الحفظ)" subtitle={`الأعمدة: ${IMPORT_SCHEMAS[schema].map((c) => c.header + (c.required ? "*" : "")).join("، ")}${d.set.imports.length ? ` · آخر استيراد ${d.set.imports[d.set.imports.length - 1].at.slice(0, 16).replace("T", " ")}` : ""}`}
      action={<Segmented size="sm" label="البيانات" value={schema} onChange={(v) => { setSchema(v); setRes(null); }} options={[{ value: "items", label: "الأصناف" }, { value: "accounts", label: "الحسابات" }, { value: "suppliers", label: "الموردين" }, { value: "opening_stock", label: "رصيد افتتاحي" }]} />}>
      <input type="file" accept=".xlsx,.csv" aria-label="ملف الاستيراد" className="text-[13px]" onChange={(e) => void onFile(e.target.files?.[0])} />
      {res && (
        <div className="mt-3 grid gap-2 text-[13px]">
          <div className="flex flex-wrap gap-2"><Badge tone="ok">{res.ok.length} صف سليم</Badge><Badge tone={res.errors.length ? "danger" : "ok"}>{res.errors.length} خطأ</Badge>{res.duplicates ? <Badge tone="warn">{res.duplicates} مكرر</Badge> : null}</div>
          {res.errors.slice(0, 20).map((e, i) => <p key={i} className="text-danger">صف {e.row} — {e.column}: {{ required: "مطلوب", number: "مش رقم", option: "قيمة مش من الاختيارات", date: "تاريخ لازم YYYY-MM-DD", duplicate: "مكرر" }[e.error] ?? e.error}</p>)}
          {misses.length > 0 && <p className="text-warn">{misses.length} صف هيتساب: الصنف أو المخزن مش موجود ({misses.slice(0, 5).map((m) => String(m.code)).join("، ")})</p>}
          <Button size="sm" loading={busy} disabled={!res.ok.length || res.errors.length > 0 || res.ok.length === misses.length} onClick={store}>احفظ {res.ok.length - misses.length} صف</Button>
        </div>
      )}
    </Section>
  );
}

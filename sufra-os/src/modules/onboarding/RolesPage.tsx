/** أدوار الموظفين من القالب: اختار لكل موظف دور من أدوار نوع وحجم المطعم، وطبّق مرة واحدة (مع سجل لكل تغيير). */
import { useMemo, useState } from "react";
import { UsersRound } from "lucide-react";
import { useSession } from "@/auth/session";
import { ROLE_LABEL } from "@/auth/roles";
import { useDb, useLive } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Button, Card, CardHeader, EmptyState, Select, useToast } from "@/ui";
import { useProfile } from "./useProfile";
import { rolesFor } from "./presets";
import { LOCKED_ROLES, applyRoleChanges, roleChanges } from "./rolePresets";

export default function RolesPage() {
  const { L, loc } = useT();
  const db = useDb();
  const { toast } = useToast();
  const { can, staff } = useSession();
  const profile = useProfile();
  const presets = useMemo(() => (profile.roles?.length ? profile.roles : rolesFor(profile.size, profile.businessType)), [profile]);
  const members = useLive("memberships").data.filter((m) => m.active).sort((a, b) => a.name.localeCompare(b.name, "ar"));
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const editable = can("staff.manage");
  const changes = roleChanges(members, picks, presets, staff?.id ?? null);
  const apply = async () => {
    setBusy(true);
    try {
      await applyRoleChanges(db, changes);
      setPicks({});
      toast({ tone: "success", title: L(`اتغيّر دور ${changes.length} موظف`, `${changes.length} roles updated`) });
    } catch (e) {
      toast({ tone: "error", title: L("حصلت مشكلة", "Something went wrong"), description: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto grid max-w-4xl gap-5 p-4 sm:p-6">
      <PageHeader icon={<UsersRound />} title={L("أدوار الموظفين", "Staff roles")} subtitle={L("أدوار جاهزة حسب نوع وحجم مطعمك. اختار لكل موظف دوره، والصلاحيات بتتغير معاه.", "Ready roles for your type and size. Pick each person's role; their permissions follow it.")} />
      <Card>
        <CardHeader title={L("أدوار القالب", "Template roles")} subtitle={presets.map((p) => p.name).join(" · ")} />
        {!members.length ? (
          <EmptyState compact icon={<UsersRound />} title={L("مفيش موظفين لسه", "No staff yet")} />
        ) : (
          <ul className="grid gap-2 px-5 pb-5">
            {members.map((m) => {
              const locked = LOCKED_ROLES.has(m.role) || m.id === staff?.id;
              return (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line px-3 py-2">
                  <div className="min-w-0">
                    <div className="font-semibold">{m.name}</div>
                    <div className="text-[13px] text-muted">{loc(ROLE_LABEL[m.role])}{locked ? ` · ${m.id === staff?.id ? L("ده إنت", "you") : L("ثابت", "fixed")}` : ""}</div>
                  </div>
                  {locked ? (
                    <Badge>{L("مش بيتغير من هنا", "Not changed here")}</Badge>
                  ) : (
                    <div className="w-52">
                      <Select aria-label={L(`دور ${m.name}`, `${m.name}'s role`)} disabled={!editable} value={picks[m.id] ?? ""} onChange={(e) => setPicks((p) => ({ ...p, [m.id]: e.target.value }))}
                        options={[{ value: "", label: L("زي ما هو", "Keep") }, ...presets.map((p) => ({ value: p.id, label: `${p.name} (${loc(ROLE_LABEL[p.role])})` }))]} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
          <span className="text-[13.5px] text-muted">{changes.length ? L(`${changes.length} تغيير جاهز`, `${changes.length} changes ready`) : L("مفيش تغيير", "No changes")}</span>
          <Button variant="brass" disabled={!editable || !changes.length} loading={busy} onClick={() => void apply()}>{L("طبّق الأدوار", "Apply roles")}</Button>
        </div>
      </Card>
    </div>
  );
}

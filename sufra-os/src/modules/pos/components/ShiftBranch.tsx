import { MapPin } from "lucide-react";
import { Popover } from "@/ui";
import { useSession } from "@/auth/session";
import { setViewBranch } from "@/auth/viewBranch";

/**
 * الفرع جنب زر فتح الوردية: the branch the cashier works in. A user held to one branch sees its name;
 * a user of more than one branch picks it here (never the central kitchen), and the shift, menu and orders follow it.
 */
export function ShiftBranch({ iconOnly }: { /** رمز اللوكيشن بس، والضغط يظهر اسم الفرع (Saqr 2026-12-10) */ iconOnly?: boolean } = {}) {
  const { branches, branchId, switchBranch } = useSession();
  const list = branches.filter((b) => !b.isCentral);
  const cur = list.find((b) => b.id === branchId) ?? null;
  if (iconOnly)
    return (
      <Popover align="end" width="w-56" trigger={({ props }) => (
        <button type="button" {...props} title={cur?.name.ar ?? "الفرع"} aria-label="الفرع" className="grid size-9 place-items-center rounded-full border border-line bg-surface text-ink-2 hover:bg-surface-2"><MapPin className="size-4" /></button>
      )}>
        {(close) => (
          <div className="grid gap-1 p-1 text-[14px]">
            <span className="text-[12px] text-muted">الفرع</span>
            {list.length < 2 ? <b>{cur?.name.ar ?? "—"}</b> : list.map((b) => (
              <button key={b.id} type="button" onClick={() => { setViewBranch(b.id); switchBranch(b.id); close(); }} className={`rounded-lg px-2 py-1.5 text-start hover:bg-surface-2 ${b.id === cur?.id ? "font-bold text-primary" : ""}`}>{b.name.ar}</button>
            ))}
          </div>
        )}
      </Popover>
    );
  if (list.length < 2)
    return cur ? <span className="flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] font-semibold text-ink-2"><MapPin className="size-4" />{cur.name.ar}</span> : null;
  return (
    <label className="flex items-center gap-1.5 rounded-full border border-line bg-surface ps-3 text-[13px] font-semibold text-ink-2">
      <MapPin className="size-4 shrink-0" aria-hidden />
      <select aria-label="الفرع" value={cur?.id ?? ""} onChange={(e) => { setViewBranch(e.target.value); switchBranch(e.target.value); }} className="h-8 rounded-full bg-transparent pe-2 outline-none">
        {cur ? null : <option value="">اختار الفرع</option>}
        {list.map((b) => <option key={b.id} value={b.id}>{b.name.ar}</option>)}
      </select>
    </label>
  );
}

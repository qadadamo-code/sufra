/** H6.8 audit log: who did what, when, before/after. */
import { useMemo, useState } from "react";
import { History, Search } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { Card, Input } from "@/ui";
import { usePartnersState } from "../store";
import { Empty, fmtDateTime } from "../ui";

export default function Audit() {
  const { L, lang } = useT();
  const audit = usePartnersState((s) => s.audit);
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return [...audit].sort((a, b) => b.at.localeCompare(a.at)).filter((a) => !t || a.action.toLowerCase().includes(t) || a.actor.toLowerCase().includes(t) || a.entityId.includes(t)).slice(0, 300);
  }, [audit, q]);
  return (
    <div className="grid gap-3">
      <Input icon={<Search />} placeholder={L("دوّر بالإجراء أو الشخص", "Search action or person")} value={q} onChange={(e) => setQ(e.target.value)} />
      {rows.length === 0 ? <Empty icon={<History />} title={L("السجل فاضي", "No entries")} /> : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[40rem] text-[12.5px]">
            <thead className="text-muted"><tr><th className="px-4 py-2 text-start font-medium">{L("الوقت", "Time")}</th><th className="text-start font-medium">{L("مين", "Who")}</th><th className="text-start font-medium">{L("الإجراء", "Action")}</th><th className="text-start font-medium">{L("على", "On")}</th><th className="px-4 text-start font-medium">{L("التفاصيل", "Details")}</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} className="border-t border-line align-top">
                  <td className="whitespace-nowrap px-4 py-2">{fmtDateTime(a.at, lang)}</td>
                  <td className="py-2">{a.actor}</td>
                  <td className="py-2 font-semibold">{a.action}</td>
                  <td className="num py-2">{a.entity} {a.entityId.slice(0, 8)}</td>
                  <td className="max-w-[22rem] truncate px-4 py-2 font-mono text-[11.5px] text-muted" dir="ltr">{a.after !== undefined ? JSON.stringify(a.after) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

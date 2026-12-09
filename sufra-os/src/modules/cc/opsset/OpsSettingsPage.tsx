/**
 * التشغيل > اعدادات التشغيل.
 */
import { SlidersHorizontal } from "lucide-react";
import { useLive } from "@/data/hooks";
import { PageHeader } from "@/shell/PageHeader";
import { Card, EmptyState, Skeleton } from "@/ui";
import OpsConstants from "../constants/OpsConstants";
import { AreaGate, useArea } from "../useAccess";
import { DraftScope } from "../Drafts";

export default function OpsSettingsPage() {
  // التعديلات بتتنفذ بعد «حفظ التعديلات» بس
  return (
    <DraftScope>
      <div className="grid gap-5">
        <PageHeader icon={<SlidersHorizontal />} title="اعدادات التشغيل" subtitle="عامة لكل الفروع: كل جهاز وكل طابعة مربوطين بفرعهم" />
        <AreaGate id="ops.settings"><Body /></AreaGate>
      </div>
    </DraftScope>
  );
}

function Body() {
  const settings = useLive("mfgSettings");
  const readOnly = !useArea().edit;
  const s = settings.data[0];
  if (!s) return settings.loading ? <Skeleton className="h-40" /> : <Card><EmptyState icon={<SlidersHorizontal />} title="لا توجد ثوابت لهذا المطعم" /></Card>;
  return <OpsConstants settings={s} readOnly={readOnly} />;
}

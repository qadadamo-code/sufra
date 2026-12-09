/**
 * محطة الطباعة: تفعيلها، تنزيل البرنامج وربطه، وتجربة الطابعات. موجودة في إعدادات جهاز الكاشير المحدد كمحطة بس
 * (Saqr 2026-12-09 19:02). التفعيل عام لكل الفروع زي باقي إعدادات التشغيل.
 */
import { Printer } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { PrintSetup } from "@/data/types";
import { Button, Switch } from "@/ui";
import { HelpLabel } from "../Help";
import { listsOf } from "../lib";
import { useMay } from "../useAccess";
import { savedPrintOf, withPrintAll } from "./setup";
import { queuePrint } from "./station";
import { StationLink, StationSetup } from "./StationSetup";

export function StationPanel({ branchId, readOnly }: { branchId: string; readOnly: boolean }) {
  const may = useMay();
  const db = useDb();
  const { staff, branches } = useSession();
  const settings = useLive("mfgSettings").data[0];
  if (!settings) return null;
  const lists = listsOf(settings);
  const ids = branches.map((b) => b.id);
  const setup = savedPrintOf(lists, branchId);
  const save = (p: Partial<PrintSetup>) => db.update("mfgSettings", settings.id, { lists: withPrintAll(lists, ids.length ? ids : [branchId], p) });
  return (
    <div className="grid gap-3" data-station-card>
      <Switch checked={!!setup.stationOn} disabled={readOnly} onChange={(v) => void save({ stationOn: v })} label={<HelpLabel label="تفعيل محطة الطباعة" help={setup.stationOn ? "الفواتير والستيكرات من أي جهاز بتروح للمحطة، وطلبيات المطبخ بتطلع منها على طابعات الفئات." : "مقفولة: كل جهاز بيطبع من المتصفح على الطابعة المتعرفة عليه."} />} />
      {may("print.station", "view") ? (
        <div className="grid gap-2 text-[13.5px]">
          <p className="font-semibold">تشغيل المحطة على الجهاز ده:</p>
          <StationSetup />
          <StationLink />
          {setup.stationOn ? (
            <div className="flex flex-wrap gap-2 pt-1">
              {setup.printers.filter((p) => p.ip && p.kind !== "label").map((p) => (
                <Button key={p.id} size="sm" variant="outline" icon={<Printer />} onClick={() => void queuePrint(db, { printer: p, kind: "test", payload: {} }, staff?.id ?? null, setup)}>تجربة {p.name}</Button>
              ))}
            </div>
          ) : null}
        </div>
      ) : <p className="text-[12.5px] text-muted">تنزيل البرنامج محتاج صلاحية (محطة الطباعة) من الأدوار.</p>}
    </div>
  );
}

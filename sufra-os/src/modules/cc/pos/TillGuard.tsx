import { lazy, Suspense, useEffect, type ComponentType, type LazyExoticComponent } from "react";
import { Factory } from "lucide-react";
import { EmptyState } from "@/ui";
import { useCentralBranch } from "@/shell/nav";
import { useSession } from "@/auth/session";
import { DeviceGate } from "../devices/DeviceGate";
import { DayAutoClose } from "@/modules/pos/components/DayAutoClose";
import { useWorkDaysSync } from "@/modules/pos/workDays";

function WorkDays({ branchId }: { branchId: string | null }) {
  useWorkDaysSync(branchId);
  return null;
}

/** الكاشير والطلبات don't open on a central-kitchen branch: it only manufactures (Saqr 2026-11-24) */
export function tillOnly(load: () => Promise<{ default: ComponentType }>, gate?: "pos" | "callcenter") {
  const Page: LazyExoticComponent<ComponentType> = lazy(load);
  return function TillOnly() {
    const central = useCentralBranch();
    // on كل الفروع the working branch under the cashier must be a real branch, never the central kitchen
    const { branchId, branches, switchBranch } = useSession();
    const onCentral = !!branches.find((b) => b.id === branchId)?.isCentral;
    const till = branches.find((b) => !b.isCentral);
    useEffect(() => { if (!central && onCentral && till) switchBranch(till.id); }, [central, onCentral, till, switchBranch]);
    if (central) return <EmptyState className="mt-16" icon={<Factory />} title="الفرع ده مطبخ مركزي" body="المطبخ المركزي للتصنيع بس، ملوش كاشير ولا طلبات. اختار فرع تاني من فوق." />;
    // إقفال اليوم التلقائي من أي شاشة كاشير مفتوحة، ويوم الشغل من الإقفال (Saqr 2026-12-05)
    const page = <Suspense fallback={null}><Page />{gate === "pos" ? <DayAutoClose branchId={branchId} /> : null}<WorkDays branchId={branchId} /></Suspense>;
    // أجهزة الكاشير والكول سنتر (Saqr 2026-12-04)
    return gate ? <DeviceGate where={gate}>{page}</DeviceGate> : page;
  };
}

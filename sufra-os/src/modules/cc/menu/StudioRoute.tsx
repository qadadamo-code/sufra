import { lazy, Suspense } from "react";
import { Palette } from "lucide-react";
import { PageHeader } from "@/shell/PageHeader";
import { LinkButton, Skeleton } from "@/ui";

const StudioPage = lazy(() => import("@/modules/menu/StudioPage"));

/** /menu/studio — استوديو المنيو (المنيو الرقمي الخاص بالمطعم على /r/:slug/m). */
export default function StudioRoute() {
  return (
    <div className="grid gap-5">
      <PageHeader
        icon={<Palette />}
        title="استوديو المنيو"
        subtitle="صمّم منيو مطعمك الرقمي وانشره برابط وكود QR. الأصناف والأسعار والصور بتيجي من صفحة المنيو."
        actions={<LinkButton to="/menu" variant="soft">رجوع للأصناف</LinkButton>}
      />
      <Suspense fallback={<Skeleton className="h-96" rounded="rounded-[20px]" />}>
        <StudioPage />
      </Suspense>
    </div>
  );
}

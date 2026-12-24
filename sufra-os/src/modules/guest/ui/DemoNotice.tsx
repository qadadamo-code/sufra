import { FlaskConical } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { useGuestService } from "./context";

/**
 * Says plainly when a public page runs on the in-browser demo (no server): orders, bookings and payments stay on
 * this device and no real restaurant receives them (QA SUF-07). Renders nothing when connected to a live backend.
 */
export function DemoNotice({ className, strong }: { className?: string; strong?: boolean }) {
  const svc = useGuestService();
  const { L } = useT();
  if (!svc.local) return null;
  return (
    <div role="note" className={cn("flex items-start gap-2.5 bg-warn-soft px-4 py-2.5 text-[13px] leading-relaxed text-warn", strong ? "rounded-2xl border border-warn/30 font-semibold" : "justify-center text-center", className)}>
      <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        {strong
          ? L("نسخة تجريبية: الطلب ده محفوظ على الجهاز ده بس — ماوصلش لمطعم حقيقي، ومفيش دفع ولا توصيل فعلي.", "Demo: this order is saved on this device only — no real restaurant received it, and there is no real payment or delivery.")
          : L("نسخة تجريبية — أي طلب هنا بيتحفظ على الجهاز ده بس ومش بيوصل لمطعم حقيقي.", "Demo — anything ordered here stays on this device and reaches no real restaurant.")}
      </span>
    </div>
  );
}

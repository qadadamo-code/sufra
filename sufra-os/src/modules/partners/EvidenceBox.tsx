/**
 * Dispute evidence: the list (files open through a 5-minute signed URL) and an upload button. Files go to the PRIVATE
 * bucket through /api/partners (`sign-evidence`: parties + the platform only, jpg/png/webp/pdf ≤ 8 MB, audited); the
 * local demo keeps a stub path. Used by the partner portal, the restaurant /trust page and the platform desk.
 */
import { useRef, useState } from "react";
import { Eye, Paperclip } from "lucide-react";
import type { TrustDispute } from "@/data/partnerTypes";
import { useRepo } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { Button, useToast } from "@/ui";
import { isOpen } from "./disputes";
import { addEvidence } from "./service";
import { EVIDENCE_ACCEPT, MAX_EVIDENCE_BYTES, fileProblem, uploadEvidence, viewUrl } from "./docs";
import { fmtDateTime } from "./ui";

export function EvidenceBox({ d, by, canAdd = true }: { d: TrustDispute; by: string; canAdd?: boolean }) {
  const { L, lang } = useT();
  const { toast } = useToast();
  const repo = useRepo();
  const ref = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);

  const problemText = (p: string) =>
    p === "type" ? L("صورة (JPG/PNG/WebP) أو PDF بس", "Images (JPG/PNG/WebP) or PDF only") : p === "size" ? L(`أكبر حجم ${MAX_EVIDENCE_BYTES / 1024 / 1024} ميجا`, `Max ${MAX_EVIDENCE_BYTES / 1024 / 1024} MB`) : p === "empty" ? L("الملف فاضي", "The file is empty") : p === "forbidden" ? L("مش طرف في النزاع ده", "You are not a party to this dispute") : L("الرفع ما نجحش", "Upload failed");

  const pick = async (f: File | undefined) => {
    if (!f) return;
    const p = fileProblem(f);
    if (p) return toast({ title: problemText(p), tone: "error" });
    setBusy(true);
    try {
      const up = await uploadEvidence({ disputeId: d.id, file: f, repo });
      addEvidence(d.id, by, up.kind, up.fileName, up.path);
      toast({ title: L("اتضاف الدليل", "Evidence added"), tone: "success" });
    } catch (e) {
      toast({ title: problemText(e instanceof Error ? e.message : ""), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const open = async (path: string) => {
    const url = await viewUrl(path, repo);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
    else toast({ title: L("نسخة تجريبية: الملف محفوظ كمسار محلي", "Demo: the file is kept as a local path"), description: "needs owner setup: SUPABASE_SERVICE_ROLE_KEY", tone: "info" });
  };

  return (
    <div className="grid gap-2">
      <ul className="grid gap-1.5 text-[13.5px]">
        {d.evidence.length === 0 ? <li className="text-muted">{L("مفيش أدلة لسه", "No evidence yet")}</li> : null}
        {d.evidence.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2">
            <span>{e.kind}</span>
            <span className="min-w-0 flex-1 truncate">{e.note}</span>
            <span className="text-[12px] text-muted">{e.by} · {fmtDateTime(e.at, lang)}</span>
            {e.path ? <Button size="sm" variant="ghost" icon={<Eye />} onClick={() => void open(e.path!)}>{L("افتح", "Open")}</Button> : null}
          </li>
        ))}
      </ul>
      {canAdd && isOpen(d) ? (
        <>
          <input ref={ref} type="file" accept={EVIDENCE_ACCEPT} className="hidden" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          <Button size="sm" variant="secondary" icon={<Paperclip />} loading={busy} onClick={() => ref.current?.click()}>{L("ارفع صورة أو ملف", "Upload a photo or file")}</Button>
        </>
      ) : null}
    </div>
  );
}

/**
 * «تجربة طباعة» لأي جهاز أو طابعة في اعدادات التشغيل (Saqr 2026-12-08): لو محطة الطباعة شغالة والطابعة ليها IP
 * التجربة بتروح للمحطة، غير كده بتتطبع من المتصفح على الطابعة المتعرفة على الجهاز.
 * وكمان علامة «ناقص» الحمرا مع السبب لأي جهاز/طابعة إعداداتها المطلوبة مش كاملة.
 */
import { useState } from "react";
import { AlertTriangle, Printer } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDbNow } from "@/data/hooks";
import type { MfgLists, PrinterDef } from "@/data/types";
import { printNode } from "@/lib/receipt";
import { Badge, Button, useToast } from "@/ui";
import { Help } from "../Help";
import { savedPrintOf } from "./setup";
import { queuePrint } from "./station";

export function TestPrintButton({ lists, branchId, printer, label = "تجربة طباعة" }: { lists: MfgLists; branchId: string; printer: PrinterDef; label?: string }) {
  const db = useDbNow();
  const { staff } = useSession();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const setup = savedPrintOf(lists, branchId);
  const viaStation = !!setup.stationOn && !!printer.ip?.trim() && printer.kind !== "label";
  const run = async () => {
    setBusy(true);
    try {
      if (viaStation) {
        await queuePrint(db, { printer, kind: "test", payload: {} }, staff?.id ?? null, setup);
        toast({ tone: "success", title: `اتبعتت تجربة لـ ${printer.name || "الطابعة"}`, description: "لو ما طلعتش: اتأكد إن محطة الطباعة شغالة وإن الـ IP صح." });
      } else {
        await printNode(<TestSlip name={printer.name} ip={printer.ip ?? ""} paper={printer.paper} who={staff?.name ?? ""} />, printer.kind === "label" ? "58" : printer.paper);
      }
    } catch (e) {
      toast({ tone: "error", title: "تعذرت التجربة", description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button type="button" variant="outline" size="sm" icon={<Printer />} loading={busy} onClick={() => void run()} title={viaStation ? "بتتبعت لمحطة الطباعة" : "بتتطبع من المتصفح على الطابعة المتعرفة على الجهاز ده"}>
      {label}
    </Button>
  );
}

function TestSlip({ name, ip, paper, who }: { name: string; ip: string; paper: string; who: string }) {
  return (
    <div dir="rtl" style={{ width: paper === "58" ? "54mm" : "76mm", padding: "3mm", fontFamily: "sans-serif", color: "#000", textAlign: "center", fontSize: 14 }}>
      <div style={{ fontSize: 18, fontWeight: 800 }}>تجربة طباعة</div>
      <div style={{ margin: "2mm 0", borderTop: "1px dashed #000" }} />
      <div><b>{name || "طابعة"}</b></div>
      {ip ? <div dir="ltr">{ip}</div> : null}
      <div>ورق {paper} مم</div>
      <div style={{ margin: "2mm 0", borderTop: "1px dashed #000" }} />
      <div style={{ fontSize: 12 }}>{new Date().toLocaleString("ar-EG")}{who ? ` · ${who}` : ""}</div>
      <div style={{ fontSize: 12 }}>لو الورقة دي طلعت كاملة، الطابعة شغالة.</div>
    </div>
  );
}

/** علامة حمرا «ناقص» وجنبها علامة استفهام بالأسباب */
export function IssuesBadge({ issues }: { issues: string[] }) {
  if (!issues.length) return null;
  return (
    <span className="inline-flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      <Badge size="sm" tone="danger"><AlertTriangle className="size-3" />ناقص</Badge>
      <Help>{issues.length === 1 ? issues[0] : <ul className="list-disc ps-4">{issues.map((x) => <li key={x}>{x}</li>)}</ul>}</Help>
    </span>
  );
}

/** نفس الأسباب جوه شاشة الإعدادات */
export function IssuesBox({ issues }: { issues: string[] }) {
  if (!issues.length) return null;
  return (
    <div className="grid gap-1 rounded-xl border border-danger/40 bg-danger-soft px-3 py-2 text-[13px] text-danger">
      <b className="flex items-center gap-1.5"><AlertTriangle className="size-4" />الإعدادات دي ناقصة عشان يشتغل صح:</b>
      <ul className="list-disc ps-5">{issues.map((x) => <li key={x}>{x}</li>)}</ul>
    </div>
  );
}

/** أسباب نقص طابعة (مطبخ / ستيكرات / فواتير) */
export function printerIssues(lists: MfgLists, p: PrinterDef & { branchId: string }, kitchenCats?: number): string[] {
  const out: string[] = [];
  const s = savedPrintOf(lists, p.branchId);
  if (!p.name.trim()) out.push("مالهاش اسم");
  if (s.stationOn && !p.ip?.trim()) out.push("مالهاش IP ومحطة الطباعة شغالة، فمش هتطبع");
  if (p.kind === "kitchen" && kitchenCats === 0 && s.kitchenDefaultPrinterId !== p.id) out.push("مش بتطبع أي فئة ومش الطابعة الافتراضية، فمفيش حاجة هتطلع عليها");
  return out;
}

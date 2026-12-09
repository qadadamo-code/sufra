/** العهد في الموافقات المعلقة: what waits for «اعتماد العهد والمصروفات», approved or refused in place. */
import { Link } from "react-router-dom";
import { Card } from "@/ui";
import { useCustody } from "./bits";
import { PendingCustody } from "./CashPages";

export function CustodyApprovals() {
  const ctx = useCustody();
  const n = ctx.docs.filter((d) => (d.status === "pending" || d.status === "requested") && (d.kind === "custody" || d.kind === "custody-claim" || d.kind === "petty-voucher")).length;
  if (!n || !ctx.canApprove) return null;
  return (
    <Card className="grid gap-3 p-4">
      <div className="flex items-center justify-between gap-2"><h3 className="text-[15px] font-bold">العهد والنثرية ({n})</h3><Link to="/custody" className="text-[13px] text-primary underline">صفحة العهد</Link></div>
      <PendingCustody ctx={ctx} compact />
    </Card>
  );
}

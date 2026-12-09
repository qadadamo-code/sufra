/** مشرف المندوبين يضيف ويعدل ويحذف المندوبين من شاشته لو دوره له «تعديل» على مشرف المندوبين (Saqr 2026-12-03) */
import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useDb, useLive } from "@/data/hooks";
import type { FinDoc } from "@/data/financeTypes";
import { Button, IconButton, useToast } from "@/ui";
import { methodsOf, removeDriver } from "../finance/delivery";
import { EMPLOYEE } from "../finance/payroll";
import { Confirm } from "../finance/ui";
import { useFinance } from "../finance/useFinance";
import { DriverDialog } from "../delivery/DeliveryList";

export function useDriversAdmin() {
  const [open, setOpen] = useState<FinDoc | "new" | null>(null);
  const [drop, setDrop] = useState<FinDoc | null>(null);
  return { open, setOpen, drop, setDrop };
}

export function DriverActions({ d, admin }: { d: FinDoc; admin: ReturnType<typeof useDriversAdmin> }) {
  return (
    <span className="flex gap-1">
      <IconButton size="sm" label="تعديل" onClick={() => admin.setOpen(d)}><Pencil /></IconButton>
      <IconButton size="sm" label="حذف" onClick={() => admin.setDrop(d)}><Trash2 /></IconButton>
    </span>
  );
}

export function DriversAdminLayer({ admin }: { admin: ReturnType<typeof useDriversAdmin> }) {
  const fin = useFinance();
  const db = useDb();
  const { toast } = useToast();
  const docs = useLive("finDocs").data;
  const employees = docs.filter((d) => d.kind === "employee" || d.kind === EMPLOYEE);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (!admin.drop) return;
    setBusy(true);
    try {
      const r = await removeDriver(db, admin.drop);
      toast({ tone: "success", title: r === "removed" ? "اتحذف المندوب" : "اتوقف بدل الحذف", description: r === "stopped" ? "عليه حركات متسجلة، فبيفضل موجود موقوف" : undefined });
      admin.setDrop(null);
    } catch (e) {
      toast({ tone: "error", title: "تعذر الحذف", description: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {admin.open ? <DriverDialog fin={fin} row={admin.open === "new" ? null : admin.open} methods={methodsOf(fin.settings)} employees={employees} onClose={() => admin.setOpen(null)} /> : null}
      <Confirm open={!!admin.drop} onClose={() => admin.setDrop(null)} onConfirm={remove} loading={busy} danger confirmLabel="حذف" title={admin.drop ? `حذف ${admin.drop.name}` : ""} description="لو عليه حركات متسجلة بيتوقف بس، وحركاته القديمة تفضل زي ما هي." />
    </>
  );
}

export const NewDriverButton = ({ admin }: { admin: ReturnType<typeof useDriversAdmin> }) => <Button variant="outline" icon={<Plus />} onClick={() => admin.setOpen("new")}>مندوب جديد</Button>;

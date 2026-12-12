/**
 * The back office reads live records: the seven bo_* collections, the audit log, branches and staff, through the data
 * layer (IndexedDB on this device, Postgres with RLS in the cloud). `useBo()` gives every tab the computed screen data
 * (`build`), the stored set, the raw rows (writes need their ids) and the `Db`.
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Building2 } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive, type Db } from "@/data/hooks";
import { backendConfig } from "@/data";
import { Button, Card, EmptyState, Spinner, useToast } from "@/ui";
import { build, cairoToday, type BackOffice } from "./data";
import { startDemo } from "./ops";
import { fromRows, isEmpty, type BoRowsIn, type BoSet } from "./store";

export interface BoCtx { d: BackOffice; set: BoSet; rows: BoRowsIn; db: Db; role: string; actorName: string }
const Ctx = createContext<BoCtx | null>(null);

export function useBo(): BoCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useBo outside BoProvider");
  return c;
}

export function BoProvider({ children, branchId }: { children: ReactNode; branchId?: string }) {
  const db = useDb();
  const { role, staff, restaurant } = useSession();
  const docs = useLive("boDocs");
  const settings = useLive("boSettings");
  const drawers = useLive("boDrawerSessions");
  const moves = useLive("boCashMoves");
  const temps = useLive("boTempReadings");
  const rules = useLive("boApprovalRules");
  const periods = useLive("boPeriods");
  const audit = useLive("auditLog", { orderBy: [{ field: "createdAt", dir: "desc" }], limit: 300 });
  const branches = useLive("branches");
  const members = useLive("memberships");
  const loading = [docs, settings, drawers, moves, temps, rules, periods].some((l) => l.loading);
  const org = restaurant?.id ?? db.restaurantId;

  const rows: BoRowsIn = useMemo(() => ({
    boDocs: docs.data, boSettings: settings.data, boDrawerSessions: drawers.data, boCashMoves: moves.data, boTempReadings: temps.data,
    boApprovalRules: rules.data, boPeriods: periods.data, auditLog: audit.data, branches: branches.data, memberships: members.data,
  }), [docs.data, settings.data, drawers.data, moves.data, temps.data, rules.data, periods.data, audit.data, branches.data, members.data]);
  const set = useMemo(() => fromRows(rows, org), [rows, org]);
  const today = cairoToday();
  const d = useMemo(() => build(set, today, branchId), [set, today, branchId]);
  const value = useMemo(() => ({ d, set, rows, db, role: role ?? "", actorName: staff?.name ?? "" }), [d, set, rows, db, role, staff?.name]);

  if (loading) return <Card className="grid place-items-center p-10"><Spinner /></Card>;
  // an empty restaurant still gets every screen (control panel import works on an empty set), with the first-run card on top
  return (
    <Ctx.Provider value={value}>
      {isEmpty(rows) ? <FirstRun db={db} role={role ?? ""} branchIds={branches.data.map((b) => b.id)} /> : null}
      {children}
    </Ctx.Provider>
  );
}

/** An empty restaurant: the owner can load the demo set onto its branches; everyone else waits for them. */
function FirstRun({ db, role, branchIds }: { db: Db; role: string; branchIds: string[] }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const owner = role === "owner" || role === "admin";
  const local = backendConfig().kind === "local" || !(db.repo as unknown as { client?: unknown }).client;
  const go = async () => {
    setBusy(true);
    try {
      await startDemo(db, branchIds, { drawers: local });
      toast({ tone: "success", title: "اتحملت البيانات التجريبية" });
    } catch (e) {
      toast({ tone: "error", title: `ما اتحملتش: ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <EmptyState
        icon={<Building2 />}
        title="المكتب الخلفي لسه فاضي"
        body={owner
          ? `ابدأ ببيانات تجريبية على ${branchIds.length ? "فروعك" : "المطعم"} (قيود، مخازن، معادلات، طابعات، عهدة${local ? "، أدراج" : ""}) وعدّل عليها، أو دخّل بياناتك من استيراد Excel في لوحة التحكم.`
          : "صاحب المطعم لسه ما بدأش المكتب الخلفي. أول ما يبدأه هتظهر البيانات هنا."}
        action={owner ? <Button loading={busy} disabled={!branchIds.length} onClick={go}>ابدأ ببيانات تجريبية</Button> : null}
      />
    </Card>
  );
}

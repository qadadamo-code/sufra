/**
 * حركة الصناديق والخزائن (Saqr 2026-12-08): كل وصولات الترحيل بين صناديق الكاشير وخزينة الفرع، استلامها في الخزينة
 * بالرقم السري، اعتماد المحاسب للترحيل اليدوي، إعادة طباعة الوصل، وملخص كل يوم لكل جهاز.
 */
import { useMemo, useState } from "react";
import { CheckCheck, Printer, Vault } from "lucide-react";
import { useApproval } from "@/auth/approval";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { StaffRequest } from "@/data/types";
import { major, UNITS_PER_MAJOR, type Units } from "@/lib/money";
import { printNode } from "@/lib/receipt";
import { Badge, Button, Card, Dialog, EmptyState, Input, Segmented, Table, useToast, type Column } from "@/ui";
import { listsOf } from "../lib";
import { memberCan } from "../perms";
import { SafeReceiptView } from "@/modules/pos/components/SafeParts";
import { approveSafePost, receiveSafeMove, SAFE_LABEL, safeMoveOf, safeStatusLabel, useSafeMoves } from "@/modules/pos/safeMoves";
import { cairoDay } from "./journal";
import { useFilter } from "./Summaries";
import { fmt, GroupTitle } from "./ui";
import { useFinance } from "./useFinance";

const time = (iso: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export default function SafeMoves() {
  const fin = useFinance();
  const db = useDb();
  const approve = useApproval();
  const { toast } = useToast();
  const { staff, restaurant } = useSession();
  const { f, bar } = useFilter(fin);
  const lists = listsOf(useLive("mfgSettings").data[0] ?? null);
  const canPost = memberCan(staff, lists, "pos.safePost");
  const all = useSafeMoves({ branchId: f.branchId });
  const rows = useMemo(() => all.filter((r) => { const d = cairoDay(safeMoveOf(r).at); return (!f.from || d >= f.from) && (!f.to || d <= f.to); }), [all, f]);
  const [tab, setTab] = useState<"list" | "days">("list");
  const [recv, setRecv] = useState<StaffRequest | null>(null);
  const [got, setGot] = useState("");

  const receive = async () => {
    if (!recv) return;
    const amount = major(Number(got) || 0) as Units;
    const r = recv;
    setRecv(null);
    const who = await approve({ kind: "safe.receive" }, `استلام وصل ${safeMoveOf(r).no} في الخزينة`);
    if (!who) return;
    await receiveSafeMove(db, r, { id: who.id, name: who.name }, amount);
    const gap = amount - safeMoveOf(r).amount;
    toast({ tone: gap ? "warn" : "success", title: `اتسلم وصل ${safeMoveOf(r).no}`, description: gap ? `فرق ${fmt(gap as Units)} هيتسجل فرق خزينة` : undefined });
  };
  const reprint = (r: StaffRequest) => restaurant && printNode(<SafeReceiptView row={r} restaurant={restaurant.name} lang="ar" />, "80");

  const cols: Column<StaffRequest>[] = [
    { key: "no", header: "وصل", cell: (r) => <b className="num">{safeMoveOf(r).no}</b> },
    { key: "at", header: "الوقت", cell: (r) => <span className="num">{time(safeMoveOf(r).at)}</span> },
    { key: "dir", header: "الحركة", cell: (r) => <span>{SAFE_LABEL[safeMoveOf(r).dir]}{safeMoveOf(r).source === "dayclose" ? <Badge size="sm" className="ms-1">إقفال يوم</Badge> : null}</span> },
    { key: "dev", header: "الجهاز", cell: (r) => safeMoveOf(r).deviceName },
    { key: "amt", header: "المبلغ", align: "end", cell: (r) => <span className="num font-semibold">{fmt(safeMoveOf(r).amount)}</span> },
    { key: "recv", header: "المستلم في الخزينة", hideOnMobile: true, cell: (r) => { const d = safeMoveOf(r); return d.receivedByName ? <span>{d.receivedByName} · <span className="num">{fmt(d.receivedAmount ?? d.amount)}</span>{d.receivedAmount != null && d.receivedAmount !== d.amount ? <Badge size="sm" tone="warn" className="ms-1">فرق {fmt((d.receivedAmount - d.amount) as Units)}</Badge> : null}</span> : "—"; } },
    { key: "who", header: "الكاشير · الموافقة", hideOnMobile: true, cell: (r) => `${safeMoveOf(r).byName} · ${safeMoveOf(r).approvedByName}` },
    { key: "st", header: "الحالة", cell: (r) => <Badge size="sm" tone={r.status === "pending" ? "warn" : safeMoveOf(r).entryId ? "ok" : "info"}>{safeStatusLabel(r)}</Badge> },
    {
      key: "act", header: "", cell: (r) => {
        const d = safeMoveOf(r);
        return (
          <div className="flex flex-wrap justify-end gap-1">
            {r.status === "pending" ? <Button size="sm" icon={<Vault className="size-4" />} onClick={() => (setGot(String(d.amount / UNITS_PER_MAJOR)), setRecv(r))}>استلام</Button> : null}
            {r.status === "approved" && d.post === "manual" && !d.postApprovedBy && canPost ? <Button size="sm" variant="secondary" icon={<CheckCheck className="size-4" />} onClick={() => void approveSafePost(db, r, { id: staff?.id ?? "", name: staff?.name ?? "" })}>اعتماد للحسابات</Button> : null}
            <Button size="sm" variant="ghost" icon={<Printer className="size-4" />} onClick={() => reprint(r)}>الوصل</Button>
          </div>
        );
      },
    },
  ];

  // ملخص كل يوم لكل جهاز
  const days = useMemo(() => {
    const m = new Map<string, { key: string; day: string; device: string; toSafe: number; fromSafe: number; n: number; pending: number }>();
    for (const r of rows) {
      const d = safeMoveOf(r);
      const day = d.day ?? cairoDay(d.at);
      const key = `${day}|${d.deviceId}`;
      const x = m.get(key) ?? { key, day, device: d.deviceName, toSafe: 0, fromSafe: 0, n: 0, pending: 0 };
      if (d.dir === "toSafe") x.toSafe += d.amount; else x.fromSafe += d.amount;
      x.n += 1;
      if (r.status === "pending") x.pending += 1;
      m.set(key, x);
    }
    return [...m.values()].sort((a, b) => b.day.localeCompare(a.day));
  }, [rows]);
  type Day = (typeof days)[number];
  const dcols: Column<Day>[] = [
    { key: "day", header: "اليوم", cell: (x) => <span className="num">{x.day.split("-").reverse().join("/")}</span> },
    { key: "dev", header: "الجهاز", cell: (x) => x.device },
    { key: "to", header: "ترحيل للخزينة", align: "end", cell: (x) => <span className="num">{fmt(x.toSafe as Units)}</span> },
    { key: "from", header: "استلام من الخزينة", align: "end", cell: (x) => <span className="num">{fmt(x.fromSafe as Units)}</span> },
    { key: "net", header: "الصافي للخزينة", align: "end", cell: (x) => <b className="num">{fmt((x.toSafe - x.fromSafe) as Units)}</b> },
    { key: "n", header: "وصولات", align: "center", cell: (x) => <span className="num">{x.n}{x.pending ? <Badge size="sm" tone="warn" className="ms-1">{x.pending} في الطريق</Badge> : null}</span> },
  ];
  const pending = rows.filter((r) => r.status === "pending");

  return (
    <div className="grid gap-4">
      {bar}
      <div className="flex flex-wrap items-center gap-3">
        <Segmented size="sm" label="العرض" value={tab} onChange={(v) => setTab(v as "list" | "days")} options={[{ value: "list", label: "الوصولات" }, { value: "days", label: "ملخص كل يوم" }]} />
        {pending.length ? <Badge tone="warn">{pending.length} وصل في الطريق للخزينة · {fmt(pending.reduce((a, r) => a + safeMoveOf(r).amount, 0) as Units)}</Badge> : null}
      </div>
      {tab === "list" ? (
        rows.length ? <Card className="overflow-hidden"><Table columns={cols} rows={rows} rowKey={(r) => r.id} /></Card>
          : <Card><EmptyState compact icon={<Vault />} title="مفيش ترحيلات في الفترة دي" body="الترحيل بيتعمل من شاشة الوردية في الكاشير (ترحيل للخزينة / استلام من الخزينة) أو مع إقفال اليوم." /></Card>
      ) : (
        <>
          <GroupTitle>ملخص الصناديق لكل يوم</GroupTitle>
          {days.length ? <Card className="overflow-hidden"><Table columns={dcols} rows={days} rowKey={(x) => x.key} /></Card> : <Card><EmptyState compact icon={<Vault />} title="مفيش حركة" /></Card>}
        </>
      )}
      <Dialog open={!!recv} onClose={() => setRecv(null)} size="sm" title={recv ? `استلام وصل ${safeMoveOf(recv).no} في الخزينة` : ""}
        description="اكتب المبلغ اللي اتعد فعلاً، وبعدها أمين الخزينة يأكد برقمه السري. أي فرق بيتسجل فرق خزينة."
        footer={<Button size="lg" block disabled={!got.trim()} onClick={() => void receive()}>أكد الاستلام</Button>}>
        <Input label="المبلغ المستلم" type="number" inputMode="decimal" dir="ltr" className="num" value={got} onChange={(e) => setGot(e.target.value)} />
      </Dialog>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { Banknote, FileText, HandCoins, Wallet } from "lucide-react";
import { useDb, useLive } from "@/data/hooks";
import { useSession } from "@/auth/session";
import { cairoToday } from "@/modules/cc/backoffice/data";
import { BookOpenCheck } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { Badge, Button, Card, CardHeader, DataTable, KpiStrip, useToast, type DataColumn } from "@/ui";
import type { EntryData, LgxDoc, PartyRef, StatementData } from "@/data/logisticsTypes";
import { ENTRY_LABEL, SUFRA, codReconciliation, payable, walletOf, type CodRow } from "../lib/billing";
import { PARTY_LABEL } from "../lib/terms";
import { num } from "../lib/settings";
import { cdata, ddata, edata, issueStatement, postEntriesToBooks, recordPayout, remitCod, sdata } from "../ops";
import { journalForEntry } from "../lib/posting";
import { useFmt } from "../ui";
import { useActor } from "./ShipmentsPage";
import type { LgxView } from "../useLgx";

export default function MoneyPage({ v }: { v: LgxView }) {
  const { L } = useT();
  const { money, loc, time } = useFmt();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const rows = useMemo(() => v.entries.map((e) => ({ id: e.id, amount: e.amount, createdAt: e.createdAt, data: edata(e) })), [v.entries]);
  const now = Date.now();
  const holdBp = num(v.settings, "wallet.claimHoldBp");

  // whose wallets this viewer sees
  const parties: PartyRef[] = useMemo(() => {
    if (v.perspective === "carrier") return v.myCarrierIds.map((id) => ({ kind: "carrier" as const, id, name: cdata(v.carrierById.get(id)!).name.ar }));
    if (v.perspective === "platform") return [SUFRA, ...v.carriers.filter((c) => cdata(c).kind !== "supplier_fleet").map((c) => ({ kind: "carrier" as const, id: c.id, name: cdata(c).name.ar }))];
    return v.partyId ? [{ kind: v.perspective as "restaurant" | "supplier", id: v.partyId, name: v.perspective === "supplier" ? v.suppliers.find((s) => s.id === v.partyId)?.name : L("مطعمي", "My restaurant") }] : [];
  }, [v, L]);
  const openClaims = (id: string) => v.disputes.filter((d) => !ddata(d).decision && ddata(d).against.id === id).reduce((a, d) => a + ddata(d).claim, 0);
  const wallets = parties.map((p) => { const w = walletOf(p.id, rows); return { p, w, pay: payable(w, openClaims(p.id), holdBp) }; });
  const cod = codReconciliation(v.shipments.map((s) => ({ id: s.id, code: s.code, carrierId: s.carrierId, data: sdata(s) })), rows, num(v.settings, "wallet.codRemitDays"), now);
  const main = wallets[0];

  const cols: DataColumn<LgxDoc>[] = [
    { key: "code", header: L("القيد", "Entry"), cell: (e) => <span className="num">{e.code}</span>, width: "90px" },
    { key: "type", header: L("النوع", "Type"), cell: (e) => <Badge size="sm" tone={edata(e).type.startsWith("penalty") || ["damage", "temperature", "loss", "no_show"].includes(edata(e).type) ? "danger" : edata(e).type === "commission" ? "brass" : "neutral"}>{loc(ENTRY_LABEL[edata(e).type])}</Badge> },
    { key: "who", header: L("من → إلى", "From → to"), cell: (e) => { const x = edata(e); return <span className="block max-w-[340px] truncate">{x.from.name ?? loc(PARTY_LABEL[x.from.kind])} → {x.to.name ?? loc(PARTY_LABEL[x.to.kind])}</span>; } },
    { key: "memo", header: L("البيان", "Memo"), cell: (e) => <span className="block max-w-[260px] truncate text-muted">{loc(edata(e).memo)}</span>, hideBelow: "lg" },
    { key: "at", header: L("التاريخ", "Date"), cell: (e) => <span className="tabular-nums">{time(e.createdAt)}</span>, hideBelow: "md" },
    { key: "amt", header: L("المبلغ", "Amount"), cell: (e) => { const sign = main ? (edata(e).to.id === main.p.id ? 1 : edata(e).from.id === main.p.id ? -1 : 0) : 0; return <span className={`num font-semibold ${sign > 0 ? "text-ok" : sign < 0 ? "text-danger" : ""}`}>{sign < 0 ? "−" : sign > 0 ? "+" : ""}{money(e.amount)}</span>; }, align: "end" },
    { key: "st", header: L("كشف", "Statement"), cell: (e) => ((edata(e) as EntryData).statementId ? <Badge size="sm" tone="ok">{L("في كشف", "On statement")}</Badge> : null), hideBelow: "lg" },
  ];

  return (
    <div className="space-y-4">
      {v.perspective === "restaurant" && v.partyId && num(v.settings, "wallet.postToBooks") ? <BooksCard v={v} restaurantId={v.partyId} /> : null}
      {main ? (
        <KpiStrip cols={4} items={[
          { key: "b", label: L("الرصيد", "Balance"), value: money(main.w.balance), tone: main.w.balance >= 0 ? "ok" : "danger", icon: <Wallet />, hint: main.p.name },
          { key: "c", label: L("ليك", "Earned"), value: money(main.w.credits) },
          { key: "d", label: L("عليك", "Owed"), value: money(main.w.debits) },
          { key: "p", label: L("ينفع يتصرف دلوقتي", "Payable now"), value: money(main.pay), hint: L(`بعد حجز ${holdBp / 100}% للشكاوى المفتوحة`, `after a ${holdBp / 100}% hold for open claims`) },
        ]} />
      ) : null}
      {v.perspective === "platform" ? (
        <Card className="min-w-0">
          <CardHeader icon={<Wallet />} title={L("محافظ شركات الشحن", "Carrier wallets")} subtitle={L("الأجرة − عمولة سُفرة − الغرامات − التحصيل اللي معاهم", "Freight − Sufra commission − penalties − COD they hold")} />
          <div className="overflow-x-auto px-4 pb-4">
            <table className="w-full min-w-[640px] text-[14px]">
              <thead className="text-[12.5px] text-muted"><tr><th className="text-start font-medium">{L("الطرف", "Party")}</th><th className="text-end font-medium">{L("الرصيد", "Balance")}</th><th className="text-end font-medium">{L("غرامات", "Penalties")}</th><th className="text-end font-medium">{L("تحصيل معاهم", "COD held")}</th><th className="text-end font-medium">{L("يتصرف", "Payable")}</th><th /></tr></thead>
              <tbody>{wallets.map(({ p, w, pay }) => {
                const pen = Object.entries(w.byType).filter(([k]) => ["penalty_late", "damage", "temperature", "loss", "no_show", "waiting"].includes(k)).reduce((a, [, x]) => a + (x ?? 0), 0);
                const c = v.carrierById.get(p.id);
                return (
                  <tr key={p.id} className="border-t border-line">
                    <td className="py-2">{p.kind === "platform" ? L("سُفرة (العمولات)", "Sufra (commission)") : p.name}</td>
                    <td className="num text-end">{money(w.balance)}</td>
                    <td className="num text-end text-danger">{pen ? money(pen) : "—"}</td>
                    <td className="num text-end">{w.codHeld ? money(w.codHeld) : "—"}</td>
                    <td className="num text-end font-semibold">{p.kind === "carrier" ? money(pay) : "—"}</td>
                    <td className="text-end">{c && pay > 0 ? <span className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" icon={<FileText />} onClick={async () => { const to = new Date().toISOString().slice(0, 10); const from = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10); const st = await issueStatement(db, p, from, to, v.entries); toast({ title: st ? L(`كشف ${st.code}`, `Statement ${st.code}`) : L("مفيش قيود جديدة", "No new entries"), tone: st ? "success" : "info" }); }}>{L("كشف", "Statement")}</Button>
                      <Button size="sm" variant="secondary" icon={<Banknote />} onClick={async () => { await recordPayout(db, c, pay, actor); toast({ title: L(`اتحول ${money(pay)}`, `Paid ${money(pay)}`), tone: "success" }); }}>{L("حوّل", "Pay out")}</Button>
                    </span> : null}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </Card>
      ) : null}
      <CodCard rows={cod} v={v} onRemit={async (r) => { const s = v.shipments.find((x) => x.id === r.shipmentId)!; await remitCod(db, s, actor); toast({ title: L("اتسجل التوريد", "Remittance recorded"), tone: "success" }); }} />
      {v.statements.length ? (
        <Card>
          <CardHeader icon={<FileText />} title={L("الكشوف", "Statements")} />
          <ul className="divide-y divide-line px-4 pb-3 text-[14px]">
            {v.statements.map((s) => { const x = s.data as unknown as StatementData & { paidAt?: string }; return (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                <span className="num font-semibold">{s.code}</span><span>{x.party.name}</span><span className="num text-muted">{x.from} → {x.to}</span>
                <span className="text-[12.5px] text-muted">{x.lines.map((l) => `${loc(ENTRY_LABEL[l.type])} ${money(l.amount)}`).join(" · ")}</span>
                <span className="num ms-auto font-semibold">{money(x.net)}</span>{x.paidAt ? <Badge size="sm" tone="ok">{L("اتدفع", "Paid")}</Badge> : null}
              </li>
            ); })}
          </ul>
        </Card>
      ) : null}
      <Card className="min-w-0">
        <CardHeader title={L("القيود", "Entries")} subtitle={L("كل حركة: أجرة، عمولة، غرامة، تحصيل، تحويل", "Every movement: freight, commission, penalty, COD, payout")} />
        <div className="px-4 pb-4"><DataTable columns={cols} rows={[...v.entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt))} rowKey={(e) => e.id} dense
          renderCard={(e) => <div className="flex items-center justify-between gap-2 text-[14px]"><span>{loc(ENTRY_LABEL[edata(e).type])} · <span className="text-muted">{edata(e).from.name} → {edata(e).to.name}</span></span><span className="num font-semibold">{money(e.amount)}</span></div>} /></div>
      </Card>
    </div>
  );
}

function CodCard({ rows, v, onRemit }: { rows: CodRow[]; v: LgxView; onRemit: (r: CodRow) => void }) {
  const { L } = useT();
  const { money, time, loc } = useFmt();
  if (!rows.length) return null;
  return (
    <Card className="min-w-0">
      <CardHeader icon={<HandCoins />} title={L("مطابقة التحصيل عند الاستلام", "Cash-on-delivery reconciliation")} subtitle={L(`الشركة لازم تورّد خلال ${num(v.settings, "wallet.codRemitDays")} يوم`, `Carriers remit within ${num(v.settings, "wallet.codRemitDays")} days`)} />
      <ul className="divide-y divide-line px-4 pb-3 text-[14px]">
        {rows.map((r) => (
          <li key={r.shipmentId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
            <span className="num font-semibold">{r.code}</span>
            <span>{r.supplierName}</span>
            <span className="text-muted">{r.carrierId && v.carrierById.get(r.carrierId) ? loc(cdata(v.carrierById.get(r.carrierId)!).name) : ""}</span>
            <span className="tabular-nums text-muted">{time(r.collectedAt)}</span>
            <span className="num ms-auto font-semibold">{money(r.amount)}</span>
            {r.remitted ? <Badge size="sm" tone="ok">{L("اتورد", "Remitted")}</Badge> : r.overdue ? <Badge size="sm" tone="danger">{L(`متأخر ${r.daysOut} يوم`, `${r.daysOut} days overdue`)}</Badge> : <Badge size="sm" tone="warn">{L("مع الشركة", "With carrier")}</Badge>}
            {!r.remitted && (v.perspective === "platform" || v.perspective === "carrier") ? <Button size="sm" variant="ghost" onClick={() => onRemit(r)}>{L("اتورد", "Mark remitted")}</Button> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Logistics money on the restaurant's books (Back-office journals): auto-posts new entries for whoever may post. */
function BooksCard({ v, restaurantId }: { v: LgxView; restaurantId: string }) {
  const { L } = useT();
  const db = useDb();
  const { role, can } = useSession();
  const { toast } = useToast();
  const boDocs = useLive("boDocs");
  const periods = useLive("boPeriods");
  const [busy, setBusy] = useState(false);
  const mayPost = can("accounting.post");
  const today = cairoToday();
  const pending = useMemo(() => v.entries.filter((e) => {
    if (edata(e).journalId) return false;
    return !!journalForEntry({ id: e.id, amount: e.amount, date: (e.date ?? e.createdAt).slice(0, 10), branchId: e.branchId, data: edata(e) }, restaurantId, { today });
  }), [v.entries, restaurantId, today]);
  const posted = v.entries.filter((e) => edata(e).journalId).length;
  const run = async (auto: boolean) => {
    if (busy || !pending.length) return;
    setBusy(true);
    try {
      const n = await postEntriesToBooks(db, {
        restaurantId, entries: pending, shipments: v.shipments, boDocs: boDocs.data, role: role ?? "",
        periods: periods.data.map((p) => ({ month: p.month, branchId: p.branchId ?? "all", state: p.state })), today,
      });
      if (!auto || n) toast({ title: L(`اترحّل ${n} قيد للحسابات`, `${n} journals posted`), tone: "success" });
    } catch (err) {
      toast({ title: L("الترحيل ماتمش", "Posting failed"), tone: "error" });
      console.error(err);
    } finally { setBusy(false); }
  };
  const tried = useRef(false);
  useEffect(() => {
    if (tried.current || !mayPost || boDocs.loading || periods.loading || !pending.length) return;
    tried.current = true;
    void run(true);
  }, [mayPost, boDocs.loading, periods.loading, pending.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card>
      <CardHeader icon={<BookOpenCheck />} title={L("في حسابات المطعم", "On the restaurant's books")}
        subtitle={L(`${posted} قيد مترحّل · ${pending.length} مستني`, `${posted} posted · ${pending.length} waiting`)}
        action={mayPost ? <Button size="sm" variant="soft" loading={busy} disabled={!pending.length} onClick={() => void run(false)}>{L("رحّل دلوقتي", "Post now")}</Button> : <Badge size="sm" tone="neutral">{L("الترحيل للمحاسب", "Accountant posts")}</Badge>} />
    </Card>
  );
}

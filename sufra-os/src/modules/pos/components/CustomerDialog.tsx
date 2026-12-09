/** Customer by phone (find or create), delivery address + fee, pickup time. The fee follows مقدم خدمة التوصيل: by the area, by the straight distance from the branch, fixed or typed (خدمة التوصيل, 2026-11-23). */
import { useEffect, useMemo, useState } from "react";
import { Bike, Clock, MapPin, Phone, Plus, Trash2, UserPlus, UserRound } from "lucide-react";
import { Confirm } from "@/modules/cc/finance/ui";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import { coordsOf, DRIVER, driverOf, feeFor, FEE_BASIS_LABEL, methodsOf, onInvoice, providersFor, straightKm, zoneByArea } from "@/modules/cc/finance/delivery";
import type { Customer, DeliveryInfo } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { latinDigits } from "@/lib/arabic";
import { cn } from "@/lib/cn";
import { formatMoney, major, type Units } from "@/lib/money";
import { Badge, Button, Dialog, Input, Select } from "@/ui";
import { hasPhone, phoneKey, profileOf, staffQuery } from "@/modules/cc/staffbuy/model";

export interface CustomerResult {
  customer: Customer | null;
  delivery: DeliveryInfo | null;
  deliveryFee: Units;
  pickupAt: string | null;
  /** مندوب التوصيل (finDocs delivery-driver id) */
  driverId?: string | null;
}

export function CustomerDialog({ open, onClose, kind, initial, onDone, channelName, readOnly = false }: {
  /** فاتورة مقفولة: البيانات للمشاهدة بس (Saqr 2026-11-29) */
  readOnly?: boolean;
  open: boolean;
  /** قناة البيع: the dialog is titled «طلب <القناة>» (Saqr 2026-11-29) */
  channelName?: string | null;
  onClose: () => void;
  kind: "delivery" | "pickup" | "takeaway";
  initial: { customerId: string | null; delivery: DeliveryInfo | null; deliveryFee: Units; pickupAt: string | null; driverId?: string | null };
  onDone: (r: CustomerResult) => void;
}) {
  const { L, lang } = useT();
  const db = useDb();
  const customers = useLive("customers").data;
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<Customer | null>(null);
  const [address, setAddress] = useState("");
  const [area, setArea] = useState("");
  const [notes, setNotes] = useState("");
  const [fee, setFee] = useState("35");
  // the fee the cashier typed, or the last one paid for this address, wins over the one worked out from the area (Saqr 2026-12-02)
  const [keepFee, setKeepFee] = useState(false);
  const [pickupIn, setPickupIn] = useState(20);
  // مقدم خدمة التوصيل ومنطقة العنوان أو لوكيشن الزبون: the fee is worked out from them
  const finSettings = useLive("finSettings").data[0];
  const { branchId, branches } = useSession();
  // مقدمي الخدمة الشغالين في فرع الكاشير، والتلقائي الأول (Saqr 2026-11-29)
  const providers = useMemo(() => providersFor(methodsOf(finSettings?.data ?? {}), branchId), [finSettings, branchId]);
  const zones = useLive("deliveryZones", { orderBy: [{ field: "sort" }] }).data.filter((z) => z.active);
  const settingsRow = useLive("settings").data[0];
  const [providerId, setProviderId] = useState("");
  const [zoneId, setZoneId] = useState("");
  const [loc, setLoc] = useState("");
  const [busy, setBusy] = useState(false);
  // Saqr 2026-11-25: the customer's saved addresses (each keeps its delivery service), or a new one; the driver the order goes on
  const [addrIdx, setAddrIdx] = useState(-1);
  const [driverId, setDriverId] = useState("");
  const allDrivers = useLive("finDocs").data.filter((x) => x.kind === DRIVER && x.status === "active" && driverOf(x).role === "driver");

  useEffect(() => {
    if (!open) return;
    const c = customers.find((x) => x.id === initial.customerId) ?? null;
    setPicked(c);
    setPhone(c?.phone ?? "");
    setName(c?.name ?? "");
    setAddress(initial.delivery?.address ?? c?.addresses[0]?.address ?? "");
    setArea(initial.delivery?.area ?? c?.addresses[0]?.area ?? "");
    setNotes(initial.delivery?.notes ?? c?.addresses[0]?.notes ?? "");
    const d = initial.delivery ?? c?.addresses[0] ?? null;
    const known = initial.deliveryFee || d?.fee || 0;
    setFee(String((known || major(35)) / 100_000));
    setKeepFee(!!known);
    setProviderId(initial.delivery?.providerId ?? providers.find((m) => m.isDefault)?.id ?? "");
    setZoneId(d?.zoneId ?? zoneByArea(zones, d?.area ?? "")?.id ?? "");
    setLoc(d && d.lat != null && d.lng != null ? `${d.lat}, ${d.lng}` : "");
    setAddrIdx(c ? c.addresses.findIndex((a) => a.address === (initial.delivery?.address ?? c.addresses[0]?.address)) : -1);
    setDriverId(initial.driverId ?? "");
    setPickupIn(initial.pickupAt ? Math.max(5, Math.round((Date.parse(initial.pickupAt) - Date.now()) / 60_000)) : 20);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const digits = latinDigits(phone).replace(/\D/g, "");
  // البحث عن الزبون بالموبايل أو بالاسم (Saqr 2026-11-29)
  const nameQ = name.trim();
  const matches = useMemo(() => (picked ? [] : digits.length >= 3 || nameQ.length >= 2 ? customers.filter((c) => (digits.length >= 3 && c.phone.includes(digits)) || (nameQ.length >= 2 && c.name.includes(nameQ))).slice(0, 6) : []), [customers, digits, nameQ, picked]);
  const exact = customers.find((c) => c.phone === digits) ?? null;
  // الموظف بيتختار زي الزبون: برقم موبايله، أو «موظف» واسمه (Saqr 2026-12-04)
  const staffRows = useLive("staffRequests", { where: { kind: "profile", status: "active" } }).data;
  const staffQ = staffQuery(name);
  const staffMatches = useMemo(() => {
    const all = staffRows.map((r) => ({ id: r.memberId ?? r.id, p: profileOf(r) }));
    if (staffQ != null) return all.filter((x) => !staffQ || x.p.name.includes(staffQ)).slice(0, 8);
    if (picked || digits.length < 3) return [];
    return all.filter((x) => x.p.phones.some((ph) => phoneKey(ph).includes(digits.replace(/^0/, "")))).slice(0, 4);
  }, [staffRows, staffQ, digits, picked]);
  const staffNow = digits.length >= 10 ? staffRows.map(profileOf).find((p) => hasPhone(p, digits)) ?? null : null;
  const chooseStaff = (p: (typeof staffMatches)[number]["p"]) => {
    const ph = latinDigits(p.phones[0] ?? "").replace(/\D/g, "");
    const c = customers.find((x) => phoneKey(x.phone) === phoneKey(ph) && phoneKey(ph).length >= 10) ?? null;
    setPicked(c);
    setPhone(c?.phone ?? ph);
    setName(c?.name || p.name);
  };

  const pickAddress = (c: Customer | null, i: number) => {
    setAddrIdx(i);
    const a = c && i >= 0 ? c.addresses[i] : null;
    setAddress(a?.address ?? "");
    setArea(a?.area ?? "");
    setNotes(a?.notes ?? "");
    setZoneId(a ? a.zoneId ?? zoneByArea(zones, a.area)?.id ?? "" : "");
    setLoc(a && a.lat != null && a.lng != null ? `${a.lat}, ${a.lng}` : "");
    if (a?.providerId) setProviderId(a.providerId);
    if (a?.fee) setFee(String(a.fee / 100_000));
    setKeepFee(!!a?.fee);
  };
  const choose = (c: Customer) => {
    setPicked(c);
    setPhone(c.phone);
    setName(c.name);
    if (c.addresses[0]) pickAddress(c, 0);
  };

  // the default provider even when the settings were still loading when the dialog opened
  const provider = providers.find((m) => m.id === providerId) ?? providers.find((m) => m.isDefault) ?? (providers.length === 1 ? providers[0] : null);
  const zone = zones.find((z) => z.id === zoneId) ?? null;
  // drivers of the chosen service: a company's own drivers for an outside company, the restaurant's for its own delivery
  // and only those of the cashier's branch (a driver with no branch works in every branch)
  const drivers = (provider ? allDrivers.filter((d) => { const x = driverOf(d); return provider.type === "external" ? x.affiliation === "company" && x.companyMethodId === provider.id : x.affiliation !== "company"; }) : allDrivers).filter((d) => !branchId || !d.branchId || d.branchId === branchId);
  const saved = picked ?? exact;
  const [dropAddr, setDropAddr] = useState<number | null>(null);
  const [dropping, setDropping] = useState(false);
  const removeAddress = async () => {
    if (!saved || dropAddr == null) return;
    setDropping(true);
    try {
      const c = await db.update("customers", saved.id, { addresses: saved.addresses.filter((_, k) => k !== dropAddr) });
      setPicked(c);
      if (addrIdx === dropAddr) pickAddress(c, c.addresses.length ? 0 : -1);
      else if (addrIdx > dropAddr) setAddrIdx(addrIdx - 1);
      setDropAddr(null);
    } finally {
      setDropping(false);
    }
  };
  const branch = branches.find((b) => b.id === branchId) ?? branches[0];
  const origin = coordsOf(branch?.mapUrl) ?? settingsRow?.delivery?.origin ?? null;
  const point = coordsOf(loc);
  const km = origin && point ? straightKm(origin, point) : null;
  const auto = provider ? feeFor(provider, { zone, km }) : null;
  // the cashier can always change the fee; until then a saved address shows its last fee, a new one the fee of its area or distance
  // «خارج الفاتورة»: الكاشير ما بيدخلش رسوم، ولا بتتسجل ولا بتتطبع (Saqr 2026-12-02 9:25)
  const outside = !!provider && !onInvoice(provider);
  const feeText = outside ? "0" : keepFee || auto == null ? fee : String(auto / 100_000);
  const basis = provider?.feeBasis ?? "area";
  const needs = !provider || outside || auto != null || basis === "manual" || keepFee ? "" : basis === "area" ? L("اختار منطقة العنوان", "Pick the area") : !origin ? L("حط لوكيشن الفرع من المخازن والفروع", "Set the branch location") : !point ? L("حط لوكيشن الزبون", "Add the customer location") : L("المسافة أبعد من آخر رينج", "Beyond the last range");
  const valid = kind !== "delivery" || (digits.length >= 10 && address.trim().length > 3 && (!providers.length || !!provider) && (!provider || auto != null || basis === "manual" || (keepFee && Number(fee) > 0)));
  const done = async () => {
    setBusy(true);
    try {
      let c = picked ?? exact;
      const addr: DeliveryInfo | null = kind === "delivery" ? { address: address.trim(), area: (zone?.name.ar ?? area).trim(), notes: notes.trim(), lat: point?.lat ?? null, lng: point?.lng ?? null, providerId: provider?.id ?? null, zoneId: zone?.id ?? null, fee: major(Number(feeText || 0)) } : null;
      if (!c && digits.length >= 10) {
        c = await db.insert("customers", { phone: digits, name: staffNow?.name || name.trim(), email: null, visits: 0, lastVisitAt: null, totalSpent: 0, loyaltyPoints: 0, tags: [...(kind === "delivery" ? ["delivery"] : []), ...(staffNow ? ["employee"] : [])], notes: "", birthday: null, addresses: addr ? [addr] : [] });
      } else if (c && addr) {
        // a saved address picked and changed is saved in its place (with its delivery service); a new one goes first
        const i = addrIdx >= 0 && addrIdx < c.addresses.length ? addrIdx : c.addresses.findIndex((a) => a.address === addr.address);
        const list = i >= 0 ? c.addresses.map((a, k) => (k === i ? addr : a)) : [addr, ...c.addresses].slice(0, 30);
        if (JSON.stringify(list) !== JSON.stringify(c.addresses) || (name.trim() && !c.name)) c = await db.update("customers", c.id, { addresses: list, ...(name.trim() && !c.name ? { name: name.trim() } : {}) });
      }
      onDone({ customer: c, delivery: addr, deliveryFee: kind === "delivery" ? major(Number(feeText || 0)) : 0, pickupAt: kind === "pickup" ? new Date(Date.now() + pickupIn * 60_000).toISOString() : null, driverId: kind === "delivery" ? (drivers.some((d) => d.id === driverId) ? driverId : null) : null });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={kind === "delivery" ? (channelName ? L(`طلب ${channelName}`, `${channelName} order`) : L("طلب دليفري", "Delivery order")) : kind === "pickup" ? L("استلام من الفرع", "Pickup order") : L("العميل", "Customer")}
      footer={
        readOnly ? (
          <Button size="lg" variant="secondary" onClick={onClose} data-autofocus={false}>
            {L("إغلاق", "Close")}
          </Button>
        ) : (
          <Button size="lg" disabled={!valid} loading={busy} onClick={done} data-autofocus={false}>
            {L("تمام", "Done")}
          </Button>
        )
      }
    >
      <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label={L("الموبايل", "Mobile")} icon={<Phone />} value={phone} onChange={(e) => (setPhone(e.target.value), setPicked(null))} inputMode="tel" dir="ltr" placeholder="01xxxxxxxxx" autoFocus />
          <Input label={L("الاسم", "Name")} icon={<UserRound />} value={name} onChange={(e) => (setName(e.target.value), picked && e.target.value !== picked.name && setPicked(null))} hint={L("اكتب الموبايل أو الاسم للبحث عن الزبون، أو «موظف» واسمه", "Type the mobile or the name to search, or «موظف» and a name")} />
        </div>
        {staffNow ? (
          <p className="flex items-center gap-2 rounded-xl bg-primary-soft px-3 py-2 text-[13.5px] font-semibold text-primary">
            <UserRound className="size-4" /> {L(`موظف: ${staffNow.name}`, `Staff: ${staffNow.name}`)}{staffNow.pct ? ` · ${L("خصم", "discount")} ${staffNow.pct}%` : ""}{staffNow.meal ? ` · ${L("وجبة الوردية", "shift meal")}` : ""}
          </p>
        ) : null}
        {staffMatches.length && !staffNow ? (
          <ul className="grid gap-1.5" aria-label={L("موظفين", "Staff")}>
            {staffMatches.map((x) => (
              <li key={x.id}>
                <button type="button" onClick={() => chooseStaff(x.p)} className="flex w-full items-center gap-3 rounded-xl border border-line px-3 py-2 text-start hover:bg-surface-2">
                  <UserRound className="size-4 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{x.p.name}</span>
                    <span className="num block text-[12.5px] text-muted" dir="ltr">{x.p.phones[0] ?? "—"}</span>
                  </span>
                  <Badge tone="brass" size="sm">{L("موظف", "Staff")}</Badge>
                </button>
              </li>
            ))}
          </ul>
        ) : staffQ != null && !staffNow ? <p className="text-[13px] text-muted">{L("مفيش موظف بالاسم ده مسموح له يشتري على حسابه", "No staff member by that name can buy on account")}</p> : null}
        {matches.length && staffQ == null ? (
          <ul className="grid gap-1.5" aria-label={L("عملاء", "Customers")}>
            {matches.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => choose(c)} className={cn("flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-start", picked?.id === c.id ? "border-primary bg-primary-soft" : "border-line hover:bg-surface-2")}>
                  <UserRound className="size-4 text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{c.name || "—"}</span>
                    <span className="num block text-[12.5px] text-muted" dir="ltr">
                      {c.phone}
                    </span>
                  </span>
                  {c.tags.includes("vip") ? <Badge tone="brass" size="sm">VIP</Badge> : null}
                  <span className="text-[12px] text-muted">
                    {c.visits} {L("زيارة", "visits")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : digits.length >= 10 && !exact ? (
          <p className="flex items-center gap-2 text-[13.5px] text-muted">
            <UserPlus className="size-4" /> {L("عميل جديد — هيتسجل مع الطلب", "New customer — saved with the order")}
          </p>
        ) : null}
        {kind === "delivery" ? (
          <>
            {saved?.addresses.length ? (
              <div className="grid gap-1.5">
                <span className="text-[13px] font-semibold text-ink-2">{L("عناوين الزبون", "Saved addresses")}</span>
                <div className="flex flex-wrap gap-1.5">
                  {saved.addresses.map((a, i) => (
                    <div key={`${a.address}-${i}`} className="relative max-w-full">
                      <button type="button" onClick={() => pickAddress(saved, i)} aria-pressed={addrIdx === i}
                        className={cn("max-w-full rounded-xl border py-2 pe-9 ps-3 text-start text-[13px]", addrIdx === i ? "border-primary bg-primary-soft" : "border-line hover:bg-surface-2")}>
                        <span className="block truncate font-semibold">{a.address || "—"}</span>
                        <span className="block truncate text-[12px] text-muted">{[a.area, providers.find((m) => m.id === a.providerId)?.name].filter(Boolean).join(" · ") || "—"}</span>
                      </button>
                      {/* حذف عنوان الزبون من هنا مع تأكيد (Saqr 2026-12-04) */}
                      <button type="button" aria-label={L("حذف العنوان", "Delete address")} onClick={() => setDropAddr(i)}
                        className="absolute end-1 top-1 grid size-7 place-items-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger"><Trash2 className="size-3.5" /></button>
                    </div>
                  ))}
                  <button type="button" onClick={() => pickAddress(null, -1)} aria-pressed={addrIdx === -1}
                    className={cn("inline-flex items-center gap-1.5 rounded-xl border border-dashed px-3 py-2 text-[13px] font-semibold", addrIdx === -1 ? "border-primary bg-primary-soft text-primary" : "border-line-strong text-ink-2 hover:bg-surface-2")}>
                    <Plus className="size-4" /> {L("عنوان جديد", "New address")}
                  </button>
                </div>
              </div>
            ) : null}
            <Input label={L("العنوان", "Address")} icon={<MapPin />} value={address} onChange={(e) => setAddress(e.target.value)} />
            {providers.length ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Select label={L("مقدم خدمة التوصيل", "Delivery provider")} value={provider?.id ?? ""} onChange={(e) => { setProviderId(e.target.value); setKeepFee(false); }} options={[...(providers.length > 1 && !providers.some((m) => m.isDefault) ? [{ value: "", label: L("اختار", "Pick") }] : []), ...providers.map((m) => ({ value: m.id, label: `${m.name} · ${FEE_BASIS_LABEL[m.feeBasis ?? "area"]}` }))]} />
                {basis === "distance" && provider ? (
                  <Input label={L("لوكيشن الزبون", "Customer location")} icon={<MapPin />} dir="ltr" placeholder="https://maps.google.com/?q=30.06,31.33" value={loc} onChange={(e) => setLoc(e.target.value)}
                    hint={km != null ? L(`المسافة المباشرة ${km.toFixed(1)} كم من ${branch?.name.ar ?? "الفرع"}`, `${km.toFixed(1)} km straight from the branch`) : loc && !point ? L("اللينك ده مفيهوش الإحداثيات: ابعت اللوكيشن من واتساب أو انسخ اللينك الكامل", "No coordinates in this link") : L("لينك اللوكيشن من واتساب أو جوجل ماب، أو الإحداثيات", "Location link or coordinates")} />
                ) : null}
              </div>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-3">
              {zones.length ? (
                <Select label={L("المنطقة", "Area")} value={zoneId} onChange={(e) => { setZoneId(e.target.value); setKeepFee(false); const z = zones.find((x) => x.id === e.target.value); if (z) setArea(z.name.ar); }} options={[{ value: "", label: L("اختار المنطقة", "Pick the area") }, ...zones.map((z) => ({ value: z.id, label: basis === "area" && provider ? `${z.name.ar} · ${formatMoney(z.fee, { lang })}` : z.name.ar }))]} />
              ) : (
                <Input label={L("المنطقة", "Area")} value={area} onChange={(e) => setArea(e.target.value)} />
              )}
              <Input label={L("ملاحظات للطيار", "Driver notes")} value={notes} onChange={(e) => setNotes(e.target.value)} />
              {outside ? <p className="self-end rounded-xl border border-line px-3 py-2.5 text-[13px] text-muted">{L("رسوم التوصيل خارج الفاتورة: مش بتتسجل ولا بتتطبع", "Delivery fee outside the bill")}</p> : <Input label={L("رسوم التوصيل", "Delivery fee")} icon={<Bike />} value={feeText} onChange={(e) => { setFee(e.target.value.replace(/[^\d.]/g, "")); setKeepFee(true); }} inputMode="decimal"
                hint={needs || (keepFee && auto != null && auto !== major(Number(fee || 0)) ? L(`${addrIdx >= 0 ? "آخر رسوم للعنوان ده" : "متعدّلة"} · ${FEE_BASIS_LABEL[basis]} ${formatMoney(auto, { lang })}`, `Kept · worked out ${formatMoney(auto, { lang })}`) : keepFee && addrIdx >= 0 ? L("آخر رسوم اتدفعت للعنوان ده", "Last fee paid for this address") : auto != null && provider ? L(`محسوبة ${FEE_BASIS_LABEL[basis]} · تقدر تعدلها`, "Worked out · you can change it") : formatMoney(major(Number(fee || 0)), { lang }))} />}
            </div>
            {drivers.length ? (
              <div className="grid gap-1.5" role="radiogroup" aria-label={L("مندوب التوصيل", "Driver")}>
                <span className="text-[13px] font-semibold text-ink-2">{L("مندوب التوصيل", "Driver")} <span className="font-normal text-muted">· {L("الطلب بيتسجل على حسابه مؤقتاً", "The order goes on his account for now")}</span></span>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" role="radio" aria-checked={!drivers.some((d) => d.id === driverId)} onClick={() => setDriverId("")}
                    className={cn("rounded-xl border px-3 py-2 text-[13px] font-semibold", !drivers.some((d) => d.id === driverId) ? "border-primary bg-primary-soft" : "border-line hover:bg-surface-2")}>{L("بعدين", "Later")}</button>
                  {drivers.map((d) => {
                    const x = driverOf(d);
                    const on = d.id === driverId;
                    return (
                      <button key={d.id} type="button" role="radio" aria-checked={on} onClick={() => setDriverId(d.id)}
                        className={cn("rounded-xl border px-3 py-2 text-start", on ? "border-primary bg-primary-soft" : "border-line hover:bg-surface-2")}>
                        <span className="block text-[14px] font-semibold">{d.name}{x.title ? <span className="ms-1.5 text-[11.5px] font-normal text-muted">{x.title}</span> : null}</span>
                        {x.phone ? <span className="num block text-[12px] text-muted" dir="ltr">{x.phone}</span> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </>
        ) : null}
        {kind === "pickup" ? (
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-ink-2">
              <Clock className="size-4" /> {L("هيستلم بعد", "Ready in")}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[10, 15, 20, 30, 45, 60, 90].map((m) => (
                <button key={m} type="button" onClick={() => setPickupIn(m)} aria-pressed={pickupIn === m} className={cn("num h-10 rounded-full border px-3.5 text-[14px] font-semibold", pickupIn === m ? "border-primary bg-primary text-primary-ink" : "border-line hover:bg-surface-2")}>
                  {m} {L("د", "min")}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      </fieldset>
      <Confirm open={dropAddr != null} onClose={() => setDropAddr(null)} onConfirm={() => void removeAddress()} loading={dropping} danger confirmLabel="حذف"
        title="حذف عنوان الزبون؟" description={saved && dropAddr != null ? `«${[saved.addresses[dropAddr]?.address, saved.addresses[dropAddr]?.area].filter(Boolean).join(" · ")}» هيتشال من عناوين ${saved.name || saved.phone}.` : undefined} />
    </Dialog>
  );
}

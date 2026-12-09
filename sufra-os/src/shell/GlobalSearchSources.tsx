/**
 * Record search for the ⌘K palette — mounted ONLY while the palette is open (no live subscriptions otherwise).
 * One source per kind: orders, menu items, customers, tables, staff, suppliers, supplier invoices. A source appears only when
 * its screen is in the person's menu (the same rule as the sidebar), so nobody finds what they cannot open.
 * Each hit carries a preview (the details pane on wide screens) and opens its screen.
 */
import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { ClipboardList, FileText, Grid3x3, Truck, User, UserRound, UtensilsCrossed } from "lucide-react";
import { useLive } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { formatMoney } from "@/lib/money";
import { searchScore } from "@/lib/search";
import { ago } from "@/lib/time";
import { usePaletteSearch, type SearchHit } from "@/ui";
import { useNav } from "./nav";

const best = (q: string, ...texts: (string | null | undefined)[]) => Math.max(0, ...texts.map((t) => (t ? searchScore(q, t) : 0)));

function usePathsAllowed() {
  const { items } = useNav();
  return useMemo(() => {
    const paths = items.flatMap((m) => [m.nav!.path, ...(m.nav!.activePaths ?? []), ...(m.nav!.members?.map((x) => x.nav!.path) ?? []), ...m.routes.map((r) => r.path.replace(/\/\*$/, ""))]);
    return (to: string) => paths.some((p) => p && p !== "/" && (to === p || to.startsWith(`${p}/`)));
  }, [items]);
}

export function GlobalSearchSources() {
  const has = usePathsAllowed();
  return (
    <>
      {has("/orders") ? <OrdersSource /> : null}
      {has("/menu") ? <MenuSource /> : null}
      {has("/customers") ? <CustomersSource /> : null}
      {has("/floor") ? <TablesSource /> : null}
      {has("/users") ? <StaffSource /> : null}
      {has("/finance/purchases") || has("/purchasing") ? <SuppliersSource /> : null}
    </>
  );
}

function OrdersSource() {
  const { L, lang } = useT();
  const nav = useNavigate();
  const orders = useLive("orders", { orderBy: [{ field: "openedAt", dir: "desc" }], limit: 400 }).data;
  const tables = useLive("tables").data;
  const label = useMemo(() => new Map(tables.map((t) => [t.id, t.label])), [tables]);
  const STATUS: Record<string, string> = { open: L("مفتوح", "Open"), sent: L("في المطبخ", "In kitchen"), ready: L("جاهز", "Ready"), served: L("اتقدّم", "Served"), closed: L("مقفول", "Closed"), void: L("ملغي", "Void") };
  const MODE: Record<string, string> = { dine_in: L("صالة", "Dine-in"), takeaway: L("تيك أواي", "Takeaway"), delivery: L("توصيل", "Delivery") };
  usePaletteSearch(
    "orders",
    {
      label: { ar: "الطلبات", en: "Orders" },
      icon: <ClipboardList />,
      search: (q) => {
        const n = q.replace(/[#٠-٩]/g, (d) => (d === "#" ? "" : String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))).trim();
        const out: SearchHit[] = [];
        for (const o of orders) {
          const tbl = o.tableIds.map((t) => label.get(t)).filter(Boolean).join("+");
          const s = String(o.number) === n ? 100 : best(q, String(o.number), tbl, o.delivery?.address, o.delivery?.area, o.note, o.externalRef);
          if (s <= 0) continue;
          out.push({
            id: o.id,
            score: s,
            title: `${L("طلب", "Order")} #${o.number}`,
            subtitle: [MODE[o.mode] ?? o.mode, tbl && `${L("ترابيزة", "Table")} ${tbl}`, ago(o.openedAt, lang)].filter(Boolean).join(" · "),
            icon: <ClipboardList />,
            badge: { label: STATUS[o.status] ?? o.status, tone: o.status === "closed" ? "ok" : o.status === "void" ? "danger" : o.status === "ready" ? "info" : "brass" },
            preview: {
              fields: [
                { label: L("النوع", "Mode"), value: MODE[o.mode] ?? o.mode },
                ...(tbl ? [{ label: L("الترابيزة", "Table"), value: tbl }] : []),
                { label: L("الأفراد", "Guests"), value: o.guests },
                ...(o.delivery ? [{ label: L("العنوان", "Address"), value: [o.delivery.area, o.delivery.address].filter(Boolean).join(" — ") }] : []),
                ...(o.deliveryFee ? [{ label: L("التوصيل", "Delivery fee"), value: formatMoney(o.deliveryFee, { lang }) }] : []),
                { label: L("اتفتح", "Opened"), value: ago(o.openedAt, lang) },
              ],
              note: o.note || undefined,
            },
            perform: () => nav(`/orders?q=${o.number}`),
          });
          if (out.length > 60) break;
        }
        return out;
      },
    },
    [orders, label, lang],
  );
  return null;
}

function MenuSource() {
  const { L, lang, loc } = useT();
  const nav = useNavigate();
  const items = useLive("menuItems").data;
  const cats = useLive("menuCategories").data;
  const cat = useMemo(() => new Map(cats.map((c) => [c.id, c])), [cats]);
  usePaletteSearch(
    "menu",
    {
      label: { ar: "المنيو", en: "Menu" },
      icon: <UtensilsCrossed />,
      search: (q) =>
        items
          .map((m) => ({ m, s: best(q, m.name.ar, m.name.en, m.sku, m.description?.ar) }))
          .filter((x) => x.s > 0)
          .slice(0, 60)
          .map(({ m, s }) => ({
            id: m.id,
            score: s,
            title: loc(m.name),
            subtitle: [cat.get(m.categoryId) ? loc(cat.get(m.categoryId)!.name) : "", formatMoney(m.price, { lang })].filter(Boolean).join(" · "),
            icon: <UtensilsCrossed />,
            badge: m.available && m.active ? undefined : { label: L("مش متاح", "Unavailable"), tone: "warn" as const },
            preview: {
              heading: loc(m.name),
              fields: [
                { label: L("السعر", "Price"), value: formatMoney(m.price, { lang }) },
                ...(m.cost != null ? [{ label: L("التكلفة", "Cost"), value: formatMoney(m.cost, { lang }) }] : []),
                { label: L("القسم", "Category"), value: cat.get(m.categoryId) ? loc(cat.get(m.categoryId)!.name) : "—" },
                ...(m.sku ? [{ label: L("الكود", "Code"), value: m.sku }] : []),
                { label: L("وقت التحضير", "Prep"), value: `${m.prepMinutes} ${L("د", "min")}` },
              ],
              note: loc(m.description) || undefined,
            },
            perform: () => nav(`/menu?q=${encodeURIComponent(loc(m.name))}`),
          })),
    },
    [items, cat, lang],
  );
  return null;
}

function CustomersSource() {
  const { L, lang } = useT();
  const nav = useNavigate();
  const rows = useLive("customers").data;
  usePaletteSearch(
    "customers",
    {
      label: { ar: "الزباين", en: "Customers" },
      icon: <UserRound />,
      search: (q) =>
        rows
          .filter((c) => !c.mergedInto)
          .map((c) => ({ c, s: best(q, c.name, c.phone, c.email, c.tags.join(" ")) }))
          .filter((x) => x.s > 0)
          .slice(0, 60)
          .map(({ c, s }) => ({
            id: c.id,
            score: s,
            title: c.name,
            subtitle: `${c.phone}${c.lastVisitAt ? ` · ${ago(c.lastVisitAt, lang)}` : ""}`,
            icon: <UserRound />,
            preview: {
              fields: [
                { label: L("الموبايل", "Phone"), value: <span className="num" dir="ltr">{c.phone}</span> },
                { label: L("الزيارات", "Visits"), value: c.visits },
                { label: L("إجمالي الصرف", "Total spent"), value: formatMoney(c.totalSpent, { lang, whole: true }) },
                { label: L("النقاط", "Points"), value: c.loyaltyPoints },
                ...(c.tags.length ? [{ label: L("وسوم", "Tags"), value: c.tags.join("، ") }] : []),
              ],
              note: c.notes || c.allergies || undefined,
            },
            perform: () => nav(`/customers/${c.id}`),
          })),
    },
    [rows, lang],
  );
  return null;
}

function TablesSource() {
  const { L } = useT();
  const nav = useNavigate();
  const rows = useLive("tables").data;
  const STATUS: Record<string, string> = { free: L("فاضية", "Free"), seated: L("قاعدين", "Seated"), ordered: L("طلبوا", "Ordered"), bill: L("طالبين الحساب", "Bill"), reserved: L("محجوزة", "Reserved"), dirty: L("محتاجة تنضيف", "Needs cleaning"), blocked: L("مقفولة", "Blocked") };
  usePaletteSearch(
    "tables",
    {
      label: { ar: "الترابيزات", en: "Tables" },
      icon: <Grid3x3 />,
      search: (q) =>
        rows
          .filter((t) => t.active)
          .map((t) => ({ t, s: String(t.label) === q.trim() ? 100 : best(q, t.label, t.code, `ترابيزة ${t.label}`, `table ${t.label}`) }))
          .filter((x) => x.s > 0)
          .slice(0, 30)
          .map(({ t, s }) => ({
            id: t.id,
            score: s,
            title: `${L("ترابيزة", "Table")} ${t.label}`,
            subtitle: STATUS[t.status] ?? t.status,
            icon: <Grid3x3 />,
            badge: { label: STATUS[t.status] ?? t.status, tone: t.status === "free" ? "ok" : t.status === "seated" || t.status === "ordered" || t.status === "bill" ? "brass" : t.status === "reserved" ? "info" : "neutral" },
            preview: { fields: [{ label: L("الكود", "Code"), value: t.code }, { label: L("الكراسي", "Seats"), value: t.seatsOverride ?? "—" }, { label: L("الحالة", "Status"), value: STATUS[t.status] ?? t.status }] },
            perform: () => nav("/floor"),
          })),
    },
    [rows],
  );
  return null;
}

function StaffSource() {
  const { L } = useT();
  const nav = useNavigate();
  const rows = useLive("memberships").data;
  usePaletteSearch(
    "staff",
    {
      label: { ar: "الموظفين", en: "Staff" },
      icon: <User />,
      search: (q) =>
        rows
          .map((m) => ({ m, s: best(q, m.name, m.phone, m.email, m.role) }))
          .filter((x) => x.s > 0)
          .slice(0, 30)
          .map(({ m, s }) => ({
            id: m.id,
            score: s,
            title: m.name,
            subtitle: m.role,
            icon: <User />,
            badge: m.active ? undefined : { label: L("موقوف", "Inactive"), tone: "neutral" as const },
            preview: { fields: [{ label: L("الدور", "Role"), value: m.role }, ...(m.phone ? [{ label: L("الموبايل", "Phone"), value: <span className="num" dir="ltr">{m.phone}</span> }] : []), { label: L("رقم سري", "PIN"), value: m.hasPin ? "✓" : "—" }] },
            perform: () => nav("/users"),
          })),
    },
    [rows],
  );
  return null;
}

function SuppliersSource() {
  const { L, lang, loc } = useT();
  const nav = useNavigate();
  const suppliers = useLive("suppliers").data;
  const invoices = useLive("supplierInvoices", { orderBy: [{ field: "date", dir: "desc" }], limit: 300 }).data;
  const name = useMemo(() => new Map(suppliers.map((s) => [s.id, loc(s.name)])), [suppliers, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  usePaletteSearch(
    "suppliers",
    {
      label: { ar: "الموردين", en: "Suppliers" },
      icon: <Truck />,
      search: (q) =>
        suppliers
          .map((s) => ({ s, sc: best(q, s.name.ar, s.name.en, s.contactName, s.phone, s.taxId) }))
          .filter((x) => x.sc > 0)
          .slice(0, 30)
          .map(({ s, sc }) => ({
            id: s.id,
            score: sc,
            title: loc(s.name),
            subtitle: [s.contactName, s.phone].filter(Boolean).join(" · "),
            icon: <Truck />,
            preview: { fields: [{ label: L("المسؤول", "Contact"), value: s.contactName || "—" }, { label: L("الموبايل", "Phone"), value: <span className="num" dir="ltr">{s.phone}</span> }, { label: L("أجل السداد", "Terms"), value: `${s.termsDays} ${L("يوم", "days")}` }, { label: L("أقل طلب", "Min order"), value: formatMoney(s.minOrder, { lang, whole: true }) }], note: s.note || undefined },
            perform: () => nav("/finance/purchases"),
          })),
    },
    [suppliers, lang],
  );
  usePaletteSearch(
    "invoices",
    {
      label: { ar: "فواتير الموردين", en: "Supplier invoices" },
      icon: <FileText />,
      search: (q) =>
        invoices
          .map((v) => ({ v, sc: best(q, v.number, name.get(v.supplierId)) }))
          .filter((x) => x.sc > 0)
          .slice(0, 30)
          .map(({ v, sc }) => ({
            id: v.id,
            score: sc,
            title: `${L("فاتورة", "Invoice")} ${v.number}`,
            subtitle: `${name.get(v.supplierId) ?? ""} · ${v.date}`,
            icon: <FileText />,
            badge: { label: v.status === "paid" ? L("مدفوعة", "Paid") : v.status === "partial" ? L("جزئي", "Partial") : L("مفتوحة", "Open"), tone: v.status === "paid" ? "ok" : v.status === "partial" ? "warn" : "danger" },
            preview: { fields: [{ label: L("المورد", "Supplier"), value: name.get(v.supplierId) ?? "—" }, { label: L("التاريخ", "Date"), value: v.date }, { label: L("الاستحقاق", "Due"), value: v.dueDate }, { label: L("الإجمالي", "Total"), value: formatMoney(v.total, { lang }) }, { label: L("المدفوع", "Paid"), value: formatMoney(v.paid, { lang }) }] },
            perform: () => nav("/finance/purchases"),
          })),
    },
    [invoices, name, lang],
  );
  return null;
}

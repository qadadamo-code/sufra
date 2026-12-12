/**
 * The register: menu on one side, the current check on the other (bottom sheet on phones).
 * Keyboard: S search · N new · K send · H hold · P pay · D discount · X split · T transfer · O open checks.
 */
import { useBoxCashWarn } from "./safeMoves";
import { channelFor, channelsOf, modeOf, onInBranch, soldOn, taxFor, type SalesChannelDef, priced, channelPrice } from "@/data/channels";
import { DayCloseLock } from "./components/DayCloseParts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { onSchedule, scheduleLabel } from "@/modules/menu/rules";
import { Link, useSearchParams } from "react-router-dom";
import { motion } from "motion/react";
import { Award, StickyNote, ArrowLeftRight, BellRing, Bike, Building2, ChefHat, ClipboardList, Hash, LayoutGrid, Maximize2, Minimize2, Minus, Plus, ReceiptText, RotateCcw, Shuffle, UserRound, Users, Wallet } from "lucide-react";
import { useApproval } from "@/auth/approval";
import { useSession } from "@/auth/session";
import { useDb, useLive, useRepo, useRow } from "@/data/hooks";
import { priceItems } from "@/data/pricing";
import { ACTIVE_ORDER, activeOrderFor, recomputeCheck } from "@/data/ops";
import type { Check, DeliveryInfo, Discount, MenuItem, Order, OrderItem, OrderMode, Payment, Receipt, StaffRequest } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney, major, type Units } from "@/lib/money";
import { saveRaw } from "@/lib/storage";
import type { ReceiptModel } from "@/lib/receipt";
import { AnimatedMoney, Badge, Button, Dialog, Input, useCommands, useHotkeys, useIsMobile, useToast } from "@/ui";
import { MenuPanel } from "./components/MenuPanel";
import { ModifierSheet, type ModifierChoice } from "./components/ModifierSheet";
import { OrderNoteDialog } from "./components/OrderNoteDialog";
import { LoyaltyDialog } from "./components/LoyaltyDialog";
import { LOYALTY_REASON, attachOf, burnDiscount, loyaltyChannel, loyaltyLines, refundBp, toCheckLoyalty, type LoyaltyAttach } from "./loyaltyTill";
import { posCommit, posReverse } from "@/modules/loyalty/posBridge";
import { growthStore } from "@/modules/loyalty/store";
import { useProfile } from "@/modules/onboarding/useProfile";
import { notesFor } from "@/modules/onboarding/profile";
import { incompleteLines, missingGroups } from "./requiredOptions";
import { TicketPanel } from "./components/TicketPanel";
import { LineSheet, WasteChoice } from "./components/LineSheet";
import { useFame } from "@/modules/menu/useFame";
import { DiscountDialog } from "./components/DiscountDialog";
import { SplitDialog } from "./components/SplitDialog";
import { TablePicker } from "./components/TablePicker";
import { CustomerDialog, type CustomerResult } from "./components/CustomerDialog";
import { isStaffDiscount, STAFF_REASON, StaffPayDialog } from "./components/StaffPayDialog";
import { hasPhone, mealLeft, profileOf, staffPrice } from "@/modules/cc/staffbuy/model";
import { recordStaffMeal, usedOf } from "@/modules/cc/staffbuy/ops";
import { lineUnitPrice } from "@/data/pricing";
import { PaymentDialog, type TenderInput } from "./components/PaymentDialog";
import { OpenPriceDialog } from "./components/OpenPriceDialog";
import { ReceiptDialog, useReceiptPrint } from "./components/ReceiptDialog";
import { KitchenPrintAlerts, useKitchenPrintIssues } from "@/modules/cc/print/issues";
import { PrintStatusChip } from "@/modules/cc/print/status";
import { resetZoom, setWide, stepZoom, usePosWide, usePosZoom } from "@/shell/posView";
import { useMay } from "@/modules/cc/useAccess";
import { BuyerDialog } from "@/modules/settings/zatca/BuyerDialog";
import { OpenChecksDialog, TransferDialog, useCheckRows } from "./components/Checks";
import { ClosedChecksDialog } from "./components/ClosedChecks";
import { KitchenStrip } from "./components/KitchenStrip";
import { DeliveryBoard } from "./components/DeliveryBoard";
import { ShiftBranch } from "./components/ShiftBranch";
import { OpenShiftDialog } from "./components/OpenShiftDialog";
import { Stepper } from "./components/bits";
import { discountPct, lineDiscountUnits } from "./math";
import { addLine, changeChannel, cancelSentTicket, discardTicket, kitchenEstimate, loadTicket, mergeChecks, moveCheckToTable, moveItems, openTicket, sendToKitchen, resendToKitchen, setBillDiscount, setLineDiscount, setLineQty, replaceLine, setTicketMeta, splitIntoChecks, updateLine, voidLine, type TicketDraft } from "./ops";
import { creditProblem, owedBy } from "@/modules/cc/finance/customerCredit";
import { closeCheck, paidAfterTake, refundOpenPayment, refundSale, takePayment, voidPayment } from "./sale";
import { EditPayDialog, RefundBillDialog, type MethodOpt } from "./components/ClosedBillActions";
import { PromoDialog } from "@/modules/marketing/pos/PromoDialog";
import { redeemGiftCard, refundGiftCard } from "@/modules/marketing/ops";
import { useThisDevice } from "@/modules/cc/devices/model";
import { useMenu, useReceiptSourceBuilder, useSettings, useShift, useStaffNames } from "./usePos";
import { useBranchStock } from "./stockInfo";
import { printOf } from "../cc/print/setup";
import { openCashDrawer } from "./drawer";
import { opensDrawer, payMethodsOf } from "@/modules/cc/finance/payMethods";
import { useShiftOwner } from "./shiftOwner";
import { collectMode, DRIVER, feeSplit, methodsOf, shareOf, takenAtTill } from "@/modules/cc/finance/delivery";
import { memberCan } from "@/modules/cc/perms";
import { listsOf } from "@/modules/cc/lib";
import { modsAtLevel } from "@/modules/cc/menu/sideOptions";
import { busyPagers, cashierPicksTable, hallOf, needsPager, pickupUrl } from "@/modules/cc/hall/setup";
import { PagerDialog } from "./components/PagerDialog";
import { EDIT_REASON } from "@/modules/cc/print/alerts";
import { workDayStart } from "@/lib/workDay";

const ACTIVE_KEY = "sufra-os.pos.active";
type Kind = "dine_in" | "takeaway" | "pickup" | "delivery";
/** an app order needs its order code: an aggregator channel (unless switched off), or a delivery channel marked to ask */
const needsCode = (c: SalesChannelDef) => (c.kind === "aggregator" ? c.askCode !== false : !!c.askCode);
const NEW_DRAFT = (kind: Kind = "dine_in"): TicketDraft => ({ mode: kind === "pickup" ? "takeaway" : kind, pickup: kind === "pickup", tableIds: [], guests: kind === "dine_in" ? 2 : 1, customerId: null, deliveryFee: 0, delivery: null, pickupAt: null });

export default function Register() {
  const { L, loc, lang } = useT();
  const db = useDb();
  const may = useMay();
  const printReceipt = useReceiptPrint();
  // طلبيات المطبخ اللي ما اتطبعتش: تنبيه للكاشير وإعادة طباعة
  const kitchenIssues = useKitchenPrintIssues();
  // عرض كامل وتكبير/تصغير الشاشة على الجهاز ده
  const wide = usePosWide();
  const zoom = usePosZoom();
  const approve = useApproval();
  const { toast } = useToast();
  const session = useSession();
  const [buyerOpen, setBuyerOpen] = useState(false); // KSA B2B buyer (ZATCA standard invoice)
  const isMobile = useIsMobile();
  const menu = useMenu();
  const settings = useSettings();
  const { device, shift } = useShift();
  // تنبيه «رحّل للخزينة» لما الكاش يعدي حد اعدادات الجهاز
  const cashWarn = useBoxCashWarn(shift, device);
  // مساعد إدخال طلبات: بيدخل الطلبات ويبعتها للمطبخ بس، من غير دفع ولا وردية ولا فواتير
  const thisDev = useThisDevice();
  // كابتن الأوردر: زي مساعد الإدخال، بس طلبات الصالة بس ومن غير فواتير مغلقة ولا توصيل
  const captain = thisDev.active && thisDev.data?.deviceKind === "captain";
  const entryOnly = thisDev.active && (thisDev.data?.deviceKind === "entry" || captain);
  const owner = useShiftOwner(shift);
  const searchRef = useRef<HTMLInputElement>(null);

  // the cashier opens empty, with no order picked; tapping an item starts a new order
  const [activeId, setActiveIdState] = useState<string | null>(null);
  const setActiveId = useCallback((id: string | null) => {
    saveRaw(ACTIVE_KEY, id);
    setActiveIdState(id);
  }, []);
  const [draft, setDraft] = useState<TicketDraft>(NEW_DRAFT());
  const [busy, setBusy] = useState(false);

  /* ── live data ── */
  const allOpenChecks = useLive("checks", { where: { status: ["open", "bill_requested"] }, orderBy: [{ field: "openedAt" }] }).data;
  const openOrdersQ = useLive("orders", { where: { checkId: allOpenChecks.map((c) => c.id) } }, { enabled: allOpenChecks.length > 0 });
  const openOrders = openOrdersQ.data;
  const openItemsQ = useLive("orderItems", { where: { orderId: openOrders.map((o) => o.id) } }, { enabled: openOrders.length > 0 });
  const openItems = openItemsQ.data;
  const openChecks = allOpenChecks;
  // الطلب الفاضي = ملغي, the safe way: the database voids only checks that have no line at all,
  // no payment and are older than 3 minutes, so lines still loading on this screen can't matter (order 12 lesson)
  const voidRepo = useRepo();
  const voidBranch = session.branchId;
  useEffect(() => {
    const c = (voidRepo as unknown as { client?: { rpc(fn: string, a: object): PromiseLike<unknown> } }).client;
    if (voidRepo.kind === "local" || !c || !voidBranch) return;
    const sweep = () => void Promise.resolve(c.rpc("void_empty_checks", { p_branch: voidBranch })).catch(() => undefined);
    const t0 = setTimeout(sweep, 20_000);
    const t = setInterval(sweep, 60_000);
    return () => (clearTimeout(t0), clearInterval(t));
  }, [voidRepo, voidBranch]);
  // فتح الطلب على طول: an open check shows from the open lists already loaded while its own rows load
  const checkQ = useRow("checks", activeId);
  // الفاتورة اللي شغال عليها ما تختفيش: when its own read comes back empty (a read taken just before a
  // save on this screen), the open lists, which always hold it while it is open, stand in for it
  // the read of the bill picked before can still answer for a moment after a new pick: never take it for the new one
  //
  const ownCheck = checkQ.data && checkQ.data.id === activeId ? checkQ.data : null;
  const check = ownCheck ?? (activeId ? openChecks.find((c) => c.id === activeId) ?? null : null);
  const ordersQ = useLive("orders", { where: { checkId: activeId ?? "-" }, orderBy: [{ field: "openedAt" }] }, { enabled: !!activeId });
  const ownOrders = activeId ? ordersQ.data.filter((o) => o.checkId === activeId) : [];
  const orders = activeId && !ownOrders.length ? openOrders.filter((o) => o.checkId === activeId).sort((a, b) => a.openedAt.localeCompare(b.openedAt)) : ownOrders;
  const itemsQ = useLive("orderItems", { where: { orderId: orders.map((o) => o.id) }, orderBy: [{ field: "createdAt" }] }, { enabled: orders.length > 0 });
  const itemsLive = !itemsQ.data.length ? openItems.filter((i) => orders.some((o) => o.id === i.orderId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : itemsQ.data;
  const items = orders.length ? itemsLive.filter((i) => orders.some((o) => o.id === i.orderId)) : [];
  const paymentsLive = useLive("payments", { where: { checkId: activeId ?? "-" }, orderBy: [{ field: "createdAt" }] }, { enabled: !!activeId }).data;
  const payments = activeId ? paymentsLive.filter((p) => p.checkId === activeId) : [];
  const tables = useLive("tables", { where: { active: true }, orderBy: [{ field: "label" }] }).data;
  const zones = useLive("zones", { orderBy: [{ field: "sort" }] }).data;
  // only the customers on the open checks and the current order are loaded (not the whole customer list)
  const custIds = [...new Set([...openChecks.map((c) => c.customerId), ...openOrders.map((o) => o.customerId), draft.customerId].filter((x): x is string => !!x))].sort();
  const customers = useLive("customers", { where: { id: custIds.length ? custIds : ["-"] } }, { enabled: custIds.length > 0 }).data;
  const receiptSrc = useReceiptSourceBuilder(customers);
  const staffNames = useStaffNames();
  const openDeliveryOrders = openOrders.filter((o) => o.mode === "delivery" && (!session.branchId || o.branchId === session.branchId));
  const openDeliveries = openDeliveryOrders.length;
  // طلبات التوصيل: إجمالي التحصيل للفواتير المفتوحة بعد خصم نصيب مقدم الخدمة من الرسوم
  const finSettings = useLive("finSettings").data[0];
  const deliveryCollect = useMemo(() => {
    const methods = methodsOf((finSettings?.data ?? {}) as never);
    const seen = new Set<string>();
    let sum = 0;
    for (const o of openDeliveryOrders) {
      const c = o.checkId ? openChecks.find((x) => x.id === o.checkId) : null;
      if (!c || seen.has(c.id)) continue;
      seen.add(c.id);
      sum += Math.max(0, c.total - (c.paid ?? 0));
      const m = methods.find((x) => x.id === o.delivery?.providerId);
      if (m && o.deliveryFee) sum -= takenAtTill(m, o.deliveryFee);
    }
    return Math.max(0, sum);
  }, [openDeliveryOrders, openChecks, finSettings]); // eslint-disable-line react-hooks/exhaustive-deps
  const allRows = useCheckRows(openChecks, openOrders, openItems, tables, customers, (id) => (id ? staffNames.get(id)?.name ?? "" : ""));
  const rows = useMemo(() => (captain ? allRows.filter((x) => x.order?.mode === "dine_in") : allRows), [allRows, captain]);
  // a sales-channel button opens only that channel's open invoices
  const [chFilter, setChFilter] = useState<string | null>(null);

  const order = orders[0] ?? null;
  const live = check && (check.status === "open" || check.status === "bill_requested");
  const kind: Kind = check ? (order?.pickupAt ? "pickup" : (order?.mode ?? "dine_in")) : draft.pickup ? "pickup" : draft.mode;
  const tableIds = check ? check.tableIds : draft.tableIds;
  const tableLabel = tableIds.map((id) => tables.find((t) => t.id === id)?.label ?? "?").join(" + ");
  const customer = customers.find((c) => c.id === (check?.customerId ?? draft.customerId)) ?? null;
  // الزبون موظف (رقمه في ملف موظف مسموح له يشتري على حسابه): 
  const staffProfiles = useLive("staffRequests", { where: { kind: "profile", status: "active" } }).data;
  const buyer = useMemo(() => {
    if (!customer?.phone) return null;
    const r = staffProfiles.find((x) => x.memberId && hasPhone(profileOf(x), customer.phone));
    return r ? { memberId: r.memberId!, profile: profileOf(r) } : null;
  }, [customer?.phone, staffProfiles]);
  const guests = check?.guests ?? draft.guests;
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) if (i.status !== "void") m.set(i.itemId, (m.get(i.itemId) ?? 0) + i.qty);
    return m;
  }, [items]);

  /* ── dialogs ── */
  const [modItem, setModItem] = useState<MenuItem | null>(null);
  const { fame, notes: quickNotes } = useFame();
  // ملف المطعم: ملاحظات كل فئة + العامة + الأكتر كتابة، وملاحظة الطلب كله
  const profile = useProfile();
  const [noteOpen, setNoteOpen] = useState(false);
  // الولاء على الكاشير (posBridge): العضو المربوط بالشيك واللي هيتستبدل، والنقط بتتسجل لما الفاتورة تتدفع
  const [loyOpen, setLoyOpen] = useState(false);
  const [lineItem, setLineItem] = useState<OrderItem | null>(null);
  const [lineTab, setLineTab] = useState<"edit" | "discount" | "void">("edit");
  // a line reopened in the options sheet to change its size, extras or notes
  const [editLine, setEditLine] = useState<OrderItem | null>(null);
  const [dlg, setDlg] = useState<null | "table" | "customer" | "discount" | "split" | "pay" | "checks" | "transfer" | "merge" | "moveTable" | "itemsToTable" | "guests" | "shift" | "ticket" | "promo" | "code" | "channel" | "cancel" | "discard" | "closed" | "deliveries" | "pager" | "staffPay">(null);
  const [chOpen, setChOpen] = useState(false);
  /** تطبيق توصيل: the channel waiting for the app's order code before the order starts */
  const [aggCh, setAggCh] = useState<SalesChannelDef | null>(null);
  const [aggRef, setAggRef] = useState("");
  const [codeVal, setCodeVal] = useState("");
  const drivers = useLive("finDocs", { where: { kind: DRIVER } }).data;
  // شاشة الدفع: رسوم التوصيل لصالح مين ونصيبه
  const payDelivery = useMemo(() => {
    const o = check ? orders.find((x) => x.mode === "delivery" && x.delivery?.providerId) : null;
    const m = o ? methodsOf((finSettings?.data ?? {}) as never).find((x) => x.id === o.delivery?.providerId) : null;
    if (!o || !m) return null;
    const { party } = feeSplit(m, o.deliveryFee);
    const drv = o.driverId ? drivers.find((d) => d.id === o.driverId)?.name ?? "" : "";
    return { fee: o.deliveryFee as Units, party: party as Units, pct: shareOf(m), to: m.beneficiary, mode: collectMode(m), who: m.beneficiary === "company" ? m.company.trim() || m.name : drv, provider: m.name };
  }, [check, orders, finSettings, drivers]);
  const [shares, setShares] = useState<{ amounts: Units[]; labels: string[] } | null>(null);
  const [closedDel, setClosedDel] = useState<{ customerId: string | null; delivery: DeliveryInfo | null; deliveryFee: number; pickupAt: null; driverId: string | null; channelName: string | null } | null>(null);
  const [closedDelOpen, setClosedDelOpen] = useState(false);
  const [receipt, setReceipt] = useState<{ model: ReceiptModel; etaError: string | null; title?: string } | null>(null);
  const pendingItem = useRef<{ item: MenuItem; choice: ModifierChoice | null } | null>(null);
  const pendingMoves = useRef<{ itemId: string; qty: number }[]>([]);
  const afterShift = useRef<(() => void) | null>(null);

  // deep link from the floor / orders: /pos?table=<tableId>&check=<checkId>
  const [params, setParams] = useSearchParams();
  const pTable = params.get("table");
  const pCheck = params.get("check");
  useEffect(() => {
    if (!pTable && !pCheck) return;
    let cancelled = false;
    (async () => {
      let target = pCheck ? await db.get("checks", pCheck) : null;
      if (target && target.status !== "open" && target.status !== "bill_requested") target = null;
      if (!target && pTable) {
        const [c] = await db.list("checks", { where: { status: ["open", "bill_requested"] }, contains: { tableIds: pTable }, orderBy: [{ field: "openedAt", dir: "desc" }] });
        target = c ?? null;
      }
      if (cancelled) return;
      setShares(null);
      setDlg(null);
      if (target) setActiveId(target.id);
      else if (pTable) {
        setActiveId(null);
        setDraft({ ...NEW_DRAFT("dine_in"), tableIds: [pTable] });
      }
      setParams({}, { replace: true });
    })();
    return () => {
      cancelled = true;
    };
  }, [pTable, pCheck]); // eslint-disable-line react-hooks/exhaustive-deps

  // a check closed or voided elsewhere (another tablet, the waiter app) leaves the register
  useEffect(() => {
    // the next order asks for its channel again: the old draft kept the closed order's channel
    if (activeId && check && !live && !receipt && dlg !== "pay") (setActiveId(null), setDraft(NEW_DRAFT(kind)));
  }, [activeId, check, live, receipt, dlg, setActiveId]);
  useEffect(() => {
    if (activeId && !check) {
      const t = setTimeout(() => db.get("checks", activeId).then((c) => !c && setActiveId(null)), 800);
      return () => clearTimeout(t);
    }
  }, [activeId, check, db, setActiveId]);

  // a check whose lines are all gone but still shows a total (the old 440 on an empty ticket) works its total out again
  const healed = useRef<string | null>(null);
  useEffect(() => {
    if (!check || !live || itemsQ.loading || items.length || !check.total || healed.current === check.id) return;
    healed.current = check.id;
    void recomputeCheck(db, check.id);
  }, [check, live, itemsQ.loading, items.length, db]);

  const fail = (e: unknown) => toast({ title: L("حصلت مشكلة", "Something went wrong"), description: String((e as Error)?.message ?? e), tone: "error" });
  const run = async <T,>(fn: () => Promise<T>) => {
    setBusy(true);
    try {
      return await fn();
    } catch (e) {
      fail(e);
      return undefined;
    } finally {
      setBusy(false);
    }
  };

  /** Clears the register for the next order; `prompt` asks for the table / customer right away (explicit "New"). */
  const newTicket = (k: Kind = kind, prompt = false) => {
    setActiveId(null);
    setDraft(NEW_DRAFT(k));
    setShares(null);
    if (!prompt) return;
    if (k === "dine_in" && cashierPicksTable(hall)) setDlg("table");
  };

  /** "طلب جديد": the cashier picks the sales channel first; the previous order's table, customer and lines are cleared. */
  const visibleChannels = channelsOf(settings).filter((c) => c.visible && onInBranch(c, session.branchId) && (!captain || c.kind === "dine_in"));
  const startChannel = (c: SalesChannelDef, ref?: string) => {
    setChOpen(false);
    // an aggregator order needs the app's order code first
    if (needsCode(c) && !ref) {
      setAggRef("");
      setAggCh(c);
      return;
    }
    setAggCh(null);
    setActiveId(null);
    setShares(null);
    const d: TicketDraft = { ...NEW_DRAFT(modeOf(c.kind)), channelId: c.id, ...(c.kind === "aggregator" ? { source: "aggregator" as const, externalRef: ref ?? null } : ref ? { externalRef: ref } : {}) };
    setDraft(d);
    // نظام الصالة: the cashier picks the table only in خدمة كاملة
    if (c.kind === "dine_in" && cashierPicksTable(hall)) setDlg("table");
    // الخدمة الذاتية: a new dine-in order asks the pager number right away
    else if (c.kind === "dine_in" && pagerOn) {
      pagerDraft.current = d;
      afterPager.current = "draft";
      setDlg("pager");
    }
    // delivery: the customer and driver are asked after the items, before the kitchen
    // the item tapped before the order type was picked goes into the new order
    else void openWithPending(d);
  };
  /** opens the order from a draft and adds the item waiting for it (tapped before the order type, table or customer was set) */
  const openWithPending = async (d: TicketDraft) => {
    const p = pendingItem.current;
    pendingItem.current = null;
    if (!p) return;
    const t = await run(() => openTicket(db, d));
    if (!t) return;
    setActiveId(t.check.id);
    const mods = p.choice?.modifiers ?? channelMods.filter((m) => p.item.modifierGroupIds.includes(m.groupId) && m.isDefault && m.available);
    await run(() => addLine(db, { orderId: t.order.id, checkId: t.check.id, items: [], tableId: d.tableIds[0] ?? null }, { item: p.item, modifiers: mods, qty: p.choice?.qty ?? 1, notes: p.choice?.notes ?? "", seat: p.choice?.seat ?? null, course: p.choice?.course ?? 1 }, menu.cats, menu.items));
  };
  const openByChannel = useMemo(() => {
    const n = new Map<string, number>();
    for (const c of openChecks) {
      const o = openOrders.find((x) => x.checkId === c.id);
      const ch = o ? channelFor(settings, o) : null;
      if (ch) n.set(ch.id, (n.get(ch.id) ?? 0) + 1);
    }
    // every sales channel of this branch keeps its own button, with its open count (0 = none); a channel that's off here still shows while it has open orders
    return channelsOf(settings).filter((c) => n.get(c.id) || visibleChannels.some((v) => v.id === c.id)).map((c) => ({ c, n: n.get(c.id) ?? 0 }));
  }, [openChecks, openOrders, settings, visibleChannels]);
  const askChannel = () => (visibleChannels.length === 1 ? startChannel(visibleChannels[0]) : visibleChannels.length ? setChOpen(true) : newTicket(kind, true));
  const channel = check ? channelFor(settings, order) : channelsOf(settings).find((c) => c.id === draft.channelId) ?? channelFor(settings, { mode: draft.mode, channelId: null });
  /** the menu of the channel: items switched off for it are gone, and each shows the channel's price */
  const channelItems = useMemo(() => {
    // كل فرع له منيو خاص بيه: items switched off for this branch are gone too
    const br = session.branchId;
    return menu.items.filter((i) => soldOn(i, channel) && !(br && (i.offBranches ?? []).includes(br))).map((i) => (!priced(channel) ? i : { ...i, price: channelPrice(i, channel), discount: 0 as Units }));
  }, [menu.items, channel, session.branchId]);
  const orderRef = check ? order?.externalRef : draft.externalRef;

  // ضغطتين ورا بعض بسرعة: التانية بتستنى الفاتورة اللي الأولى بتفتحها بدل ما تفتح فاتورة تانية
  const opening = useRef<{ p: Promise<{ checkId: string; orderId: string }>; id?: string; orderId?: string } | null>(null);
  // the slot stays until this screen holds the bill AND its order
  const orderIds = orders.map((o) => o.id).join(",");
  useEffect(() => {
    const o = opening.current;
    if (o?.id && ((check?.id === o.id && !!o.orderId && orderIds.split(",").includes(o.orderId)) || (activeId && activeId !== o.id) || !activeId)) opening.current = null;
  }, [check?.id, activeId, orderIds]);
  /** Ensures a check exists (dine-in needs a table first). */
  const ensure = async (): Promise<{ checkId: string; orderId: string } | null> => {
    if (check && live) {
      // the bill this screen is still opening: its order is on the way, never a second one
      if (opening.current?.id === check.id) return opening.current.p;
      // an order of this bill already on this screen (also one still being saved) is used as is
      const tableId = check.tableIds[0] ?? null;
      const known = orders.filter((o) => o.checkId === check.id && ACTIVE_ORDER.includes(o.status));
      const hit = (tableId ? known.find((o) => o.tableIds.includes(tableId)) : null) ?? known[known.length - 1];
      if (hit && (hit.mode !== "dine_in" || !tableId || hit.tableIds.includes(tableId))) return { checkId: check.id, orderId: hit.id };
      // takeaway / delivery / apps: one order per bill, whatever the server read says
      if (order && order.mode !== "dine_in") return { checkId: check.id, orderId: order.id };
      // the floor seats a table with an empty open order (and the waiter): lines go into that one, never a second order
      const o = await activeOrderFor(db, check, { source: "pos", mode: order?.mode ?? "dine_in", tableId, like: order });
      return { checkId: check.id, orderId: o.id };
    }
    // الكاشير بيفتح فاضي، وأول صنف بيسأل عن نوع الطلب
    if (!draft.channelId && !draft.tableIds.length && !draft.customerId && visibleChannels.length) {
      askChannel();
      return null;
    }
    if (draft.mode === "dine_in" && !draft.tableIds.length && cashierPicksTable(hall)) {
      setDlg("table");
      return null;
    }
    if (opening.current) return opening.current.p;
    const slot: { p: Promise<{ checkId: string; orderId: string }>; id?: string; orderId?: string } = {
      p: openTicket(db, draft).then(({ check: c, order: o }) => {
        slot.id = c.id;
        slot.orderId = o.id;
        setActiveId(c.id);
        return { checkId: c.id, orderId: o.id };
      }),
    };
    opening.current = slot;
    slot.p.catch(() => {
      if (opening.current === slot) opening.current = null;
    });
    return slot.p;
  };

  /* طلب خرج مع المندوب: the bill is locked once the driver picked it up; the cashier is offered a new
     delivery order with the same customer and address instead */
  const outWithDriver = !!check && (order?.deliveryStatus === "picked_up" || order?.deliveryStatus === "delivered");
  const [outAsk, setOutAsk] = useState(false);
  const [driverPay, setDriverPay] = useState<{ amount: Units; who: string; number: number | null } | null>(null);
  const blockedOut = () => (outWithDriver ? (setOutAsk(true), true) : false);
  const startAddOn = () => {
    setOutAsk(false);
    if (!order || !check) return;
    setActiveId(null);
    setShares(null);
    setDraft({ ...NEW_DRAFT("delivery"), channelId: order.channelId ?? null, customerId: check.customerId ?? null, delivery: order.delivery ?? null, deliveryFee: order.deliveryFee ?? 0, driverId: order.driverId ?? null });
  };

  const add = async (item: MenuItem, choice: ModifierChoice | null) => {
    if (blockedOut()) return;
    // kept before ensure: picking the only channel opens the order right away and takes this item
    pendingItem.current = { item, choice };
    const t = await run(ensure);
    if (!t) return;
    pendingItem.current = null;
    const mods = choice?.modifiers ?? channelMods.filter((m) => item.modifierGroupIds.includes(m.groupId) && m.isDefault && m.available);
    const current = activeId === t.checkId ? items : [];
    // أسرع: the line shows at once and the screen is not locked while it saves; send / pay wait for
    // the lines still saving (adding) before they use them
    const p = addLine(db, { orderId: t.orderId, checkId: t.checkId, items: current, tableId: (activeId === t.checkId ? check?.tableIds[0] : undefined) ?? draft.tableIds[0] ?? null }, { item, modifiers: mods, qty: choice?.qty ?? 1, notes: choice?.notes ?? "", seat: choice?.seat ?? null, course: choice?.course ?? 1, separate: !choice }, menu.cats, menu.items)
      .then(() => undefined, (e) => fail(e));
    const all = Promise.all([adding.current, p]).then(() => undefined);
    adding.current = all;
    await p;
  };
  /** lines being saved right now (add); send and pay wait for them */
  const adding = useRef<Promise<void>>(Promise.resolve());

  const mfgSettings = useLive("mfgSettings").data[0] ?? null;
  /** سعر الإضافة حسب قناة البيع: options take the channel's price 2 or 3 from the side options list */
  const channelMods = useMemo(() => modsAtLevel(listsOf(mfgSettings), session.branchId, menu.mods, channel?.level ?? 1), [mfgSettings, session.branchId, menu.mods, channel?.level]);
  // نظام الصالة: اعدادات التشغيل > الصالة
  const hall = hallOf(listsOf(mfgSettings), session.branchId);
  const pagerOn = needsPager(hall);
  // يوم الشغل: من آخر إقفال يوم
  const daySince = workDayStart();
  const dayDineIn = useLive("orders", { where: { mode: "dine_in", ...(session.branchId ? { branchId: session.branchId } : {}) }, gte: { openedAt: daySince } }, { enabled: pagerOn }).data;
  const pagerOrders = dayDineIn.filter((o) => o.pager);
  const pagerItems = useLive("orderItems", { where: { orderId: pagerOrders.length ? pagerOrders.map((o) => o.id) : ["-"] } }, { enabled: pagerOn && pagerOrders.length > 0 }).data;
  // ترتيب فئات الكاشير من اعدادات التشغيل; a category not listed goes after, by the menu order
  const posSetup = printOf(listsOf(mfgSettings), session.branchId);
  const posOrder = posSetup.posCatOrder;
  // لون الفئة من اعدادات الكاشير
  const posColors = posSetup.posCatColors;
  const posCats = useMemo(() => {
    const cats = posColors ? menu.cats.map((c) => (posColors[c.id] ? { ...c, color: posColors[c.id] } : c)) : menu.cats;
    if (!posOrder?.length) return cats;
    const at = new Map(posOrder.map((id, i) => [id, i]));
    return [...cats].sort((a, b) => (at.get(a.id) ?? posOrder.length + a.sort) - (at.get(b.id) ?? posOrder.length + b.sort));
  }, [menu.cats, posOrder, posColors]);
  const stockOf = useBranchStock(session.branchId, menu.items);
  // الوقت المتوقع للأوردر الجديد فوق زر الإرسال: refreshed as lines change and every 20s
  const [eta, setEta] = useState<number | null>(null);
  const toSend = items.filter((i) => i.status === "new");
  const etaKey = toSend.map((i) => i.itemId).sort().join(",");
  useEffect(() => {
    if (!etaKey || !check) return setEta(null);
    let off = false;
    const lines = toSend.map((i) => ({ orderId: i.orderId, itemId: i.itemId }));
    const look = () => void kitchenEstimate(db, check.branchId, lines).then((e) => !off && setEta(e?.minutes ?? null));
    look();
    const t = setInterval(look, 20_000);
    return () => ((off = true), clearInterval(t));
  }, [etaKey, check?.id, db]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (item: MenuItem, { forceSheet, sellOk, shiftOk }: { forceSheet: boolean; sellOk?: boolean; shiftOk?: boolean }) => {
    if (blockedOut()) return;
    // مفيش عهدة مفتوحة: شاشة افتح وردية قبل تسجيل الطلب، وبعدها الصنف بيكمل
    if (!shift && !shiftOk && !entryOnly && !(check && live)) {
      afterShift.current = () => pick(item, { forceSheet, sellOk, shiftOk: true });
      setDlg("shift");
      return;
    }
    if (!item.available) return toast({ title: L("الصنف ده خلصان النهارده", "This item is sold out today"), tone: "warn" });
    // an item short in the branch stock sells only with the permission
    if (!sellOk && stockOf(item)?.short && !memberCan(session.staff, listsOf(mfgSettings), "pos.sellOut")) {
      // the role may have just been given the permission on another device: check the saved roles before refusing
      void db.list("mfgSettings").then(([fresh]) => {
        if (fresh && memberCan(session.staff, listsOf(fresh), "pos.sellOut")) pick(item, { forceSheet, sellOk: true });
        else toast({ title: L("الصنف مش متوفر في الفرع", "Not in stock at this branch"), description: L("مكوناته مش كفاية في مخزون الفرع، والبيع محتاج صلاحية \"البيع لمنتجات غير متوفرة\".", "Needs the sell-out permission."), tone: "warn" });
      });
      return;
    }
    if (!onSchedule(item)) return toast({ title: L("الصنف ده مش متاح دلوقتي", "Not served at this hour"), description: scheduleLabel(item.schedule, lang), tone: "warn" });
    // صنف بسعر مفتوح: السعر والملاحظة الأول
    if (item.openPrice) {
      if (!profile.pos.openPriceItems) return toast({ title: L("الأصناف بسعر مفتوح مقفولة", "Open-price items are off"), description: L("فعّلها من ملف المطعم > الكاشير.", "Turn them on in the restaurant profile > POS."), tone: "warn" });
      setOpenItem(item);
      return;
    }
    // a tap adds the item at once, as a line of its own with no extras; its options and notes open by
    // tapping the line in the bill, or by a long press on the item (forceSheet)
    // قناة البيع قبل الخيارات الإضافية: من غير فاتورة مفتوحة، أول صنف بيسأل عن القناة الأول
    // required options not filled by the defaults: the options sheet opens before the line goes on the bill
    if (!forceSheet && missingGroups(item, channelMods.filter((m) => item.modifierGroupIds.includes(m.groupId) && m.isDefault && m.available), menu.groups, channelMods.filter((m) => m.available)).length) forceSheet = true;
    if (forceSheet && !(check && live) && !draft.channelId && !draft.tableIds.length && !draft.customerId && visibleChannels.length) {
      pendingSheet.current = item;
      askChannel();
      return;
    }
    if (forceSheet) setModItem(item);
    else void add(item, null);
  };
  const pendingSheet = useRef<MenuItem | null>(null);
  const [openItem, setOpenItem] = useState<MenuItem | null>(null);
  /** the typed price becomes the line's price on every channel; the note goes on the line (kitchen + receipt) */
  const addOpenItem = async (price: Units, note: string) => {
    const it = openItem;
    if (!it) return;
    const rule = profile.pos.approvals.priceOverride;
    if (rule === "manager") {
      const who = await approve({ kind: "price.override" }, L(`سعر مفتوح: ${loc(it.name)} ${formatMoney(price, { lang })}`, `Open price: ${loc(it.name)} ${formatMoney(price, { lang })}`), undefined, note);
      if (!who) return;
    }
    setOpenItem(null);
    void db.audit("pos.open_price", "menuItems", it.id, { price, note, listPrice: it.price }).catch(() => undefined);
    await add({ ...it, price, price2: null, price3: null, channelPrices: {}, branchPrices: {}, discount: 0 }, { modifiers: [], qty: 1, notes: note, seat: null, course: 1 });
  };
  useEffect(() => {
    if (!pendingSheet.current || chOpen || aggCh || dlg) return;
    if (!draft.channelId && !check) return;
    const it = pendingSheet.current;
    pendingSheet.current = null;
    setModItem(it);
  }, [draft.channelId, chOpen, aggCh, dlg, check?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── order type / table / customer ── */
  /** تحويل الطلب لقناة بيع تانية: then asks for what the new channel needs (table, delivery details, app code) */
  const moveToChannel = async (c: SalesChannelDef) => {
    setDlg(null);
    if (!check) {
      setActiveId(null);
      setDraft((d) => ({ ...NEW_DRAFT(modeOf(c.kind)), customerId: d.customerId, channelId: c.id, ...(c.kind === "aggregator" ? { source: "aggregator" as const, externalRef: null } : {}) }));
    } else {
      // faster: the ticket on screen, the next dialog at once, the writes in parallel
      const t = live && orders.length ? { check, orders, items } : await loadTicket(db, check.id);
      if (!t) return;
      if (c.kind === "dine_in" && cashierPicksTable(hall)) setDlg("moveTable");
      else if (c.kind === "delivery") setDlg("customer");
      else if (needsCode(c)) (setCodeVal(""), setDlg("code"));
      await run(() => changeChannel(db, t, c, menu.items));
      toast({ title: L(`الطلب اتحول لـ ${c.name}`, `Order moved to ${c.name}`), tone: "success" });
      return;
    }
    if (c.kind === "dine_in" && cashierPicksTable(hall)) setDlg("table");
    else if (needsCode(c)) (setCodeVal(""), setDlg("code"));
  };
  const saveCode = async () => {
    const v = codeVal.trim();
    setDlg(null);
    if (!check) return setDraft((d) => ({ ...d, externalRef: v || null }));
    const t = await loadTicket(db, check.id);
    if (t) await run(() => setTicketMeta(db, t, { externalRef: v || null }));
  };

  const onTable = async (tableId: string, existing: Check | null) => {
    setDlg(null);
    if (dlg === "moveTable" && check) {
      if (existing && existing.id !== check.id) {
        await run(() => mergeChecks(db, existing, check));
        setActiveId(existing.id);
        return toast({ title: L("الشيكين اندمجوا", "Checks merged"), tone: "success" });
      }
      const t = await loadTicket(db, check.id);
      if (t) await run(() => moveCheckToTable(db, t, tableId));
      return toast({ title: L("الشيك اتنقل", "Check moved"), tone: "success" });
    }
    if (dlg === "itemsToTable" && check) {
      const from = await loadTicket(db, check.id);
      if (!from) return;
      await run(async () => {
        const target = existing ?? (await openTicket(db, { ...NEW_DRAFT("dine_in"), tableIds: [tableId] })).check;
        await moveItems(db, from, target, pendingMoves.current);
      });
      return toast({ title: L("الأصناف اتنقلت", "Lines moved"), tone: "success" });
    }
    if (existing) {
      setActiveId(existing.id);
      toast({ title: L(`ترابيزة ${tables.find((t) => t.id === tableId)?.label}: الشيك المفتوح`, `Table ${tables.find((t) => t.id === tableId)?.label}: open check`) });
      return;
    }
    setActiveId(null);
    const d = { ...NEW_DRAFT("dine_in"), tableIds: [tableId], guests: draft.guests || 2, channelId: draft.mode === "dine_in" ? draft.channelId : null };
    setDraft(d);
    await openWithPending(d);
  };

  const onCustomer = async (r: CustomerResult) => {
    setDlg(null);
    if (check) {
      const t = await loadTicket(db, check.id);
      if (t) await run(() => setTicketMeta(db, t, { customerId: r.customer?.id ?? null, ...(order?.mode === "delivery" ? { delivery: r.delivery, deliveryFee: r.deliveryFee, driverId: r.driverId ?? null } : {}) }));
      if (r.pickupAt) for (const o of orders) await db.update("orders", o.id, { pickupAt: r.pickupAt });
      deliveryAsked.current.add(check.id);
      const next = afterCustomer.current;
      afterCustomer.current = null;
      if (next === "send" && r.delivery?.address) await send(true);
      else if (next === "pay" && r.delivery?.address) pay(true);
    } else {
      const d = { ...draft, customerId: r.customer?.id ?? null, delivery: r.delivery, deliveryFee: r.deliveryFee, pickupAt: r.pickupAt, driverId: r.driverId ?? null };
      setDraft(d);
      await openWithPending(d);
    }
  };

  /* ── ticket actions ── */
  const ticket = async () => (check ? loadTicket(db, check.id) : null);
  // «موظف: الاسم» على طلب الموظف، فبيظهر على تيكت المطبخ
  const staffNoted = useRef<string | null>(null);
  useEffect(() => {
    if (!check || !live || !buyer || !order || staffNoted.current === check.id) return;
    staffNoted.current = check.id;
    const tag = `موظف: ${buyer.profile.name}`;
    if ((order.note ?? "").includes(tag)) return;
    void ticket().then((t) => t && setTicketMeta(db, t, { note: [tag, order.note ?? ""].filter(Boolean).join(" · ") })).catch(() => undefined);
  }, [check?.id, buyer?.memberId, order?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // خصم الموظف بيتطبق على الدفع بكل الطرق، مش على حسابه بس: يتحط تلقائي أول ما شاشة الدفع تفتح، والكاشير يقدر يشيله
  const staffOffRemoved = useRef<Set<string>>(new Set());
  const [staffPart, setStaffPart] = useState<Units | null>(null);
  // وجبة الوردية بتتحسب مع الخصم قبل طريقة الدفع: what the employee already took today
  const [staffUsed, setStaffUsed] = useState<{ memberId: string; today: StaffRequest[] } | null>(null);
  useEffect(() => {
    if (!buyer) return;
    let gone = false;
    void usedOf(db, buyer.memberId).then((u) => { if (!gone) setStaffUsed({ memberId: buyer.memberId, today: u.today }); }).catch(() => undefined);
    return () => void (gone = true);
  }, [buyer?.memberId, check?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const staffCalc = useMemo(() => {
    if (!buyer || staffUsed?.memberId !== buyer.memberId) return null;
    const cats = new Map(menu.items.map((m) => [m.id, m.categoryId]));
    const live = items.filter((i) => i.status !== "void");
    const p = staffPrice(live.map((i) => ({ catId: cats.get(i.itemId) ?? null, gross: lineUnitPrice(i) * i.qty - (i.discount || 0) })), buyer.profile, mealLeft(buyer.profile, staffUsed.today));
    return { ...p, lines: live.map((i) => ({ qty: i.qty, name: i.name.ar || i.name.en })) };
  }, [buyer, staffUsed, items, menu.items]);
  const staffOffAmt = staffCalc ? staffCalc.meal + staffCalc.discount : 0;
  const staffOffOn = isStaffDiscount(check ?? null);
  const staffOffName = buyer ? `${STAFF_REASON}: ${buyer.profile.name}` : "";
  const applyStaffOff = (on: boolean) => {
    if (!check) return Promise.resolve(null);
    return on ? setBillDiscount(db, check.id, { kind: "amount", value: staffOffAmt }, staffOffName, null) : setBillDiscount(db, check.id, null, null, null);
  };
  // الخصم يتطبق على الفاتورة أول ما الموظف يتختار، ويتغير لو اتغير الموظف أو اتشال
  const staffOffKey = check && buyer ? `${check.id}:${buyer.memberId}` : "";
  useEffect(() => {
    if (!check || dlg === "staffPay" || check.status === "paid" || check.status === "void" || payments.some((p) => p.status === "captured")) return;
    if (!buyer || staffOffAmt <= 0) {
      if (staffOffOn) void applyStaffOff(false).catch(() => undefined); // the customer is not this employee any more
      return;
    }
    if (staffOffRemoved.current.has(staffOffKey)) return;
    if (check.discount && !staffOffOn) return; // a manager's discount stays
    const cur = staffOffOn && check.discount?.kind === "amount" ? check.discount.value : -1;
    if (cur === staffOffAmt && check.discountReason === staffOffName) return;
    void applyStaffOff(true).catch(() => undefined);
  }, [dlg, check?.id, check?.status, check?.discount, check?.discountReason, staffOffAmt, buyer?.memberId, payments.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // الدفع شغال بالتوازي مع الإرسال للمطبخ: sending does not lock the screen; payment waits for it only before its own send
  const sendingRef = useRef<Promise<unknown> | null>(null);
  const afterCustomer = useRef<"send" | "pay" | null>(null);
  const afterPager = useRef<"send" | "pay" | "draft" | null>(null);
  const pagerDraft = useRef<TicketDraft | null>(null);
  /** who approved editing a line already in the kitchen */
  const editBy = useRef<string | null>(null);
  /** الخدمة الذاتية: رقم البيجر بيتطلب قبل دخول الطلب للمطبخ */
  const needsPagerNow = () => !!check && order?.mode === "dine_in" && pagerOn && !order.pager && items.some((i) => i.status === "new");
  const onPager = async (n: string) => {
    setDlg(null);
    const next = afterPager.current;
    afterPager.current = null;
    if (next === "draft" || (!check && draft.mode === "dine_in")) {
      // no order yet: the number waits on the draft and goes on the order when it opens
      const d = { ...(pagerDraft.current ?? draft), pager: n };
      pagerDraft.current = null;
      setDraft(d);
      void openWithPending(d);
      return;
    }
    if (order) await run(() => db.update("orders", order.id, { pager: n }));
    if (next === "send") await send(true);
    else if (next === "pay") pay(true);
  };
  const deliveryAsked = useRef(new Set<string>());
  const sendNow = (t: Awaited<ReturnType<typeof ticket>>) => {
    if (!t) return Promise.resolve(0);
    const p = sendToKitchen(db, t, undefined, { background: true, etaMinutes: eta }).catch((e) => (fail(e), 0));
    sendingRef.current = p.finally(() => sendingRef.current === p && (sendingRef.current = null));
    return p;
  };
  /** توصيل: بيانات الزبون والمندوب بتتطلب بعد تسجيل الأصناف وقبل دخول الطلب للمطبخ */
  const needsDelivery = () => !!check && order?.mode === "delivery" && (order.source ?? "pos") !== "aggregator" && items.some((i) => i.status === "new") && (!order.delivery?.address || (!order.driverId && !deliveryAsked.current.has(check.id)));
  // lines whose required options are missing: yellow on the bill, no send and no pay until they are filled
  const incomplete = useMemo(() => incompleteLines(items.filter((i) => i.status === "new"), menu.items, menu.groups, channelMods.filter((m) => m.available)), [items, menu.items, menu.groups, channelMods]);
  const stopIncomplete = () => {
    if (!incomplete.size) return false;
    const line = items.find((i) => incomplete.has(i.id));
    const mi = line ? menu.items.find((x) => x.id === line.itemId) : undefined;
    toast({ tone: "warn", title: L("فيه صنف خياراته الإجبارية ناقصة", "A line is missing required options"), description: L("اختار الخيارات الإجبارية للأصناف اللي باللون الأصفر الأول.", "Pick the required options of the yellow lines first.") });
    if (line && mi) (setEditLine(line), setModItem(mi));
    return true;
  };
  const send = async (checked = false) => {
    if (stopIncomplete()) return;
    if (!checked && needsDelivery()) {
      afterCustomer.current = "send";
      return setDlg("customer");
    }
    if (!checked && needsPagerNow()) {
      afterPager.current = "send";
      return setDlg("pager");
    }
    await adding.current;
    // the ticket on screen (kept live), not two more reads
    const t = check && live && !itemsQ.loading && orders.length && items.length ? { check, orders, items } : await ticket();
    if (!t) return;
    const n = await sendNow(t);
    if (n) {
      toast({ title: L(`اتبعت ${n} صنف للمطبخ`, `Sent ${n} line${n > 1 ? "s" : ""} to the kitchen`), tone: "success" });
      if (order?.mode === "dine_in") newTicket("dine_in");
    }
  };
  // طلب ما دخلش المطبخ: الخروج منه بيسأل «دخّله المطبخ» أو «متابعة»
  const [leaveAsk, setLeaveAsk] = useState<null | { next: () => void }>(null);
  const unsentNow = !!check && live && items.some((i) => i.status === "new");
  const leave = (next: () => void) => (unsentNow ? setLeaveAsk({ next }) : next());
  const sendThenLeave = async () => {
    const a = leaveAsk;
    setLeaveAsk(null);
    if (!a) return;
    if (needsDelivery() || needsPagerNow()) return void send(); // the kitchen needs the customer / pager first: that dialog opens
    await send();
    a.next();
  };
  const resend = async () => {
    const t = await ticket();
    if (!t) return;
    const n = await run(() => resendToKitchen(db, t));
    if (n) toast({ title: L(`اتبعت ${n} صنف للمطبخ تاني`, `Sent ${n} line${n > 1 ? "s" : ""} to the kitchen again`), tone: "success" });
  };
  const fire = async (course: number) => {
    const t = await ticket();
    if (!t) return;
    const n = await run(() => sendToKitchen(db, t, course));
    if (n) toast({ title: L(`الكورس ${course} اتبعت`, `Course ${course} fired`), tone: "success" });
  };
  const hold = async () => {
    // a check is thrown away only when the database says it has no line at all: the lines on screen may still be
    // loading right after an item was tapped, and «ابعت» shows «علّق» until they arrive
    const t = check ? await ticket() : null;
    if (check && t && !t.items.length) await run(() => discardTicket(db, t));
    else if (check && t && t.items.some((i) => i.status === "new")) return void send();
    else if (check) toast({ title: L("الشيك اتعلّق — تلاقيه في الشيكات المفتوحة", "Check held — find it under Open checks") });
    newTicket(kind === "dine_in" ? "dine_in" : kind);
  };
  const [cancelReason, setCancelReason] = useState("");
  const [cancelWaste, setCancelWaste] = useState<boolean | null>(null);
  const paidOpen = payments.filter((p) => p.status === "captured");
  const discard = async (reason?: string) => {
    const t = await ticket();
    if (!t) return;
    if (t.items.some((i) => i.status !== "new" && i.status !== "void")) return (setCancelReason(L("العميل لغى", "Customer cancelled")), setCancelWaste(null), setDlg("cancel"));
    // ما دخلتش المطبخ: سبب الإلغاء بس، من غير موافقة
    if (t.items.some((i) => i.status === "new") && reason == null) return (setCancelReason(""), setCancelWaste(false), setDlg("discard"));
    await run(() => discardTicket(db, t, reason));
    newTicket(kind);
  };
  const discardWithReason = async () => {
    if (!cancelReason.trim()) return;
    setDlg(null);
    await discard(cancelReason.trim());
  };
  /** the order already went to the kitchen: one approval and a reason void every line, then the check is cancelled */
  const cancelSent = async (reason = cancelReason, waste = cancelWaste) => {
    const t = await ticket();
    if (!t || !reason.trim() || waste === null) return;
    const paidNow = payments.filter((p) => p.status === "captured");
    // a paid order is refunded as part of the cancel
    const who = await approve(paidNow.length ? { kind: "refund" } : { kind: "void", afterSend: true }, paidNow.length ? L("إلغاء طلب مدفوع وإرجاع المبلغ", "Cancel a paid order and refund") : L("إلغاء طلب دخل المطبخ", "Cancel an order sent to the kitchen"), undefined, reason);
    if (!who) return;
    setDlg(null);
    const r = reason.trim();
    // faster cancel: the screen moves on at once, the voids, refund and stock finish behind it
    toast({ title: L("الطلب اتلغى", "Order cancelled"), tone: "success" });
    if (t.check.loyalty) void db.update("checks", t.check.id, { loyalty: null }).catch(() => undefined);
    newTicket(kind);
    void (async () => {
      try {
        for (const p of paidNow) await refundOpenPayment(db, p, r, who.id);
        await cancelSentTicket(db, t, r, who.id, waste, { background: true });
      } catch (e) {
        fail(e);
      }
    })();
  };

  /** حذف آخر صنف في الفاتورة = إلغاء الفاتورة، برسالة السبب والهدر لو دخلت المطبخ */
  const isLastLine = (it: OrderItem) => !!check && !items.some((x) => x.id !== it.id && x.status !== "void");
  const cancelByLast = (it: OrderItem) => {
    if (!isLastLine(it)) return false;
    setLineItem(null);
    void discard();
    return true;
  };

  /** الاستدعاء من غير بيجر: QR على فاتورة طلب الصالة يفتح شاشة الزبون */
  const withPickup = (model: ReceiptModel, os: { id: string; mode: string }[]): ReceiptModel => {
    const o = os.find((x) => x.mode === "dine_in");
    return hall.system === "self" && hall.qr.on && o ? { ...model, pickup: { title: hall.qr.title || "تابع طلبك", body: hall.qr.welcome, qr: pickupUrl(o.id) } } : model;
  };
  /** a closed order's receipt, to see and print again */
  const showClosed = async (c: Check) => {
    if (!receiptSrc) return;
    const [rs, os, ps] = await Promise.all([db.list("receipts", { where: { checkId: c.id } }), db.list("orders", { where: { checkId: c.id } }), db.list("payments", { where: { checkId: c.id } })]);
    const r = [...rs].filter((x) => x.kind === "SC").sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))[0];
    if (!r) return toast({ title: L("مفيش فاتورة للطلب ده", "No receipt for this order"), tone: "warn" });
    setDlg(null);
    // طلب توصيل مقفول: بياناته والمندوب للمشاهدة بس
    const dOrder = os.find((o) => o.mode === "delivery") ?? null;
    setClosedDel(dOrder ? { customerId: c.customerId ?? dOrder.customerId ?? null, delivery: dOrder.delivery, deliveryFee: dOrder.deliveryFee, pickupAt: null, driverId: dOrder.driverId ?? null, channelName: channelFor(settings, dOrder)?.name ?? null } : null);
    await receiptSrc.need(c.customerId ?? os[0]?.customerId);
    setReceipt({ model: withPickup(receiptSrc.fromReceipt(r, c, os, ps, null, null), os), etaError: null, title: L(`إيصال ${r.receiptNo}`, `Receipt ${r.receiptNo}`) });
    setClosed({ check: c, sale: r, orders: os, payments: ps, returns: rs.filter((x) => x.kind === "RC") });
  };
  // الفاتورة المقفولة: تعديل طريقة الدفع والإرجاع، بصلاحية الدور أو بموافقة مدير
  const [closed, setClosed] = useState<{ check: Check; sale: Receipt; orders: Order[]; payments: Payment[]; returns: Receipt[] } | null>(null);
  const [closedAct, setClosedAct] = useState<"pay" | "refund" | null>(null);
  const [closedBy, setClosedBy] = useState<string | null>(null);
  const openClosedAct = async (a: "pay" | "refund") => {
    const perm = a === "pay" ? "pos.closedPay" : "pos.closedRefund";
    const who = memberCan(session.staff, listsOf(mfgSettings), perm) ? session.staff : await approve({ kind: "refund" }, a === "pay" ? L("تعديل طريقة الدفع لفاتورة مقفولة", "Change a closed bill's payment method") : L("إرجاع فاتورة مقفولة", "Refund a closed bill"));
    if (!who) return;
    setClosedBy(who.id);
    setClosedAct(a);
  };
  const doClosedRefund = async (picks: { lineId: string; qty: number }[], opt: MethodOpt, reason: string, delivery: boolean) => {
    if (!closed || !receiptSrc) return;
    try {
      const res = await refundSale(db, closed.sale, picks, opt.method, { shift: shift ?? null, device, approvedBy: closedBy, reason, payMethodId: opt.payMethodId, label: opt.label, delivery });
      // الولاء: المرتجع بيرجّع النقط اللي اتكسبت بنسبته، والمرتجع الكامل بيرجّع النقط اللي اتصرفت
      if (profile.pos.loyaltyAtPos) {
        const sum = (r: { payments: { amount: number }[] }) => r.payments.reduce((a, x) => a + x.amount, 0);
        try {
          growthStore.update((st) => posReverse(st, { checkId: closed.sale.checkId, refundBp: refundBp(sum(res.receipt), sum(closed.sale)), at: new Date().toISOString() }).state);
        } catch {
          /* bill had no loyalty member */
        }
      }
      setClosedAct(null);
      setClosed(null);
      setClosedDel(null);
      toast({ tone: "success", title: L(`اترجع ${res.receipt.receiptNo}`, `Refunded ${res.receipt.receiptNo}`), description: res.ledgerError ?? undefined });
      setReceipt({ model: receiptSrc.fromReceipt(res.receipt, closed.check, closed.orders, closed.payments, null, res.zatca), etaError: res.etaError, title: L(`مرتجع ${res.receipt.receiptNo}`, `Refund ${res.receipt.receiptNo}`) });
    } catch (e) {
      toast({ tone: "error", title: L("تعذر الإرجاع", "Refund failed"), description: e instanceof Error ? e.message : String(e) });
    }
  };

  const policy = { discountApprovalPct: settings?.discountApprovalPct ?? 10 };
  // الخصم للمدير وضمن صلاحيات الدور: with «الخصم على الصنف أو الفاتورة» it applies at once,
  // without it a manager approves with their PIN, whatever the percentage
  const canDiscount = memberCan(session.staff, listsOf(mfgSettings), "pos.discount");
  const approveDiscount = (pct: number, label: string, why?: string) => (canDiscount ? Promise.resolve(session.staff) : approve({ kind: "discount", pct, force: true }, label, policy, why));
  const preview = (d: Discount | null) => (settings && order ? priceItems(items, { mode: order.mode, tax: taxFor(settings, order), discount: d, deliveryFee: order.deliveryFee }).totals.total : 0);
  const applyDiscount = async (d: Discount | null, reason: string) => {
    if (!check) return;
    if (d) {
      const pct = discountPct(d, check.subtotal - items.reduce((a, i) => a + i.discount, 0));
      const who = await approveDiscount(pct, L(`خصم ${pct.toFixed(0)}% على الشيك`, `${pct.toFixed(0)}% bill discount`), reason);
      if (!who) return;
      await run(() => setBillDiscount(db, check.id, d, reason, who.id));
    } else await run(() => setBillDiscount(db, check.id, null, null, null));
    setDlg(null);
  };
  /* ── الولاء على الكاشير ── */
  // the attachment is on the check row (checks.loyalty): another till or a reload sees it too
  const loy = useMemo(() => attachOf(check), [check]);
  const catOf = (itemId: string) => menu.items.find((m) => m.id === itemId)?.categoryId ?? null;
  const loyLines = loyaltyLines(items, catOf);
  /** ربط العضو؛ النقط أو المكافأة المستبدلة بتنزل خصم على الفاتورة (من غير PIN مدير: العميل بيدفع بنقطه) */
  const attachLoyalty = async (a: LoyaltyAttach) => {
    if (!check) return;
    const due = (check.total + (loy?.burnValue ?? 0)) as Units;
    const d = burnDiscount(a.burnValue, due);
    if (d || loy?.burnValue) await run(() => setBillDiscount(db, check.id, d, d ? `${LOYALTY_REASON}: ${a.rewardName ?? a.burnPoints} · ${a.name}` : null, d ? session.staff?.id ?? null : null));
    if (!(await run(() => db.update("checks", check.id, { loyalty: toCheckLoyalty({ ...a, burnValue: (d && d.kind === "amount" ? d.value : 0) as Units }) })))) return;
    setLoyOpen(false);
    toast({ tone: "success", title: L(`${a.name} اتربط بالشيك`, `${a.name} attached`) });
  };
  const detachLoyalty = async () => {
    if (!check || !loy) return;
    if (loy.burnValue) await run(() => setBillDiscount(db, check.id, null, null, null));
    await run(() => db.update("checks", check.id, { loyalty: null }));
    setLoyOpen(false);
  };
  /** الفاتورة اتدفعت: اكسب واستبدل وسجّل الزيارة في برنامج الولاء (idempotent per check) */
  const commitLoyalty = async (checkId: string, total: Units, branchId: string, mode: OrderMode | undefined, aggregator: boolean) => {
    const a = attachOf(await db.get("checks", checkId).catch(() => null));
    if (!a) return;
    try {
      let earned = 0;
      growthStore.update((st) => {
        const r = posCommit(st, { checkId, customerId: a.customerId, lines: loyLines, due: (total + a.burnValue) as Units, channel: loyaltyChannel(mode, aggregator), at: new Date().toISOString(), branchId, burnPoints: a.burnPoints || undefined, rewardId: a.rewardId, otpVerified: a.otpVerified });
        earned = r.earned.restaurant + r.earned.network;
        return r.state;
      });
      await db.update("checks", checkId, { loyalty: toCheckLoyalty(a, new Date().toISOString()) }).catch(() => undefined);
      if (earned) toast({ tone: "success", title: L(`${a.name} كسب ${earned} نقطة`, `${a.name} earned ${earned} points`) });
    } catch (e) {
      toast({ tone: "warn", title: L("النقاط ما اتسجلتش", "Points not recorded"), description: String((e as Error)?.message ?? e) });
    }
  };
  /** كود مكافأة الاستطلاع: one use, before it expires; the discount needs no manager PIN (the restaurant set it) */
  const redeemReward = async (code: string): Promise<string | null> => {
    if (!check) return null;
    const [src] = await db.list("orders", { where: { rewardCode: code }, limit: 1 });
    const rw = src?.reward;
    if (!src || !rw) return L("الكود ده مش موجود", "Code not found");
    if (rw.usedAt) return L("الكود ده اتستخدم قبل كده", "Code already used");
    if (rw.expiresAt && new Date(rw.expiresAt).getTime() < Date.now()) return L("الكود ده انتهت صلاحيته", "Code expired");
    const d: Discount = rw.kind === "amount" ? { kind: "amount", value: major(Number(rw.value) || 0) } : { kind: "percent", rate: Math.min(10_000, Math.round((Number(rw.value) || 0) * 100)) };
    const ok = await run(async () => {
      await setBillDiscount(db, check.id, d, `مكافأة استطلاع ${code}`, session.staff?.id ?? null);
      await db.update("orders", src.id, { reward: { ...rw, usedAt: new Date().toISOString(), usedCheckId: check.id } });
      return true;
    });
    if (ok) setDlg(null);
    return null;
  };

  const onLineSave = async (it: OrderItem, patch: { qty?: number; notes?: string; seat?: number | null; course?: number }) => {
    if (!check) return;
    setLineItem(null);
    await run(async () => {
      if (patch.qty != null && patch.qty <= 0 && cancelByLast(it)) return;
      if (patch.qty != null && patch.qty !== it.qty) await setLineQty(db, check.id, it, patch.qty);
      const { qty: _q, ...rest } = patch;
      await updateLine(db, check.id, it, rest);
    });
  };
  const onLineVoid = async (it: OrderItem, reason: string, waste = true) => {
    if (!check) return;
    // the last line: the reason and waste just picked cancel the whole order
    if (isLastLine(it)) {
      setLineItem(null);
      if (items.some((i) => i.status !== "new" && i.status !== "void")) return void cancelSent(reason, waste);
      return void discard(reason || L("حذف آخر صنف", "Last line removed"));
    }
    const afterSend = it.status !== "new";
    const who = await approve({ kind: "void", afterSend }, L(`إلغاء ${loc(it.name)}`, `Void ${loc(it.name)}`), undefined, reason);
    if (!who) return;
    setLineItem(null);
    await run(() => voidLine(db, check.id, it, reason, afterSend ? who.id : null, waste));
  };
  const onLineDiscount = async (it: OrderItem, d: Discount | null, reason: string) => {
    if (!check) return;
    if (d) {
      const units = lineDiscountUnits(it, d);
      const base = (it.unitPrice + it.modifiers.reduce((a, m) => a + m.price, 0)) * it.qty;
      const pct = base ? (units / base) * 100 : 0;
      const who = await approveDiscount(pct, L(`خصم على ${loc(it.name)}`, `Discount on ${loc(it.name)}`), reason);
      if (!who) return;
      setLineItem(null);
      await run(() => setLineDiscount(db, check.id, it, units, reason, who.id));
    } else {
      setLineItem(null);
      await run(() => setLineDiscount(db, check.id, it, 0, "", null));
    }
  };

  const price = (list: OrderItem[]) => (settings && order ? priceItems(list, { mode: order.mode, tax: taxFor(settings, order), discount: check?.discount ?? null, deliveryFee: order.deliveryFee }).totals.total : 0);

  /* ── payment ── */
  const entryNo = () => toast({ tone: "warn", title: L("الجهاز ده مساعد إدخال طلبات", "Order-entry device"), description: L("الدفع والفواتير والوردية من الكاشير الرئيسي.", "Payment, bills and shifts are on the main cashier.") });
  const requireShift = (then: () => void) => {
    if (entryOnly) return entryNo();
    if (shift) return then();
    afterShift.current = then;
    setDlg("shift");
  };
  const pay = (checked = false) => {
    if (!check || !items.some((i) => i.status !== "void")) return;
    if (stopIncomplete()) return;
    if (!checked && needsDelivery()) {
      afterCustomer.current = "pay";
      return setDlg("customer");
    }
    if (!checked && needsPagerNow()) {
      afterPager.current = "pay";
      return setDlg("pager");
    }
    requireShift(() => void payGuard());
  };
  const payGuard = async () => {
    if (!(await owner.guard("الدفع"))) return;
    {
      setDlg("pay");
      // فتح الدفع ما بيبعتش للمطبخ: الأصناف الجديدة بتدخل المطبخ لما الفاتورة تتدفع بالكامل (finish)
    }
  };
  const finish = async () => {
    if (!check) return;
    // paid before it went to the kitchen: the kitchen ticket goes now that the bill is paid
    // sent alongside the receipt: closeCheck keeps the order open for them
    const sendingNew = items.some((i) => i.status === "new");
    if (sendingNew)
      void Promise.all([sendingRef.current, adding.current])
        .then(() => ticket())
        .then((t) => (t && t.items.some((i) => i.status === "new") ? sendNow(t) : 0))
        .then((n) => n && toast({ title: L(`اتبعت ${n} صنف للمطبخ`, `Sent ${n} line${n > 1 ? "s" : ""} to the kitchen`), tone: "success" }))
        .catch(() => undefined);
    // the receipt prints as soon as it is issued; orders, tables, stock and bookkeeping finish in the background
    const res = await run(() => closeCheck(db, check.id, { shift, device, background: true, kitchen: sendingNew }));
    // paid by any other method with the staff price on: the day's meal and discount are kept on the employee
    if (res && buyer && staffCalc && isStaffDiscount(check)) void recordStaffMeal(db, { memberId: buyer.memberId, checkId: check.id, branchId: check.branchId, data: { name: buyer.profile.name, cashier: session.staff?.name ?? "", cashierId: session.staff?.id ?? null, gross: staffCalc.gross, meal: staffCalc.meal, discount: staffCalc.discount, pct: buyer.profile.pct, lines: staffCalc.lines, finEmployeeId: buyer.profile.finEmployeeId, receiptRef: res.receipt.receiptNo } }).then(() => setStaffUsed(null)).catch(() => undefined);
    if (res && profile.pos.loyaltyAtPos) void commitLoyalty(check.id, check.total, check.branchId, order?.mode, channel?.kind === "aggregator");
    if (!res || !receiptSrc) return;
    const fresh = res.ticket ?? (await loadTicket(db, check.id));
    const pays = res.payments ?? (await db.list("payments", { where: { checkId: check.id } }));
    setDlg(null);
    setShares(null);
    // بعد الدفع الفاتورة بتتطبع على طول من غير معاينة; the preview stays for an ETA error
    if (fresh) {
      await receiptSrc.need(fresh.check.customerId ?? fresh.orders[0]?.customerId);
      const model = withPickup(receiptSrc.fromReceipt(res.receipt, fresh.check, fresh.orders, pays, null, res.zatca), fresh.orders);
      if (res.etaError) setReceipt({ model, etaError: res.etaError, title: L(`إيصال ${res.receipt.receiptNo}`, `Receipt ${res.receipt.receiptNo}`) });
      else {
        printReceipt(model);
        newTicket(kind);
      }
    }
    const ledger = (e: string | null) => {
      if (e) toast({ title: L("القيد المحاسبي اتسجل كخطأ للمحاسب", "Ledger posting logged for the accountant"), description: e, tone: "warn" });
    };
    if (res.after) void res.after.then(ledger);
    else ledger(res.ledgerError);
  };
  const tender = async (t: TenderInput) => {
    if (!check) return;
    // gift card: take what the card covers, debit its balance (marketing/ops)
    if (t.method === "gift_card") {
      const ok = await run(() => redeemGiftCard(db, check, t.reference ?? "", t.amount, (p) => takePayment(db, check, p)));
      if (!ok) return;
    } else if (!(await run(() => takePayment(db, check, t)))) return;
    // فتح الدرج عند الدفع حسب طريقة الدفع
    const pm = t.payMethodId ? payMethodsOf((finSettings?.data ?? {}) as never, "sales").find((m) => m.id === t.payMethodId) : null;
    if (opensDrawer(pm, t.method)) void openCashDrawer(db, printOf(listsOf(mfgSettings), session.branchId), session.staff?.id ?? null).catch(() => undefined);
    const paid = paidAfterTake(check.id) ?? (await db.get("checks", check.id))?.paid ?? 0;
    // دفع مش كاش لطلب توصيل: المندوب ما حصّلش كاش، فبياخد خدمته كاش من الصندوق. الخدمة دي
    // متخصومة من كاش الوردية أصلاً (Z)، فهنا رسالة وفتح الدرج بس.
    const fee = paid >= check.total && t.method !== "cash" && payDelivery && payDelivery.mode === "daily" && payDelivery.party > 0 && !payments.some((p) => p.method === "cash" && p.status !== "void") ? payDelivery : null;
    if (paid >= check.total) await finish();
    if (fee) {
      setDriverPay({ amount: fee.party, who: fee.who, number: order?.number ?? null });
      void openCashDrawer(db, printOf(listsOf(mfgSettings), session.branchId), session.staff?.id ?? null).catch(() => undefined);
      void db.audit("drawer.driver_fee", "checks", check.id, { amount: fee.party, method: t.method }).catch(() => undefined);
    }
  };
  // آجل على حساب الزبون: نفس خطوات الموظف، بس الموافقة من مدير عنده «البيع الآجل للزبائن»
  const askCustomerCredit = async (part?: Units) => {
    if (!check || !customer) return;
    const fresh = (await db.get("customers", customer.id)) ?? customer;
    const now = await db.get("checks", check.id);
    const left = Math.max(0, (now?.total ?? check.total) - (now?.paid ?? 0));
    // جزء آجل والباقي بطريقة تانية
    const due = part && part > 0 ? Math.min(part, left) : left;
    if (!due) return;
    const owed = await owedBy(db, customer.id).catch(() => 0);
    const problem = creditProblem(fresh, owed, due);
    if (problem) return toast({ tone: "error", title: L("مينفعش آجل", "Can't sell on account"), description: problem, duration: 8000 });
    const limitText = fresh.creditLimit != null ? ` من حد ${formatMoney(fresh.creditLimit, { lang })}` : "";
    const who = await approve({ kind: "customer.credit" }, `آجل على ${fresh.name}: ${formatMoney(due as Units, { lang })}`, policy, `عليه ${formatMoney(owed as Units, { lang })}${limitText}`);
    if (!who) return;
    if (!(await run(() => takePayment(db, check, { method: "customer", amount: due, tip: 0, tendered: null, reference: customer.id })))) return;
    void db.audit("check.customer_credit", "checks", check.id, { customerId: customer.id, name: fresh.name, amount: due, owedBefore: owed }, who.id).catch(() => undefined);
    toast({ tone: "success", title: L(`اتسجل آجل على ${fresh.name}`, "On the customer's account"), description: formatMoney(due as Units, { lang }) });
    if (due >= left) await finish();
  };
  /** after a part on an account: close the bill when it is paid, else back to the payment for the rest */
  const finishOrRest = async () => {
    if (!check) return;
    // the paid total as takePayment just saved it (the read can still be behind: , the bill came back open)
    const now = await db.get("checks", check.id);
    const paid = Math.max(paidAfterTake(check.id) ?? 0, now?.paid ?? 0);
    if (paid >= (now?.total ?? check.total)) await finish();
    else setDlg("pay");
  };
  const reopenDrawer = () => void openCashDrawer(db, printOf(listsOf(mfgSettings), session.branchId), session.staff?.id ?? null).catch(() => undefined);
  const voidTender = async (p: Payment) => {
    const who = await approve({ kind: "refund" }, L("إلغاء دفعة", "Void a payment"));
    if (who) await run(async () => {
      await voidPayment(db, p);
      if (p.method === "gift_card" && p.reference) await refundGiftCard(db, p.id, p.reference, p.amount);
    });
  };
  const prebill = async () => {
    if (entryOnly) return entryNo();
    if (!check || !receiptSrc) return;
    const m = receiptSrc.fromCheck(check, orders, items, payments, session.staff?.id ?? null);
    if (!m) return;
    if (check.status === "open") {
      await run(() => db.update("checks", check.id, { status: "bill_requested" }));
      for (const tid of check.tableIds) await db.update("tables", tid, { status: "bill" });
    }
    setReceipt({ model: m, etaError: null, title: L("شيك مبدئي", "Pre-bill") });
  };

  /* ── keyboard + palette ── */
  const k = (fn: () => void) => (e: KeyboardEvent) => {
    e.preventDefault();
    fn();
  };
  // لوحة الأرقام في الكيبورد: «-» يدخّل الطلب للمطبخ، «+» طلب جديد. Not inside a dialog or while typing (the menu search is fine).
  const numpadRef = useRef({ send: () => void send(), fresh: () => leave(askChannel) });
  numpadRef.current = { send: () => void send(), fresh: () => leave(askChannel) };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "NumpadSubtract" && e.code !== "NumpadAdd") return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[role="dialog"]')) return;
      const t = e.target as HTMLElement | null;
      if (t && t !== searchRef.current && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      e.preventDefault();
      if (e.code === "NumpadSubtract") numpadRef.current.send();
      else numpadRef.current.fresh();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useHotkeys(
    {
      s: k(() => searchRef.current?.focus()),
      n: k(() => leave(askChannel)),
      k: k(() => void send()),
      h: k(() => void hold()),
      p: k(pay),
      d: k(() => check && setDlg("discount")),
      c: k(() => check && setDlg("promo")),
      x: k(() => check && setDlg("split")),
      t: k(() => check && setDlg("transfer")),
      o: k(() => setDlg("checks")),
    },
    {
      descriptions: {
        s: { ar: "دوّر في المنيو", en: "Search menu" },
        n: { ar: "طلب جديد", en: "New order" },
        k: { ar: "ابعت للمطبخ", en: "Send to kitchen" },
        h: { ar: "علّق الشيك", en: "Hold check" },
        p: { ar: "ادفع", en: "Pay" },
        d: { ar: "خصم", en: "Discount" },
        c: { ar: "عروض وكوبونات ونقاط", en: "Offers, coupons & points" },
        x: { ar: "قسّم الشيك", en: "Split check" },
        t: { ar: "نقل", en: "Transfer" },
        o: { ar: "الشيكات المفتوحة", en: "Open checks" },
      },
    },
  );
  useCommands(
    [
      { id: "pos.new", group: "actions", title: { ar: "طلب جديد", en: "New order" }, icon: <Plus />, shortcut: "n", perform: () => leave(askChannel) },
      { id: "pos.checks", group: "actions", title: { ar: "الشيكات المفتوحة", en: "Open checks" }, icon: <ClipboardList />, shortcut: "o", perform: () => setDlg("checks") },
    ],
    [kind],
  );

  /* ── header: who the order is for, its number, and the one or two small buttons its channel needs.
     The type comes from "طلب جديد"; "تحويل الطلب" in (...) moves it to another channel. ── */
  const chKind = (check ? order?.source : draft.source) === "aggregator" ? "aggregator" : channel?.kind ?? (kind === "pickup" ? "takeaway" : kind);
  const delivery = order?.delivery ?? draft.delivery;
  const driverId = check ? order?.driverId ?? null : draft.driverId ?? null;
  const driverName = driverId ? drivers.find((d) => d.id === driverId)?.name ?? "" : "";
  const chip = "flex h-9 min-w-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[13px] font-semibold hover:bg-surface-2 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-primary";
  const header = (
    <div className="grid gap-2 border-b border-line px-3 pt-3 pb-2.5">
      <div className="flex items-stretch gap-2">
        <button type="button" onClick={() => setDlg("customer")} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2 text-start hover:bg-surface-2">
          <UserRound className="size-5 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5"><span className="truncate text-[15px] font-bold">{customer?.name || L("زبون جديد", "New customer")}</span>{buyer ? <Badge tone="brass" size="sm">{L("موظف", "Staff")}{buyer.profile.pct ? ` · ${buyer.profile.pct}%` : ""}</Badge> : null}</span>
            <span className="num block truncate text-[12.5px] text-muted" dir={customer?.phone ? "ltr" : undefined}>{customer?.phone || L("أضف اسم ورقم الزبون", "Add the customer's name and phone")}</span>
          </span>
        </button>
        {/* القناة ورقم الطلب زر تحويل الطلب لقناة بيع تانية */}
        <button type="button" onClick={() => setDlg("channel")} title={L("تحويل الطلب لقناة تانية", "Move the order to another channel")}
          className="grid shrink-0 place-items-center rounded-xl border border-primary/30 bg-primary-soft px-3 py-1 text-center hover:border-primary">
          <span className="flex max-w-28 items-center gap-1 text-[11px] font-semibold text-primary"><Shuffle className="size-3 shrink-0" /><span className="truncate">{channel?.name ?? ""}</span></span>
          <span className="num text-[22px] font-black leading-none text-ink">{order ? `#${order.number}` : L("جديد", "New")}</span>
        </button>
      </div>
      {chKind === "dine_in" && !cashierPicksTable(hall) ? (
        pagerOn ? (
          <button type="button" onClick={() => (check || draft.mode === "dine_in" ? setDlg("pager") : null)} disabled={!check && draft.mode !== "dine_in"} className={chip}>
            <BellRing /> <span className="num truncate">{(check ? order?.pager : draft.pager) ? `بيجر ${check ? order?.pager : draft.pager}` : L("اختار رقم البيجر", "Pick the pager")}</span>
          </button>
        ) : hall.system === "semi" ? (
          <span className={cn(chip, "text-muted")}><Users /> <span className="truncate">{L("الويتر هيحدد مكان الزبون", "The waiter places the guest")}</span></span>
        ) : null
      ) : chKind === "dine_in" ? (
        <div className="flex gap-2">
          <button type="button" onClick={() => setDlg(check ? "moveTable" : "table")} className={cn(chip, "flex-1")}>
            <LayoutGrid /> <span className="truncate">{tableLabel ? `${L("ترابيزة", "Table")} ${tableLabel}` : L("اختار الترابيزة", "Pick a table")}</span>
          </button>
          <button type="button" onClick={() => setDlg("guests")} className={chip} aria-label={L("عدد الأفراد", "Guests")}>
            <Users /> <span className="num">{guests}</span>
          </button>
        </div>
      ) : chKind === "aggregator" ? (
        <button type="button" onClick={() => (setCodeVal(orderRef ?? ""), setDlg("code"))} className={chip}>
          <Hash /> <span className="num truncate">{orderRef ? `${L("كود الطلب", "Order code")}: ${orderRef}` : L("اكتب كود الطلب", "Enter the order code")}</span>
        </button>
      ) : chKind === "delivery" ? (
        <button type="button" onClick={() => setDlg("customer")} className={chip}>
          <Bike /> <span className="truncate">{delivery?.address ? [delivery.area || delivery.address, driverName].filter(Boolean).join(" · ") : L("بيانات التوصيل", "Delivery details")}</span>
        </button>
      ) : null}
      {check && order ? (
        <button type="button" onClick={() => setNoteOpen(true)} className={cn(chip, order.note ? "border-brass/60 bg-brass-soft text-brass-text" : "text-muted")} aria-label={L("ملاحظة الطلب", "Order note")}>
          <StickyNote /> <span className="truncate">{order.note || L("ملاحظة للطلب كله", "Note for the whole order")}</span>
        </button>
      ) : null}
      {check && profile.pos.loyaltyAtPos ? (
        <button type="button" onClick={() => setLoyOpen(true)} className={cn(chip, loy ? "border-brass/60 bg-brass-soft text-brass-text" : "text-muted")} aria-label={L("الولاء والنقاط", "Loyalty")}>
          <Award /> <span className="truncate">{loy ? (loy.burnPoints ? L(`${loy.name} · −${loy.burnPoints} نقطة`, `${loy.name} · −${loy.burnPoints} pts`) : loy.rewardName ? `${loy.name} · ${loy.rewardName}` : loy.name) : L("عضو ولاء", "Loyalty member")}</span>
        </button>
      ) : null}
    </div>
  );

  const ticketPanel = (
    <TicketPanel
      check={live ? check : null}
      orders={orders}
      items={live ? items : []}
      header={header}
      busy={busy}
      className="@container h-full"
      printFailed={kitchenIssues.failedItems}
      eta={eta}
      incomplete={incomplete}
      onLine={(it) => {
        if (blockedOut()) return;
        // a line not sent yet opens the extras, edits and notes straight away; a sent one opens void/discount
        const mi = it.status === "new" ? menu.items.find((x) => x.id === it.itemId) : undefined;
        if (mi) return (setEditLine(it), setModItem(mi));
        setLineTab("edit");
        setLineItem(it);
      }}
      onLineDiscount={(it) => !blockedOut() && (setLineTab("discount"), setLineItem(it))}
      onSwipe={(it) => {
        if (!check || blockedOut() || cancelByLast(it)) return;
        if (it.status === "new") void run(() => setLineQty(db, check.id, it, 0));
        else (setLineTab("void"), setLineItem(it));
      }}
      onToGo={(it) => check && !blockedOut() && void run(() => db.update("orderItems", it.id, { toGo: !it.toGo }))}
      onQty={(it, q) => check && !blockedOut() && !(q <= 0 && cancelByLast(it)) && void run(() => setLineQty(db, check.id, it, q))}
      onSend={() => void send()}
      onResend={may("pos.resend", "view") ? () => void resend() : undefined}
      onFire={(c) => void fire(c)}
      onHold={() => void hold()}
      onPay={() => pay()}
      payWith={owner.mine ? null : owner.ownerName}
      onDiscount={() => !blockedOut() && setDlg("discount")}
      onPromo={() => !blockedOut() && setDlg("promo")}
      onSplit={() => setDlg("split")}
      onTransfer={() => setDlg("transfer")}
      onMerge={() => setDlg("merge")}
      onChannel={() => setDlg("channel")}
      onPrebill={() => void prebill()}
      onDiscard={() => void discard()}
      onGuests={() => setDlg("guests")}
    />
  );

  const itemCount = items.filter((i) => i.status !== "void").reduce((a, i) => a + i.qty, 0);

  return (
    <div className={wide ? "-mx-1.5 -mt-1.5 -mb-2 flex min-h-0 flex-col" : zoom !== 1 ? "-mx-4 -mt-5 -mb-10 flex min-h-0 flex-col md:-mx-6 md:-mt-6 md:-mb-10 xl:-mx-8" : "-mx-4 -mt-5 -mb-10 flex h-[calc(100dvh-5rem-env(safe-area-inset-bottom))] min-h-0 flex-col md:-mx-6 md:-mt-6 md:-mb-10 md:h-[calc(100dvh-4rem)] xl:-mx-8"}
      style={wide || zoom !== 1 ? { zoom, height: `calc((100dvh - ${wide ? "0px" : typeof window !== "undefined" && window.innerWidth >= 768 ? "4rem" : "5rem - env(safe-area-inset-bottom)"}) / ${zoom})` } : undefined}>
      <KitchenPrintAlerts issues={kitchenIssues.issues} retry={kitchenIssues.retry} dismiss={kitchenIssues.dismiss} />
      {cashWarn ? (
        <Link to="/pos/shift" className={cn("block shrink-0 px-4 py-1.5 text-center text-[13px] font-semibold", cashWarn === "max" ? "bg-danger text-white" : "bg-warn-soft text-warn")}>
          {cashWarn === "max" ? L("⚠ الكاش في الصندوق وصل الحد الأقصى: لازم يترحّل للخزينة", "⚠ Cash hit the maximum: transfer to the safe") : L("الكاش في الصندوق كتير: رحّل للخزينة", "Cash is high: transfer to the safe")}
        </Link>
      ) : null}
      {/* toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface/70 px-3 py-2 backdrop-blur md:px-4">
        <Button size="sm" variant="brass" icon={<Plus className="size-4" />} onClick={() => leave(askChannel)}>
          {L("طلب جديد", "New")}
        </Button>
        {/* فواتير مفتوحة: القنوات بقت فلتر جوه الشاشة بعددها */}
        <Button size="sm" variant="secondary" icon={<ClipboardList className="size-4" />} onClick={() => (setChFilter(null), setDlg("checks"))}>
          {L("فواتير مفتوحة", "Open bills")} <span className="num rounded-full bg-primary-soft px-1.5 text-[12px] text-primary">{rows.length}</span>
        </Button>
        {captain ? null : <Button size="sm" variant="secondary" icon={<ReceiptText className="size-4" />} onClick={() => setDlg("closed")}>
          {L("فواتير مغلقة", "Closed bills")}
        </Button>}
        {/* طلبات التوصيل: زر ثابت فوق */}
        {captain ? null : <Button size="sm" variant="secondary" icon={<Bike className="size-4" />} onClick={() => setDlg("deliveries")}>
          {L("طلبات التوصيل", "Deliveries")} {openDeliveries ? <span className="num rounded-full bg-primary-soft px-1.5 text-[12px] text-primary">{openDeliveries}</span> : null}
          {openDeliveries ? <span className="rounded-full bg-brass px-2 text-[12px] font-bold text-black" title={L("المطلوب تحصيله من الفواتير المفتوحة بعد خصم نصيب مقدم الخدمة", "To collect")}>{L("للتحصيل", "Collect")} <span className="num">{formatMoney(deliveryCollect as Units, { lang })}</span></span> : null}
        </Button>}
        <KitchenStrip onOpen={(c) => (c.id === activeId ? undefined : leave(() => setActiveId(c.id)))} />
        <div className="flex-1" />
        <ScreenSize wide={wide} zoom={zoom} />
        <PrintStatusChip />
        <ShiftBranch />
        {/* إقفال اليوم: قفل جنب الوردية */}
        {entryOnly ? null : <DayCloseLock branchId={session.branchId} />}
        {shift ? (
          <Link to="/pos/shift" className="hidden items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] font-semibold text-ink-2 hover:bg-surface-2 sm:flex">
            <span className="size-2 rounded-full bg-ok" /> {L("وردية", "Shift")} · <span className="num">{device}</span>
          </Link>
        ) : entryOnly ? (
          <span className="hidden rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] font-semibold text-muted sm:inline">{captain ? L("كابتن أوردر", "Captain") : L("مساعد إدخال طلبات", "Order entry")} · {thisDev.data?.name}</span>
        ) : (
          <Button size="sm" variant="brass" icon={<Wallet className="size-4" />} onClick={() => setDlg("shift")}>
            {L("افتح وردية", "Open shift")}
          </Button>
        )}
        {/* KSA: ZATCA queue + B2B buyer instead of the ETA queue (country switch) */}
        {session.restaurant?.country === "SA" ? (
          <>
            {check ? (
              <button type="button" onClick={() => setBuyerOpen(true)} className={cn("hidden items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-semibold sm:flex", check.taxBuyer ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink-2 hover:bg-surface-2")}>
                <Building2 className="size-4" /> {check.taxBuyer ? check.taxBuyer.name.slice(0, 18) : "B2B"}
              </button>
            ) : null}
            <Link to="/pos/zatca" className="hidden items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] font-semibold text-ink-2 hover:bg-surface-2 sm:flex">
              <ReceiptText className="size-4" /> ZATCA
            </Link>
          </>
        ) : (
          <Link to="/pos/eta" className="hidden items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] font-semibold text-ink-2 hover:bg-surface-2 sm:flex">
            <ReceiptText className="size-4" /> ETA
          </Link>
        )}
        <BuyerDialog open={buyerOpen} onClose={() => setBuyerOpen(false)} check={check ?? null} />
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
          <MenuPanel ref={searchRef} cats={posCats} items={channelItems} counts={counts} onPick={pick} fame={fame} stock={stockOf} />
        </div>
        {!isMobile ? <aside aria-label={L("الشيك", "Check")} data-pos-ticket className="w-[340px] shrink-0 border-s border-line lg:w-[380px] 2xl:w-[420px]">{ticketPanel}</aside> : null}
      </div>

      {isMobile ? (
        <motion.button
          type="button"
          onClick={() => setDlg("ticket")}
          initial={false}
          animate={{ y: 0 }}
          className="mx-3 mb-2 flex h-14 shrink-0 items-center gap-3 rounded-2xl bg-ink px-4 text-bg shadow-sf-lg"
        >
          <span className="num grid size-8 place-items-center rounded-xl bg-white/15 text-[15px] font-bold">{itemCount}</span>
          <span className="flex-1 text-start font-semibold">{check ? `${L("الشيك", "Check")}${tableLabel ? ` · ${tableLabel}` : ""}` : L("الشيك فاضي", "Empty check")}</span>
          <AnimatedMoney value={live && check ? check.total : 0} className="text-[18px] font-semibold" />
        </motion.button>
      ) : null}
      {isMobile ? (
        <Dialog open={dlg === "ticket"} onClose={() => setDlg(null)} variant="bottom" hideClose className="h-[88dvh]">
          <div className="-mx-5 -mb-5 h-[calc(88dvh-2.5rem)]">{ticketPanel}</div>
        </Dialog>
      ) : null}

      {/* dialogs */}
      {check && profile.pos.loyaltyAtPos ? (
        <LoyaltyDialog open={loyOpen} onClose={() => setLoyOpen(false)} checkId={check.id} lines={loyLines} due={(check.total + (loy?.burnValue ?? 0)) as Units}
          channel={loyaltyChannel(order?.mode, channel?.kind === "aggregator")} branchId={check.branchId} attached={loy}
          onAttach={(a) => void attachLoyalty(a)} onDetach={() => void detachLoyalty()} />
      ) : null}
      <OrderNoteDialog open={noteOpen} onClose={() => setNoteOpen(false)} value={order?.note ?? ""} presets={profile.notes.orderNotes}
        onSave={(v) => { setNoteOpen(false); void ticket().then((t) => t && run(() => setTicketMeta(db, t, { note: v }))); }} />
      <ModifierSheet
        item={modItem}
        groups={menu.groups}
        mods={channelMods}
        quickNotes={notesFor(profile, menu.cats.find((c) => c.id === modItem?.categoryId)?.name, quickNotes)}
        guests={guests}
        seat={null}
        course={1}
        edit={editLine}
        onClose={() => (setModItem(null), setEditLine(null))}
        onAdd={(c) => {
          const it = modItem!;
          const line = editLine;
          setModItem(null);
          setEditLine(null);
          if (line && check && line.status !== "new") {
            const by = editBy.current;
            editBy.current = null;
            void run(async () => {
              await voidLine(db, check.id, line, EDIT_REASON, by, false);
              const o = orders.find((x) => x.id === line.orderId) ?? order;
              if (!o) return;
              await addLine(db, { orderId: o.id, checkId: check.id, items: [], tableId: check.tableIds[0] ?? null }, { item: it, modifiers: c.modifiers, qty: c.qty, notes: c.notes, seat: c.seat, course: c.course, separate: true }, menu.cats, menu.items);
              await sendNow(await ticket());
              toast({ title: L("اتعدل الصنف واتبعت للمطبخ", "Edited and sent to the kitchen"), tone: "success" });
            });
          } else if (line && check) void run(() => replaceLine(db, check.id, line, { ...c, item: it }, menu.items));
          else void add(it, c);
        }}
      />
      <LineSheet item={lineItem} guests={guests} startTab={lineTab} last={!!lineItem && isLastLine(lineItem)}
        onOptions={async (it) => {
          const mi = menu.items.find((x) => x.id === it.itemId);
          if (!mi) return;
          if (it.status === "new" && !mi.modifierGroupIds.length) return toast({ title: L("الصنف ده مالوش اختيارات", "No options on this item"), tone: "warn" });
          // a line already in the kitchen: approved like a void, then it comes back edited and the kitchen gets «تعديل»
          if (it.status !== "new") {
            const who = await approve({ kind: "void", afterSend: true }, L(`تعديل ${loc(it.name)} بعد ما دخل المطبخ`, `Edit ${loc(it.name)} after it was sent`));
            if (!who) return;
            editBy.current = who.id;
          }
          setLineItem(null);
          setEditLine(it);
          setModItem(mi);
        }}
        onClose={() => setLineItem(null)} onSave={onLineSave} onVoid={onLineVoid} onDiscount={onLineDiscount} />
      <Dialog open={chOpen} onClose={() => ((pendingItem.current = null), (pendingSheet.current = null), setChOpen(false))} size="sm" title={L("طلب جديد: اختار قناة البيع", "New order: pick the channel")}>
        <div className="grid gap-2 sm:grid-cols-2">
          {visibleChannels.map((c) => (
            <button key={c.id} type="button" onClick={() => startChannel(c)} className="flex h-16 flex-col items-start justify-center rounded-2xl border border-line bg-surface px-4 text-start hover:border-primary hover:bg-primary-soft">
              <span className="text-[16px] font-semibold">{c.name}</span>
              <span className="text-[12px] text-muted">{L(`سعر ${c.level}`, `Price ${c.level}`)}{c.tax ? L(" · ضريبة", " · tax") : ""}{c.service ? L(" · سيرفيس", " · service") : ""}</span>
            </button>
          ))}
        </div>
      </Dialog>
      <Dialog open={!!aggCh} onClose={() => ((pendingItem.current = null), (pendingSheet.current = null), setAggCh(null))} size="sm" title={L(`طلب ${aggCh?.name ?? ""}: اكتب كود الطلب`, `${aggCh?.name ?? ""} order: enter its code`)}
        footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => ((pendingItem.current = null), setAggCh(null))}>{L("إلغاء", "Cancel")}</Button><Button disabled={!aggRef.trim()} onClick={() => aggCh && startChannel(aggCh, aggRef.trim())}>{L("ابدأ الطلب", "Start")}</Button></div>}>
        <form onSubmit={(e) => { e.preventDefault(); if (aggCh && aggRef.trim()) startChannel(aggCh, aggRef.trim()); }}>
          <Input label={L("كود الطلب في التطبيق", "The app's order code")} dir="ltr" className="num" autoFocus value={aggRef} onChange={(e) => setAggRef(e.target.value)} />
        </form>
      </Dialog>
      <Dialog open={dlg === "cancel"} onClose={() => setDlg(null)} size="sm" title={L("إلغاء الطلب", "Cancel the order")}
        footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setDlg(null)}>{L("رجوع", "Back")}</Button><Button variant="danger" disabled={!cancelReason.trim() || cancelWaste === null} onClick={() => void cancelSent()}>{L("إلغاء الطلب", "Cancel order")}</Button></div>}>
        <form onSubmit={(e) => { e.preventDefault(); void cancelSent(); }} className="grid gap-3">
          <p className="text-[13.5px] text-muted">{L("الطلب دخل المطبخ: كل أصنافه هتتلغي وتتسجل في السجل، وتكلفتها تروح للهالك.", "The kitchen has it: every line is voided, logged, and its cost goes to waste.")}</p>
          <div className="flex flex-wrap gap-2">
            {[L("العميل لغى", "Customer cancelled"), L("طلب غلط", "Wrong order"), L("تأخير", "Delay")].map((r) => (
              <button key={r} type="button" onClick={() => setCancelReason(r)} className={cn("rounded-full border px-3 py-1.5 text-[13px] font-semibold", cancelReason === r ? "border-primary bg-primary/10 text-primary" : "border-line")}>{r}</button>
            ))}
          </div>
          <Input label={L("السبب", "Reason")} autoFocus value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
          <WasteChoice value={cancelWaste} onChange={setCancelWaste} />
          {paidOpen.length ? <p className="rounded-xl bg-warn-soft px-3 py-2 text-[13.5px] font-semibold text-warn">{L(`الطلب عليه دفعات بـ ${formatMoney(paidOpen.reduce((a, p) => a + p.amount, 0) as Units, { lang })}: هتترجع للعميل مع الإلغاء.`, "Its payments are refunded with the cancel.")}</p> : null}
        </form>
      </Dialog>
      <Dialog open={dlg === "discard"} onClose={() => setDlg(null)} size="sm" title={L("حذف الفاتورة", "Delete the bill")}
        footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setDlg(null)}>{L("رجوع", "Back")}</Button><Button variant="danger" disabled={!cancelReason.trim()} onClick={() => void discardWithReason()}>{L("احذف", "Delete")}</Button></div>}>
        <form onSubmit={(e) => { e.preventDefault(); void discardWithReason(); }} className="grid gap-3">
          <p className="text-[13.5px] text-muted">{L("الفاتورة ما دخلتش المطبخ. اكتب سبب الحذف وهيتسجل في السجل.", "The kitchen hasn't got it. Write why; it is logged.")}</p>
          <div className="flex flex-wrap gap-2">
            {[L("العميل لغى", "Customer cancelled"), L("طلب غلط", "Wrong order"), L("تجربة", "Test")].map((r) => (
              <button key={r} type="button" onClick={() => setCancelReason(r)} className={cn("rounded-full border px-3 py-1.5 text-[13px] font-semibold", cancelReason === r ? "border-primary bg-primary/10 text-primary" : "border-line")}>{r}</button>
            ))}
          </div>
          <Input label={L("سبب الحذف", "Reason")} autoFocus value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
        </form>
      </Dialog>
      <Dialog open={dlg === "code"} onClose={() => setDlg(null)} size="sm" title={L("كود الطلب في التطبيق", "The app's order code")}
        footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setDlg(null)}>{L("إلغاء", "Cancel")}</Button><Button onClick={() => void saveCode()}>{L("حفظ", "Save")}</Button></div>}>
        <form onSubmit={(e) => { e.preventDefault(); void saveCode(); }}>
          <Input label={L("كود الطلب", "Order code")} dir="ltr" className="num" autoFocus value={codeVal} onChange={(e) => setCodeVal(e.target.value)} />
        </form>
      </Dialog>
      <Dialog open={!!driverPay} onClose={() => setDriverPay(null)} size="sm" title={L("ادفع خدمة التوصيل للمندوب", "Pay the driver's delivery fee")}
        footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={reopenDrawer}>{L("افتح الصندوق تاني", "Open the drawer again")}</Button><Button onClick={() => setDriverPay(null)}>{L("دفعت", "Paid")}</Button></div>}>
        {driverPay ? (
          <div className="grid gap-2 text-center">
            <p className="text-[14px] text-ink-2">{L(`الطلب${driverPay.number != null ? ` #${driverPay.number}` : ""} اتدفع من غير كاش، فادفع للمندوب${driverPay.who ? ` ${driverPay.who}` : ""} خدمة التوصيل كاش من الصندوق`, "The order was paid without cash: pay the driver's fee in cash from the drawer")}</p>
            <p className="num text-[30px] font-bold">{formatMoney(driverPay.amount, { lang })}</p>
            <p className="text-[12.5px] text-muted">{L("المبلغ ده بيتخصم من عهدة الكاشير تلقائي.", "This amount comes off the cashier's float automatically.")}</p>
          </div>
        ) : null}
      </Dialog>
      <Dialog open={outAsk} onClose={() => setOutAsk(false)} size="sm" title={L("الطلب خرج مع المندوب", "The order is out for delivery")}
        footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setOutAsk(false)}>{L("لا", "No")}</Button><Button onClick={startAddOn}>{L("نعم، طلب جديد ملحق", "Yes, a new add-on order")}</Button></div>}>
        <p className="text-[14px]">{L("الطلب خرج وفي الطريق للزبون، فما ينفعش تضيف أو تعدل عليه. هل ترغب في عمل طلب جديد ملحق بنفس بيانات العميل؟", "The order left and is on its way to the customer, so it can't be changed. Start a new add-on order with the same customer details?")}</p>
      </Dialog>
      <Dialog open={dlg === "channel"} onClose={() => setDlg(null)} size="sm" title={L("تحويل الطلب لقناة بيع تانية", "Move the order to another channel")}>
        <div className="grid gap-2 sm:grid-cols-2">
          {visibleChannels.map((c) => (
            <button key={c.id} type="button" disabled={c.id === channel?.id} onClick={() => void moveToChannel(c)} className="flex h-16 flex-col items-start justify-center rounded-2xl border border-line bg-surface px-4 text-start hover:border-primary hover:bg-primary-soft disabled:border-primary disabled:bg-primary-soft disabled:opacity-70">
              <span className="flex items-center gap-1.5 text-[16px] font-semibold"><ArrowLeftRight className="size-4 text-primary" />{c.name}</span>
              <span className="text-[12px] text-muted">{c.id === channel?.id ? L("القناة الحالية", "Current") : L(`سعر ${c.level}`, `Price ${c.level}`)}</span>
            </button>
          ))}
        </div>
        <p className="mt-3 text-[12.5px] text-muted">{L("أسعار الأصناف بتتغير لسعر القناة الجديدة.", "Lines take the new channel's prices.")}</p>
      </Dialog>
      <TablePicker
        open={dlg === "table" || dlg === "moveTable" || dlg === "itemsToTable"}
        onClose={() => {
          setDlg(null);
          pendingItem.current = null;
        }}
        tables={session.branchId ? tables.filter((t) => t.branchId === session.branchId) : tables}
        zones={session.branchId ? zones.filter((z) => z.branchId === session.branchId) : zones}
        checks={openChecks}
        current={tableIds[0] ?? null}
        title={dlg === "moveTable" ? L("انقل الشيك لترابيزة", "Move check to table") : dlg === "itemsToTable" ? L("انقل الأصناف لترابيزة", "Move lines to table") : L("اختار الترابيزة", "Pick a table")}
        onPick={(t, c) => void onTable(t.id, c)}
      />
      <CustomerDialog
        open={dlg === "customer"}
        onClose={() => ((pendingItem.current = null), (afterCustomer.current = null), setDlg(null))}
        kind={chKind === "delivery" || kind === "delivery" ? "delivery" : kind === "pickup" ? "pickup" : "takeaway"}
        initial={{ customerId: check?.customerId ?? draft.customerId, delivery: order?.delivery ?? draft.delivery, deliveryFee: order?.deliveryFee ?? draft.deliveryFee, pickupAt: order?.pickupAt ?? draft.pickupAt, driverId: check ? order?.driverId ?? null : draft.driverId ?? null }}
        onDone={(r) => void onCustomer(r)}
        channelName={channel?.name ?? null}
      />
      <Dialog open={dlg === "guests"} onClose={() => setDlg(null)} size="sm" title={L("عدد الأفراد", "Guests")}>
        <div className="grid place-items-center gap-4 py-2">
          <Stepper
            value={guests}
            min={1}
            max={40}
            label={L("عدد الأفراد", "Guests")}
            onChange={async (n) => {
              if (check) {
                const t = await loadTicket(db, check.id);
                if (t) await setTicketMeta(db, t, { guests: n });
              } else setDraft((d) => ({ ...d, guests: n }));
            }}
          />
          <Button onClick={() => setDlg(null)}>{L("تمام", "Done")}</Button>
        </div>
      </Dialog>
      <DiscountDialog
        open={dlg === "discount"}
        onClose={() => setDlg(null)}
        base={check ? check.subtotal - items.reduce((a, i) => a + i.discount, 0) : 0}
        current={check?.discount ?? null}
        currentReason={check?.discountReason ?? null}
        limitPct={policy.discountApprovalPct}
        preview={preview}
        onApply={(d, r) => void applyDiscount(d, r)}
        onReward={hall.qr.on && hall.qr.reward.on ? redeemReward : undefined}
      />
      <PromoDialog
        open={dlg === "promo"}
        onClose={() => setDlg(null)}
        check={check}
        onAttachCustomer={async (customerId) => {
          const t = await loadTicket(db, check!.id);
          if (t) await run(() => setTicketMeta(db, t, { customerId }));
        }}
      />
      <SplitDialog
        open={dlg === "split"}
        onClose={() => setDlg(null)}
        items={items}
        total={check?.total ?? 0}
        price={price}
        onSplitChecks={async (groups) => {
          const t = await ticket();
          if (!t) return;
          const made = await run(() => splitIntoChecks(db, t, groups));
          setDlg(null);
          if (made) toast({ title: L(`اتعمل ${made.length} شيك جديد`, `${made.length} new check${made.length > 1 ? "s" : ""}`), description: L("تلاقيهم في الشيكات المفتوحة", "Find them under Open checks"), tone: "success", action: { label: L("افتح", "Open"), onClick: () => setDlg("checks") } });
        }}
        onShares={(amounts, labels) => {
          setShares({ amounts, labels });
          requireShift(() => void owner.guard("الدفع").then((ok) => ok && setDlg("pay")));
        }}
      />
      <PaymentDialog
        channelId={channel?.id ?? null}
        open={dlg === "pay"}
        onClose={() => setDlg(null)}
        check={check}
        payments={payments}
        shares={shares}
        tipsEnabled={settings?.tipsEnabled ?? true}
        delivery={payDelivery}
        busy={busy}
        onTender={tender}
        staff={buyer ? { name: buyer.profile.name, onAsk: (a) => { setStaffPart(a); setDlg("staffPay"); } } : null}
        staffOff={buyer && staffOffAmt > 0 && (!check?.discount || staffOffOn) ? {
          name: buyer.profile.name, pct: buyer.profile.pct, meal: staffCalc?.meal ?? 0, amount: staffOffAmt, on: staffOffOn,
          onToggle: () => {
            if (!check) return;
            if (staffOffOn) staffOffRemoved.current.add(staffOffKey); else staffOffRemoved.current.delete(staffOffKey);
            void run(() => applyStaffOff(!staffOffOn));
          },
        } : null}
        credit={customer?.creditOn ? { name: customer.name, onAsk: (a) => void askCustomerCredit(a) } : null}
        onVoid={(p) => void voidTender(p)}
        onComplete={() => void finish()}
        onLinkPaid={async () => {
          // pay-by-link: the gateway webhook (or the demo) already recorded the payment — close once it covers the check
          if (!check) return;
          const fresh = await db.get("checks", check.id);
          if (fresh && fresh.status !== "paid" && fresh.paid >= fresh.total) await finish();
        }}
      />
      <OpenPriceDialog item={openItem} onClose={() => setOpenItem(null)} onConfirm={(p, n) => void addOpenItem(p, n)} />
      <StaffPayDialog open={dlg === "staffPay"} onClose={() => setDlg("pay")} check={check} items={items} menu={menu.items} buyer={buyer} part={staffPart} onPaid={finishOrRest} shiftFrom={shift?.openedAt ?? null} />
      {closedDel ? (
        <CustomerDialog open={closedDelOpen} readOnly onClose={() => setClosedDelOpen(false)} kind="delivery" initial={closedDel} onDone={() => setClosedDelOpen(false)} channelName={closedDel.channelName} />
      ) : null}
      <PagerDialog open={dlg === "pager"} onClose={() => {
        const d = afterPager.current === "draft" ? pagerDraft.current : null;
        afterPager.current = null;
        pagerDraft.current = null;
        setDlg(null);
        if (d) void openWithPending(d); // skipped: the item tapped first still goes in; the number is asked again before the kitchen
      }} numbers={hall.pagers.numbers} busy={busyPagers(pagerOrders, pagerItems, order?.id, printOf(listsOf(mfgSettings), session.branchId).kitchenPrint)} current={(check ? order?.pager : draft.pager) ?? null} onPick={(n) => void onPager(n)} />
      <DeliveryBoard collect={deliveryCollect as Units} open={dlg === "deliveries"} onClose={() => setDlg(null)} customers={customers} drivers={drivers.map((d) => ({ id: d.id, name: d.name }))}
        onPick={(c, isOpenCheck) => (isOpenCheck ? (setDlg(null), c.id === activeId ? undefined : leave(() => setActiveId(c.id))) : void showClosed(c))} />
      <ClosedChecksDialog open={dlg === "closed"} onClose={() => setDlg(null)} onPick={(c) => void showClosed(c)} />
      <ReceiptDialog
        open={!!receipt}
        onClose={() => {
          setReceipt(null);
          setClosedDel(null);
          setClosed(null);
          if (check && check.status === "paid") newTicket(kind);
        }}
        model={receipt?.model ?? null}
        title={receipt?.title}
        etaError={receipt?.etaError}
        actions={
          closed && check?.status !== "paid" ? (
            <>
              {closedDel ? (
                <Button size="lg" variant="secondary" icon={<Bike className="size-5" />} onClick={() => setClosedDelOpen(true)}>
                  {L("بيانات التوصيل", "Delivery details")}
                </Button>
              ) : null}
              <Button size="lg" variant="secondary" icon={<Wallet className="size-5" />} onClick={() => void openClosedAct("pay")}>{L("تعديل طريقة الدفع", "Payment method")}</Button>
              <Button size="lg" variant="danger" icon={<RotateCcw className="size-5" />} onClick={() => void openClosedAct("refund")}>{L("إرجاع", "Refund")}</Button>
            </>
          ) : check?.status === "paid" ? (
            <Button size="lg" variant="secondary" icon={<Plus className="size-5" />} onClick={() => (setReceipt(null), newTicket(kind))}>
              {L("طلب جديد", "New order")}
            </Button>
          ) : null
        }
      />
      {closed ? (
        <>
          <EditPayDialog open={closedAct === "pay"} onClose={() => setClosedAct(null)} sale={closed.sale} payments={closed.payments}
            onDone={async (r) => {
              setClosedAct(null);
              const ps = await db.list("payments", { where: { checkId: closed.check.id } });
              setClosed({ ...closed, sale: r, payments: ps });
              if (receiptSrc) setReceipt((x) => (x ? { ...x, model: withPickup(receiptSrc.fromReceipt(r, closed.check, closed.orders, ps, null, null), closed.orders) } : x));
            }} />
          <RefundBillDialog open={closedAct === "refund"} onClose={() => setClosedAct(null)} sale={closed.sale} returns={closed.returns} payments={closed.payments} shiftOpen={!!shift} onRefund={(p, o, r, f) => void doClosedRefund(p, o, r, f)} />
        </>
      ) : null}
      <OpenChecksDialog open={dlg === "checks"} onClose={() => (setDlg(null), setChFilter(null))} rows={rows} channels={openByChannel.map(({ c, n }) => ({ id: c.id, name: c.name, n }))} channelOf={(r) => (r.order ? channelFor(settings, r.order)?.id ?? null : null)} initialChannel={chFilter} title={L("فواتير مفتوحة", "Open bills")} activeId={activeId} onPick={(c) => (setDlg(null), setChFilter(null), c.id === activeId ? undefined : leave(() => setActiveId(c.id)))} />
      <Dialog open={!!leaveAsk} onClose={() => setLeaveAsk(null)} size="sm" title={L("الطلب لسه ما دخلش المطبخ", "This order hasn't gone to the kitchen")}
        footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => { const a = leaveAsk; setLeaveAsk(null); a?.next(); }}>{L("متابعة", "Continue")}</Button><Button icon={<ChefHat className="size-4" />} onClick={() => void sendThenLeave()}>{L("دخّله المطبخ", "Send to kitchen")}</Button></div>}>
        <p className="text-[14px] text-muted">{L(`فيه ${items.filter((i) => i.status === "new").length} صنف في الطلب ده لسه ما اتبعتش للمطبخ.`, "Some lines of this order were not sent to the kitchen yet.")}</p>
      </Dialog>
      <OpenChecksDialog
        open={dlg === "merge"}
        onClose={() => setDlg(null)}
        rows={rows}
        activeId={null}
        exclude={check?.id ?? null}
        title={L("دمج مع شيك", "Merge with check")}
        onPick={async (c) => {
          if (!check) return;
          setDlg(null);
          await run(() => mergeChecks(db, check, c));
          toast({ title: L("الشيكين اندمجوا", "Checks merged"), tone: "success" });
        }}
      />
      <TransferDialog
        open={dlg === "transfer"}
        onClose={() => setDlg(null)}
        items={items}
        rows={rows}
        exclude={check?.id ?? null}
        onMoveTable={() => setDlg("moveTable")}
        onToTable={(moves) => {
          pendingMoves.current = moves;
          setDlg("itemsToTable");
        }}
        onToCheck={async (moves, target) => {
          const t = await ticket();
          if (!t) return;
          setDlg(null);
          await run(() => moveItems(db, t, target, moves));
          toast({ title: L("الأصناف اتنقلت", "Lines moved"), tone: "success" });
        }}
      />
      <OpenShiftDialog
        open={dlg === "shift"}
        onClose={() => setDlg(null)}
        device={device}
        onOpened={() => {
          setDlg(null);
          const next = afterShift.current;
          afterShift.current = null;
          if (next) setTimeout(next, 50);
        }}
      />
      <span className="sr-only" aria-live="polite">
        {check ? `${L("الإجمالي", "Total")} ${formatMoney(check.total, { lang })}` : ""}
      </span>
    </div>
  );
}

/** عرض كامل + تكبير وتصغير: بيتحفظ على الجهاز ده */
function ScreenSize({ wide, zoom }: { wide: boolean; zoom: number }) {
  const btn = "grid h-8 min-w-8 place-items-center rounded-full px-1.5 text-[13px] font-bold text-ink-2 hover:bg-surface-2 disabled:opacity-40";
  return (
    <div className="flex items-center rounded-full border border-line bg-surface" dir="ltr">
      <button type="button" className={btn} aria-label="تصغير" title="تصغير" onClick={() => stepZoom(-1)} disabled={zoom <= 0.7}><Minus className="size-4" /></button>
      <button type="button" className={`${btn} num`} title="الحجم العادي" onClick={resetZoom}>{Math.round(zoom * 100)}%</button>
      <button type="button" className={btn} aria-label="تكبير" title="تكبير" onClick={() => stepZoom(1)} disabled={zoom >= 1.5}><Plus className="size-4" /></button>
      <button type="button" className={btn} aria-label={wide ? "رجوع للشكل العادي" : "عرض كامل"} title={wide ? "رجوع للشكل العادي" : "عرض كامل"} onClick={() => setWide(!wide)}>{wide ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}</button>
    </div>
  );
}

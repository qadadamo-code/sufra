# Sufra OS — gap audit (stores, cash, custody, printing + the full catalogue)

Audit of `sufra-os` (branch `dev`, 2026-12-09) against the owner's list (stores, the cash box, cash, العهدة, printing, storage) and every item of `docs/sufra-os-feature-catalogue.md`. Status: **done** / **partial** / **missing**, *before → after* this pass. Paths are under `sufra-os/src/modules/` unless they start with `src/`, `supabase/` or `lib/`.

## Summary

| Scope | Items | Before | After |
|---|---|---|---|
| Owner focus — Stores & inventory | 20 | 10 done · 6 partial · 4 missing | 18 done · 2 partial · 0 missing |
| Owner focus — Cash management | 10 | 8 done · 1 partial · 1 missing | 9 done · 1 partial · 0 missing |
| Owner focus — Custody (العهدة) | 13 | 0 done · 5 partial · 8 missing | 13 done · 0 partial · 0 missing |
| Owner focus — Printing | 11 | 5 done · 4 partial · 2 missing | 9 done · 1 partial · 1 missing |
| **Owner focus total** | **54** | **23 done · 16 partial · 15 missing** | **49 done · 4 partial · 1 missing** |
| Catalogue (all 222 items) | 222 | 147 done · 50 partial · 25 missing | 151 done · 46 partial · 25 missing |
| Catalogue `must` | 143 | 119 done · 24 partial · 0 missing | 121 done · 22 partial · 0 missing |
| Catalogue `should` | 61 | 26 done · 21 partial · 14 missing | 28 done · 19 partial · 14 missing |
| Catalogue `later` | 18 | 2 done · 5 partial · 11 missing | 2 done · 5 partial · 11 missing |

What stays missing/partial is mostly what needs the owner's accounts or contracts (WhatsApp Business, aggregator APIs, card terminals, ETA signer, ZATCA listing), hardware (scale, customer display, caller-ID), or belongs to the parallel floor / design / native agents.

## Part A — the owner's list

### Stores & inventory

| Feature | Tag | Before | After | Where | Note |
|---|---|---|---|---|---|
| Multi-warehouse per branch (types cold/freezer/dry/supplies, keeper) | must | done | **done** | `cc/stores/Warehouses.tsx, cc/useCc.ts` |  |
| Raw materials with storage/manufacturing units and conversions | must | done | **done** | `cc/catalog/RawMaterials.tsx, cc/lib.ts` |  |
| Stock movements: opening, damage/waste with reason+photo, transfer between warehouses | must | done | **done** | `cc/stores/Moves.tsx, inventory/stock.ts` |  |
| Inter-branch requisitions (طلب توريد: request → send with stickers → scan to receive) | must | done | **done** | `cc/stores/Requests.tsx, supply.ts, SupplyLabel.tsx` |  |
| Stock counts (full/partial, blind) with surplus/deficit posting | must | done | **done** | `cc/stores/Counts.tsx, finance/posting.ts` |  |
| Stocktake schedules (daily/weekly/monthly per warehouse, scope, overdue) | should | missing | **done** ✅ | `cc/stores/lots.ts (planStates), StoreExtras.tsx CountPlans` | new tab جدولة الجرد والفروقات |
| Count variance alerts (percent / value thresholds, flagged lines) | should | partial | **done** ✅ | `cc/stores/lots.ts countVariances, StoreExtras.tsx` | before: total variance only |
| Lots / batches with expiry, expired & expiring alerts, value at risk | should | partial | **done** ✅ | `cc/stores/lots.ts lotRows, StoreExtras.tsx Lots` | batches existed in data (classic inventory) but no cc screen |
| FEFO picking (pick list by first expiry, skips expired, records the pick) | should | missing | **done** ✅ | `cc/stores/lots.ts fefoPick, lotsOps.ts issueFefo` |  |
| Storage locations: shelves/bins inside a warehouse, item → bin lookup | should | missing | **done** ✅ | `cc/stores/StoreExtras.tsx Bins, lotsOps.ts saveBin` |  |
| Receiving with quality check (temperature chilled ≤5° / frozen ≤−18°, shelf life left, look; accept/reject per line; creates batches) | should | missing | **done** ✅ | `cc/stores/lots.ts qcCheck, lotsOps.ts saveQcReceipt, StoreExtras.tsx QcReceiving` |  |
| Label printing for stock: lot/expiry stickers and bin stickers with QR | should | partial | **done** ✅ | `cc/stores/LotLabel.tsx, cc/print/PrintingPage.tsx LabelsTab` | before: production/supply stickers only |
| Par levels / reorder points with suggested purchase request | should | partial | **done** ✅ | `cc/stores/lots.ts reorderRows, StoreExtras.tsx Reorder → Purchases.tsx prefill` | levels existed on items; no cc screen |
| Purchasing: purchase requests → receive → purchase invoice (stock enters with invoice) | must | done | **done** | `cc/stores/Purchases.tsx, finance/Purchases.tsx` |  |
| Returns to supplier (مرتجعات) with stock + journal | must | done | **done** | `finance/Purchases.tsx, purchaseOps.ts` |  |
| Supplier price lists & price history | must | done | **done** | `finance/SupplierPrices.tsx` |  |
| Costing: last / average / FIFO / standard, recipe cost, food cost % | must | done | **done** | `finance/valuation.ts, cc/recipes, finance/MenuAnalysis.tsx` |  |
| Waste / staff meal logging with reasons | must | done | **done** | `cc/stores/Moves.tsx, finance/posting.ts` |  |
| Approval workflow for purchase requests / transfers | must | partial | **partial** | `cc/stores/Purchases.tsx (purchase.handle), Requests.tsx` | handled by responsible role, no multi-step approval |
| Supplier portal / marketplace ordering | later | partial | **partial** | `inventory/marketplace (classic, not shipped in cc)` | needs supplier onboarding |

### Cash management

| Feature | Tag | Before | After | Where | Note |
|---|---|---|---|---|---|
| Tills per device with opening float, paid-in/out, no-sale, blind close, over/short, X/Z | must | done | **done** | `pos/ShiftPage.tsx, pos/zDetail.ts` |  |
| Multi-till per device / device registry & box settings | must | done | **done** | `cc/devices/DeviceList.tsx, BoxSettings.tsx` |  |
| Safe / treasury accounts, receipts & payments vouchers, transfers | must | done | **done** | `finance/Treasury.tsx, treasury.ts` |  |
| Till ↔ safe moves with receipt in safe by PIN, in-transit, manual posting approval | must | done | **done** | `finance/SafeMoves.tsx, pos/safeMoves.ts` |  |
| Safe / till count by denominations with variance posted to فروق خزينة | must | done | **done** | `finance/Treasury.tsx CashCount, treasuryOps.ts postCashCount` |  |
| Business-day close separate from calendar day, day report | must | done | **done** | `pos/dayClose.ts, finance/DayClose.tsx` |  |
| Bank deposits & bank reconciliation (statement import, auto-match) | must | done | **done** | `finance/Treasury.tsx, treasury.ts bankRecon` |  |
| Cash drawer events (no-sale, paid-in/out) linked to camera footage | should | done | **done** | `ops/cameras/events.ts, EventsView.tsx` |  |
| Petty cash (imprest box per branch): vouchers with receipt photo, approval over limit, replenishment to ceiling, low-balance alert | must | missing | **done** ✅ | `cc/custody/model.ts fundStatus/replenishPlan, ops.ts openFund/addVoucher/postVoucher/replenishFund, OtherPages.tsx PettyCash` | journal: Dr expense / Cr box; Dr box / Cr safe |
| Cash flow / liquidity view (tills, safe, bank, pending) | must | partial | **partial** | `finance/Dashboard.tsx, Reports.tsx` | no gateway/aggregator pending payouts |

### Custody (العهدة)

| Feature | Tag | Before | After | Where | Note |
|---|---|---|---|---|---|
| Cash custody given to an employee (request → approval over limit → issue from treasury) | must | partial | **done** ✅ | `cc/custody/ops.ts requestCustody/issueCustody, forms.tsx IssueDialog` | before: finance StaffMoves custody.give for payroll employees only, no request/approval |
| Spend with receipts: multi-line claim (account, vendor, invoice no.) + receipt photos, approval, journal | must | partial | **done** ✅ | `cc/custody/ops.ts submitClaim/approveClaim, forms.tsx ClaimDialog` | before: one-line custody.spend, no photos/approval |
| Return / final settlement closing the custody | must | partial | **done** ✅ | `cc/custody/ops.ts returnCash/settleCustody` |  |
| Per-employee custody balance from the books + statement (issued / spent / returned / pending / open / overdue) | must | partial | **done** ✅ | `cc/custody/model.ts custodyLedger/memberStatements, CashPages.tsx CustodySummary` |  |
| Approval rules: max per employee, approve-above, photo-above, settle days, block when overdue | must | missing | **done** ✅ | `cc/custody/model.ts CustodyRules, OtherPages.tsx CustodyRulesPage` |  |
| Overdue custody alerts | should | missing | **done** ✅ | `cc/custody/model.ts overdueCustody` |  |
| Employee self-service: عهدتي (own balance, file receipts from phone) | should | missing | **done** ✅ | `cc/custody/CashPages.tsx MyCustody` |  |
| Custody approvals in the approvals inbox + menu badge for approvers | should | missing | **done** ✅ | `cc/custody/CustodyApprovals.tsx, approvals/ApprovalsPage.tsx, custody/tabs.tsx` |  |
| Asset/equipment custody register (uniforms, tablets, keys, radios, tools; serial, value, qty, photo) | must | partial | **done** ✅ | `cc/custody/ops.ts saveAssetItem, OtherPages.tsx AssetCustody` | before: HR clearance checklist text only |
| Handover with signature pad and/or employee PIN, condition and photos, due-back date | must | missing | **done** ✅ | `cc/custody/bits.tsx SignaturePad/PinConfirm, ops.ts handOver` |  |
| Return with condition, photos, signature; damaged / lost with charge to employee (journal) | must | missing | **done** ✅ | `cc/custody/ops.ts takeBack/markLost` |  |
| Alerts on leaving staff (stopped user or HR end-of-service) still holding cash or assets | must | missing | **done** ✅ | `cc/custody/model.ts leaverAlerts` |  |
| Overdue asset returns | should | missing | **done** ✅ | `cc/custody/model.ts overdueReturns` |  |

### Printing

| Feature | Tag | Before | After | Where | Note |
|---|---|---|---|---|---|
| Printers per branch (receipt / kitchen / label), IP, paper size | must | done | **done** | `cc/print/PrinterList.tsx, setup.ts` |  |
| Routing: kitchen printers per menu category (multi), default printer, linked options | must | done | **done** | `cc/print/setup.ts kitchenRoutes/printersFor` |  |
| Backup printer with automatic re-route after N seconds | must | done | **done** | `cc/print/status.tsx, PrinterList.tsx backupId` |  |
| Routing table view + 'what if this printer is down' simulation, printers without backup | should | missing | **done** ✅ | `cc/print/log.ts routingTable/liveTarget/noBackup, PrintingPage.tsx RoutingTab` |  |
| Copies per job | must | partial | **partial** | `cc/print/station.tsx (copies), reprint copies` | no per-printer default copies setting |
| Receipt / kitchen ticket / void slip templates and designer | must | done | **done** | `cc/print/KitchenTicket.tsx, alerts.ts, settings/invoice` |  |
| Cloud print station (PC program printing every job by IP), station alerts | must | done | **done** | `cc/print/station.tsx, cc/station` |  |
| Printer health / status (success rate, failures, waiting, last error, median time) + test print | should | partial | **done** ✅ | `cc/print/log.ts printerHealth, PrintingPage.tsx HealthTab, TestPrint.tsx` | before: status dot on POS only |
| Print log with reprint-with-reason audit (who/when/why, copies; reprints per person) | should | partial | **done** ✅ | `cc/print/PrintingPage.tsx LogTab, log.ts reprintsBy, cc_docs kind reprint` | before: safe-move receipt reprint only |
| Label / sticker printing (expiry, supply, lot, bin) | should | partial | **done** ✅ | `cc/costing/Label.tsx, cc/stores/LotLabel.tsx` |  |
| Routing by order type/channel (dine-in vs delivery printer) | should | missing | **missing** | `—` | needs POS send path change (pos module, not in this pass) |

## Part B — every catalogue item

### 0. Platform, account & roles

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Multi-tenant org → brands → branches → devices | must | done | **done** | data/types.ts, cc/stores/Branches.tsx, cc/devices |
| Owner sign-up + onboarding wizard, Excel menu import | must | partial | **partial** | platform/, cc/catalog/Import.tsx |
| Roles & permissions matrix, each sensitive action a permission | must | done | **done** | auth/permissions.ts, cc/perms.ts, cc/access.ts (+custody/stores/print perms) |
| Staff PIN login, fast switching, auto-lock | must | done | **done** | pages/PinLoginPage, shell/AppShell |
| Manager override PIN, audit-logged | must | done | **done** | auth/approval.tsx |
| Full audit log with before/after | must | done | **done** | settings/history, 0017_history |
| Arabic & English RTL, bilingual names | must | done | **done** | i18n/ |
| Device management (register/revoke, online) | must | done | **done** | cc/devices |
| 2FA for owner/admin, login history | should | missing | **missing** | — |
| Subscription & billing for Sufra | should | partial | **partial** | platform/ |
| Public API, webhooks, marketplace | later | missing | **missing** | — |
| KSA data residency | later | missing | **missing** | infra |

### 1. POS / cashier

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Order types with own price lists & tax/service rules | must | done | **done** | cc/finance/SalesChannels.tsx, pos |
| Order source tagging | must | done | **done** | data/types.ts OrderSource |
| Drive-thru mode | should | missing | **missing** | — |
| Call-centre mode (caller lookup, address book, nearest branch) | should | done | **done** | cc/callcenter |
| Self-order kiosk | later | done | **done** | cc/kiosk |
| Categories, items, sizes, images, bilingual, calories | must | done | **done** | cc/menu |
| Modifier groups (min/max, nested, no/extra/light) | must | done | **done** | cc/menu/OptionGroups.tsx |
| Combos with choice slots | must | done | **done** | cc/menu, inventory combos |
| Price per branch / order type / time | must | partial | **partial** | cc/menu/menuBranch.tsx, PriceTable.tsx |
| Open-price / open item, permission-controlled | must | partial | **partial** | pos |
| Item & line notes | must | done | **done** | cc/menu notes |
| Allergen tags & dietary icons | should | done | **done** | menu ItemEditor |
| Weighted items with scale | should | missing | **missing** | — |
| Menu scheduling / day-parts / Ramadan | should | partial | **partial** | menu availability windows |
| Seats & covers | must | done | **done** | pos, floor |
| Courses with hold & fire | must | done | **done** | kitchen TicketCard, floor |
| Send to kitchen incremental + re-send with reason | must | done | **done** | cc/print/alerts.ts, access pos.resend |
| Hold/park & recall | must | done | **done** | pos |
| Repeat item, qty keypad, search & barcode | must | done | **done** | pos MenuPanel, cc/Scanner.tsx |
| Split bill by item/seat/even/amount | must | done | **done** | pos/components/SplitDialog.tsx |
| Merge/transfer tables & items | must | done | **done** | pos, floor |
| Pre-bill print | must | done | **done** | pos |
| Service charge per order type/branch | must | done | **done** | settings tax |
| Discounts with reasons, limits, approval | must | done | **done** | pos DiscountDialog, perms pos.discount |
| Void before/after send with approval + void ticket | must | done | **done** | perms pos.void, cc/print/alerts.ts |
| Refund linked to invoice, credit note, stock back | must | done | **done** | pos ClosedBillActions, posSync.ts |
| Comp items with reason | must | done | **done** | auth Action comp |
| Tips & pooling | must | partial | **partial** | pos tips, hr |
| Multiple tenders incl. house account | must | done | **done** | finance payMethods, customerCredit |
| Change calc, quick cash, multi-currency | must | done | **done** | pos PaymentDialog, finance/currency.ts |
| Customer AR account with limit & statement | must | done | **done** | finance/Customers.tsx, customerCredit.ts |
| Card terminal integration / SoftPOS | should | missing | **missing** | needs provider contracts |
| Cash drawer kick + no-sale log | must | done | **done** | pos/drawer.ts, ShiftPage |
| Shift float, paid in/out, blind close, over/short | must | done | **done** | pos/ShiftPage.tsx |
| X / Z reports | must | done | **done** | pos/zDetail.ts |
| Business-day close | must | done | **done** | pos/dayClose.ts |
| Offline mode & queued sync | must | partial | **partial** | data/supabase outbox |
| Printer routing, copies, Arabic raster | must | done | **done** | cc/print (+ routing table) |
| Printer failover + alert | must | done | **done** | cc/print/status.tsx (+ health page) |
| Customer-facing display | should | missing | **missing** | — |
| Hardware support (Sunmi, scanner, scale) | should | partial | **partial** | cc/Scanner.tsx |
| Caller-ID box | later | missing | **missing** | — |

### 2. Floor & reservations

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Floor plan editor | must | done | **done** | modules/floor |
| Table states with colours | must | done | **done** | floor |
| Table timers | must | done | **done** | floor |
| Merge/unmerge/split tables | must | done | **done** | floor |
| Waiter assignment by section | must | done | **done** | floor SectionsPanel |
| Turn-time analytics | should | partial | **partial** | floor/FloorReports.tsx |
| Live host view | should | done | **done** | cc/host, floor |
| Reservations book + timeline | must | done | **done** | reservations |
| Online booking page | must | done | **done** | reservations/BookingPage.tsx |
| WhatsApp confirmations/reminders | must | partial | **partial** | messaging (needs WABA) |
| Deposits / prepayment | should | partial | **partial** | payments pay links |
| No-show handling | should | partial | **partial** | reservations |
| Waitlist | must | done | **done** | reservations/Waitlist.tsx |
| Reserve with Google / Eat App | later | missing | **missing** | — |
| Server rotation | later | missing | **missing** | — |

### 3. Kitchen (KDS)

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| KDS per station with routing | must | done | **done** | modules/kitchen |
| Ticket details incl. modifiers, allergens | must | done | **done** | kitchen/TicketCard.tsx |
| Bump & recall | must | done | **done** | kitchen |
| Ticket aging colours + sound | must | done | **done** | kitchen/kds.ts |
| Course awareness, rush/VIP | must | done | **done** | kitchen |
| Expo / pass screen | must | done | **done** | kitchen views, cc/hall |
| 86 items | must | done | **done** | menu availability |
| Void/modify shown clearly | must | done | **done** | kitchen, print alerts |
| Prep times per item | should | partial | **partial** | kitchen/autoTime.ts |
| All-day view | should | done | **done** | kitchen/kds.ts |
| Kitchen performance report | should | partial | **partial** | kitchen/review.ts |
| Customer order-status board | should | done | **done** | cc/hall (pickup screen) |
| Cheap Android TV / bump bar | should | done | **done** | kitchen KdsKiosk |
| Recipe card / video on tap | later | missing | **missing** | — |

### 4. Waiter & guest

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Waiter app | must | done | **done** | cc/waiter |
| QR table ordering | must | done | **done** | guest/TablePage.tsx |
| QR menu-only mode | must | done | **done** | guest QrSettings |
| Call-waiter requests | must | done | **done** | guest, cc/services |
| Pay at table with split + tip | must | done | **done** | guest/split.ts, pay |
| Post-visit feedback with alerts | must | done | **done** | marketing/ReviewsPage.tsx |
| Guest identification (phone + OTP) | should | partial | **partial** | guest |
| Group ordering | should | missing | **missing** | — |
| Upsell prompts | should | partial | **partial** | — |
| Handheld card payment (SoftPOS) | later | missing | **missing** | — |

### 5. Online ordering & delivery

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Own ordering web app (PWA) | must | done | **done** | guest/OnlinePage.tsx |
| Delivery zones on map with fees | must | done | **done** | delivery/ZonesPage.tsx |
| Address capture with pin | must | done | **done** | guest checkout |
| Order acceptance screen | must | done | **done** | delivery/InboxPage.tsx |
| Order status pipeline | must | done | **done** | guest/stages.ts |
| Driver app (COD, proof, cash in hand) | must | done | **done** | cc/driver, delivery/DriverApp.tsx |
| Driver assignment & batching | must | done | **done** | delivery/assign.ts, cc/dispatch |
| Live tracking link | must | done | **done** | guest/TrackPage.tsx |
| Driver cash settlement | must | done | **done** | delivery/SettlePage.tsx |
| Third-party fleet integration | should | missing | **missing** | needs contracts |
| Aggregator integrations (Talabat, HungerStation…) | must | partial | **partial** | delivery/aggregators.ts (manual intake) |
| Aggregator commission reconciliation | should | done | **done** | finance/DeliveryRecon.tsx |
| Order status WhatsApp notifications | must | partial | **partial** | delivery/notify.ts (needs WABA) |
| Customer order history & re-order | should | partial | **partial** | guest |
| Catering / bulk pre-orders | later | missing | **missing** | — |

### 6. WhatsApp

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Meta Business verification & WABA | must | partial | **partial** | owner-side |
| Route: Cloud API or BSP | must | partial | **partial** | messaging/SettingsPage.tsx |
| Template approval flow | must | partial | **partial** | messaging/Templates.tsx |
| otp_login template | must | partial | **partial** | messaging |
| Order templates | must | done | **done** | messaging/Templates.tsx |
| Payment templates | must | done | **done** | messaging |
| Reservation templates | must | done | **done** | messaging |
| Feedback request | must | done | **done** | messaging |
| Loyalty templates | should | done | **done** | messaging |
| Marketing templates | should | done | **done** | messaging |
| Staff/internal templates | should | partial | **partial** | messaging |
| Shared inbox / WhatsApp ordering | should | partial | **partial** | messaging/Inbox.tsx |
| Opt-in / opt-out, quiet hours, frequency cap | must | done | **done** | messaging/Consents.tsx |

### 7. CRM, loyalty & marketing

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Customer profile | must | done | **done** | customers/CustomerProfile.tsx |
| Customer lookup on POS | must | done | **done** | pos CustomerDialog |
| Segments incl. RFM | must | done | **done** | customers/SegmentsPage.tsx |
| Loyalty points | must | done | **done** | marketing/LoyaltyPage.tsx |
| Tiers | should | done | **done** | marketing loyalty |
| Stamp cards | must | done | **done** | marketing loyalty |
| Coupons / promo codes | must | done | **done** | marketing/PromotionsPage.tsx |
| Automatic promotions (BOGO, happy hour…) | must | done | **done** | marketing/PromotionsPage.tsx |
| Gift cards | must | done | **done** | marketing/GiftCardsPage.tsx |
| Wallet pass | should | partial | **partial** | marketing/LoyaltyPage.tsx |
| Campaigns over WhatsApp/SMS/push/email | must | partial | **partial** | marketing/CampaignsPage.tsx |
| Birthday offers | must | done | **done** | marketing/JourneysPage.tsx |
| Referral | should | done | **done** | customers crm.ts |
| Automated journeys | should | done | **done** | marketing/JourneysPage.tsx |
| Lead capture + consent | should | done | **done** | messaging consents |
| In-app ads (two kinds) | should | done | **done** | marketing/AdsPage.tsx, platform/ads.ts |
| Corporate / meal-plan subscriptions | later | missing | **missing** | — |
| Cross-restaurant customer app | later | missing | **missing** | — |

### 8. Inventory & purchasing

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Ingredients with units & conversions | must | done | **done** | cc/catalog/RawMaterials.tsx |
| Recipes / BOM, sub-recipes | must | done | **done** | cc/recipes |
| Real-time stock deduction on sale, reversed on void | must | done | **done** | inventory/deduct.ts |
| Warehouses incl. central kitchen | must | done | **done** | cc/stores, costing |
| Stock counts + variance report | must | partial | **done** ✅ | cc/stores/Counts.tsx + lots.ts countVariances |
| Waste / spoilage / staff meal | must | done | **done** | cc/stores/Moves.tsx |
| Transfers request → dispatch → receive | must | done | **done** | cc/stores/Requests.tsx |
| Suppliers, POs, GRN, invoices, returns | must | done | **done** | cc/stores/Purchases.tsx, finance/Purchases.tsx |
| Approval workflows for POs & transfers | must | partial | **partial** | purchase.handle / supply.handle |
| Costing (WAC, recipe, food cost %, theoretical vs actual) | must | done | **done** | finance/valuation.ts, StockRecon.tsx |
| Reorder points / par levels with suggested POs | should | partial | **done** ✅ | cc/stores/lots.ts reorderRows, StoreExtras Reorder |
| Batch / expiry tracking | should | partial | **done** ✅ | cc/stores/lots.ts, StoreExtras Lots/QcReceiving |
| Menu engineering | should | done | **done** | finance/MenuAnalysis.tsx |
| Supplier portal / marketplace | later | partial | **partial** | inventory/marketplace |

### 9. HR, attendance & payroll

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Employee file with documents & expiry alerts | must | done | **done** | cc/hr/EmployeeFile.tsx |
| Attendance | must | done | **done** | cc/hr/AttendanceTab.tsx |
| Shifts & scheduling | must | done | **done** | cc/hr, hr |
| Late/early/absence/overtime rules | must | done | **done** | cc/hr/lateness.ts |
| Leave with balances & approval | must | done | **done** | cc/hr/Requests.tsx |
| Advances (سلف) & loans | must | done | **done** | finance/Payroll.tsx |
| Payroll run | must | done | **done** | finance/payroll.ts |
| Egypt social insurance & tax | must | partial | **partial** | finance/payroll.ts (manual figures) |
| KSA GOSI | must | partial | **partial** | hr/lib |
| Sales-per-employee & labour % | should | partial | **partial** | reports |
| Jisr / ZenHR integrations | should | missing | **missing** | — |
| Hiring, reviews, training | later | done | **done** | cc/hr/Recruit.tsx, Evaluations.tsx, Training.tsx |

### 10. Accounting & cash

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Daily sales summary per branch | must | done | **done** | finance/DayClose.tsx, Sales.tsx |
| Expenses & petty cash with receipt photo & approval | must | partial | **done** ✅ | finance/Treasury.tsx expenses + cc/custody PettyCash |
| Cash flow / liquidity view | must | partial | **partial** | finance/Dashboard.tsx |
| Bank reconciliation | must | done | **done** | finance/treasury.ts bankRecon |
| P&L per branch, prime cost | must | done | **done** | finance/statements.ts, Reports.tsx |
| Chart of accounts & auto entries | must | done | **done** | finance/chart.ts, sync.ts |
| AP / AR with ageing | must | done | **done** | finance/Purchases.tsx, Customers.tsx |
| Accounting integrations (Qoyod, Xero…) | should | missing | **missing** | — |
| VAT return report & withholding | should | done | **done** | finance/Tax.tsx, vat.ts |
| Budgeting & consolidation | later | partial | **partial** | finance/Budget.tsx (no consolidation) |

### 11. Tax & e-invoicing

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| ETA e-Receipt with offline queue | must | done | **done** | lib/receipt/eta.ts, pos/EtaQueue.tsx |
| ETA e-Invoice B2B with signing | must | partial | **partial** | needs signer/token |
| Return receipts + submission dashboard | must | done | **done** | pos/EtaQueue.tsx |
| ZATCA EGS per device, CSID, ICV/PIH | must | done | **done** | lib/zatca/chain.ts |
| UBL 2.1, signer, QR TLV, reporting/clearance | must | done | **done** | lib/zatca/ubl.ts, sign.ts, tlv.ts |
| Phase-1 QR fallback | must | done | **done** | lib/zatca/tlv.ts |
| ZATCA sandbox validation, error dashboard, reissue | must | partial | **partial** | settings/zatca |
| ZATCA-listed provider | should | missing | **missing** | owner-side |

### 12. Payments

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Gateway abstraction (pay, link, webhook, refund, settlement) | must | done | **done** | modules/payments |
| Apple Pay & mada on web | must | partial | **partial** | payments (needs merchant) |
| Pay-by-link | must | done | **done** | payments/PayLinkPanel.tsx |
| Integrated card terminals (ECR) | should | missing | **missing** | needs contracts |
| Tokenized saved cards | should | missing | **missing** | — |
| Settlement reconciliation | should | done | **done** | payments/reconcile.ts |

### 13. Operations extras

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| POS-to-video exception search | should | done | **done** | ops/cameras/events.ts |
| Embedded live camera view | should | partial | **partial** | ops/cameras |
| AI people counting / occupancy | later | partial | **partial** | ops peopleCounts ingest |
| In-app PTT channels | should | done | **done** | cc/talk, cc/radio |
| Canned voice/text alerts | should | done | **done** | cc/hall calls, radio |
| Support chat, ticketing, knowledge base | must | done | **done** | ops/support, ops/help |
| Status page & incident notices | should | missing | **missing** | — |
| Central menu with branch overrides | must | done | **done** | cc/menu/menuBranch.tsx |
| Multi-branch dashboards & comparison | must | done | **done** | cc/summary, finance Dashboard |
| Franchise mode | should | missing | **missing** | — |
| Owner mobile app (live sales, approvals, alerts) | must | partial | **partial** | cc/summary, cc/approvals (+ custody approvals) — PWA, native shells by another agent |
| Alerts (voids, cash variance, printer offline, low stock…) | must | done | **done** | ops/alerts, cc/stores/SupplyAlerts, custody/print alerts |
| Scheduled reports (daily close email) | should | partial | **partial** | perms reports.dayMail |
| Task checklists incl. HACCP temperature logs | later | partial | **partial** | checklists, cc/tasks (QC receiving now logs delivery temperatures) |

### 14. Floor plan from drawing

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Trace-over editor | must | done | **done** | floor/drawing.ts |
| AI-assist detection | should | partial | **partial** | floor (other agent) |
| Native DWG/DXF import | later | missing | **missing** | — |

### 15. Invoice / receipt designer

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Template editor (logo, header/footer) | must | done | **done** | settings/invoice, lib/receipt/design.ts |
| Toggle fields | must | done | **done** | settings/invoice |
| Country compliance blocks (ETA/ZATCA QR) | must | done | **done** | lib/receipt |
| Languages incl. bilingual, Hijri | must | partial | **partial** | lib/receipt |
| 58/80 mm thermal raster + A4 PDF | must | done | **done** | cc/print/render.tsx, finance/SalesInvoice.tsx |
| Separate templates (receipt, pre-bill, kitchen, void, X/Z, delivery label, credit note) | must | done | **done** | cc/print, pos |
| Promo/QR blocks on receipt | should | done | **done** | marketing ReceiptPromoBlock |
| Digital receipt link | should | done | **done** | guest pay |
| Live preview | should | done | **done** | settings/invoice |

### 16. Reports & analytics

| Feature | Tag | Before | After | Where |
|---|---|---|---|---|
| Sales by hour/day/branch/channel/item/employee… | must | done | **done** | reports/sales.ts, finance/Sales.tsx |
| Shift & drawer reports, X/Z history | must | done | **done** | finance/PosAudit.tsx |
| Customer reports, loyalty liability | should | done | **done** | marketing/ReportsPage.tsx |
| Delivery KPIs | should | done | **done** | delivery/ReportsPage.tsx |
| Labour %, food cost %, prime cost, menu engineering | should | done | **done** | finance/statements.ts, MenuAnalysis.tsx |
| Export Excel/PDF, scheduled emails | should | partial | **partial** | cc/xlsx.ts, ExportButton |
| BI / AI insights & forecasting | later | partial | **partial** | floor forecast (other agent) |

## What was built in this pass

- **`cc/custody` (new module, route `/custody`, نافذة «العهد والنثرية»)**: الملخص والتنبيهات · عهدتي (every employee) · العهد النقدية · صندوق النثرية · عهد الأصول والمعدات · القواعد. Pure logic `custody/model.ts`, writes `custody/ops.ts` (journal postings through `finance/journalOps.submitEntry`, member custody accounts under 1108 via `finance/parties.partyAccount`, petty boxes via `finance/treasuryOps.addMoneyAccount`). Approvals also appear in `/approvals`.
- **Stores** (`cc/stores`): new tabs الصلاحية والدفعات (FEFO pick list, lot stickers) · أماكن التخزين (bins + bin stickers) · الاستلام والفحص (QC with temperatures → batches) · جدولة الجرد والفروقات · حدود الطلب (→ prefilled purchase request). Logic `stores/lots.ts`, writes `stores/lotsOps.ts`, stickers `stores/LotLabel.tsx`.
- **Printing** (`cc/print`, new module route `/printing`): حالة الطابعات (health + test print) · سجل الطباعة (reprint with reason, audited) · قواعد التوجيه (routing table, down-printer simulation, backups) · ملصقات المخزون. Logic `print/log.ts`.
- **Schema**: `supabase/migrations/0108_cc_docs.sql` (one table `cc_docs` for every new document kind, RLS: members read; a member files their own claim/voucher/reprint and signs their own handover; managers/accountant manage; managers delete). Test `supabase/tests/custody_test.sql` (`custody_run.sh`).
- **Permissions** (`cc/perms.ts`, Arabic help text): custody.issue, custody.approve, custody.assets, petty.manage, stores.qc, stores.lots, print.reprint; tab areas in `cc/access.ts`; screens cc-custody / cc-printing in `cc/lib.ts`.

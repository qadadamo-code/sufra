# المكتب الخلفي — Sufra back office (spec)

Owner's words: «المخازن والصندوق والنقدية والعهدة والطبعات والتخزين ... المالية ولوحة التحكم ... التصنيع تاخدوش، وخد المعادلات بس».
Depth standard: `docs/spec/DEPTH-STANDARD.md`. Point-of-sale, menu, modifiers and KDS belong to the Westeros best-of team;
the back office owns everything behind the counter. From Westeros we take **formulas only** (recipe costing, yield, roll-up):
no menu items, no recipe data, no manufacturing screens.

## 0. Shape, contract and conventions

| Thing | Where |
| --- | --- |
| Types | `sufra-os/src/data/backOfficeTypes.ts` |
| Pure logic + tests | `src/modules/cc/backoffice/{money,chart,finance,vat,cash,custody,stores,recipes,printing,settings,control,smart}.ts`, tests `*.test.ts` |
| Live data | seven collections in `src/data` (`boDocs`, `boSettings`, `boDrawerSessions`, `boCashMoves`, `boTempReadings`, `boApprovalRules`, `boPeriods`) on both adapters (IndexedDB locally, Postgres + realtime in the cloud); `store.ts` maps rows ⇄ the screen set (`toRows` / `fromRows`), `ops.ts` writes (each write adds an `audit_log` entry with before/after), `live.tsx` (`BoProvider` / `useBo`) feeds every tab, `data.ts → build(set, today, branch)` computes the screens |
| Demo data (generic Egyptian) | `src/modules/cc/backoffice/seed.ts` (two branches: الزمالك، المعادي): first-run data — the local demo restaurant is seeded by `src/data/backOfficeSeed.ts`; an empty restaurant shows the owner «ابدأ ببيانات تجريبية» (`ops.startDemo`; drawers only on a local device) |
| Screens | `/backoffice/*` — tabs نظرة عامة · المالية · الصندوق والنقدية · العهد · المخازن · معادلات الوصفات · الطباعة · لوحة التحكم |
| Module registration | `src/modules/cc/backoffice/module.tsx` (auto-discovered by `registry.tsx`), area gates in `cc/access.ts` (`bo.*`) |
| SQL | `supabase/migrations/0133_back_office.sql` + `supabase/tests/back_office_test.sql` (run by `supabase/tests/run.sh`) |
| Settings catalogue (all 100 settings below) | `src/modules/cc/backoffice/settings.ts` → resolved by `control.ts → resolveSetting` |

**Money** is integer piastres (1 EGP = 100 pt); unit costs are fractional piastres per base unit (g, ml, piece) and rounded only
when posted. Splits use largest-remainder allocation so totals never drift by a piastre. VAT 14% (Law 67/2016), service 12%
inside the VAT base, menu prices VAT-inclusive by default. **Time**: every date is computed in Africa/Cairo (business day starts
06:00 by default, so a 01:30 sale belongs to the previous day); months are `YYYY-MM` Cairo months.
Every row carries `restaurant_id` (= org_id) and, where it belongs to a place, `branch_id`.

**Roles** (from `auth/permissions.ts`): owner, admin, manager, accountant, cashier, waiter, chef, kitchen, driver, platform.
Demo PINs: owner 1000, manager 3000, cashier 4000, accountant 9000. **Permission keys**: module `accounting.view`; tabs
`reports.financial` (finance, recipes), `inventory.view` (stores), `settings.view` (printing, control); edits need
`settings.edit`; the permission matrix and unlocking a locked month are owner-only.

**Defaults applying to every capability unless it says otherwise**
- **Audit:** an `AuditEntry {id, at, actor, role, device, action, entity, before, after, branchId}` (see `control.ts → filterAudit / auditDiff`).
- **UI states:** skeleton while loading; empty state with the next action; inline error + toast; offline banner (the demo
  works offline, writes queue); 360px single column with horizontally scrolling tables, tablet 2-col, desktop 3–4 col; RTL first,
  numbers in Latin digits with `fmtEgp`; English labels second.
- **Notifications:** in-app alert on the overview (smart alerts list). WhatsApp / SMS / email go through the notify layer and
  need `WHATSAPP_TOKEN` (or the SMS/email provider); without it the screen shows «needs owner setup: WHATSAPP_TOKEN».

**Open owner decisions → settings with defaults**: valuation FIFO | WAC (default WAC) · service charge revenue | liability
(revenue) · blind cash count (on) · shortages deducted never | above tolerance | always (above tolerance) · ETA preprod | prod
(preprod) · ETA receipt | invoice | both (receipt) · cost centre per branch | branch+department | none (branch) · shared-cost
driver sales | headcount | area | equal (sales) · Arabic printing raster | CP864 | CP1256 (raster) · recipe cost basis
last | WAC | standard (last) · charm price ending none | 9 | 5 (none) · who sees recipe costs (manager and above).

---
## H1. المالية — Finance

Journal state machine (`finance.ts`): `draft ─post(accountant|manager|system)→ posted ─reverse(accountant, period open)→ reversed`.
A posted journal is never edited: a correction is a reversal plus a new entry. Period: `open ─softClose(accountant)→ soft_closed
─lock(accountant|owner, checklist green)→ locked ─unlock(owner only)→ soft_closed` (`periodNext`, DB trigger `bo_periods_guard`).

**F1. Egyptian chart of accounts — دليل الحسابات المصري**
- Does: AR دليل حسابات جاهز لمطعم مصري (أصول، خصوم، حقوق ملكية، إيرادات، مصروفات) قابل للإضافة · EN a ready Egyptian restaurant COA you can extend.
- Who: accountant (edits), owner/manager (reads). Data: `BoAccount{code, name{ar,en}, class 1..5, type, parent?, postable, costCentre?, active}`; org-wide, `restaurant_id`.
- States: `active ↔ inactive` (accountant; only when balance = 0 and no open-period postings).
- Settings: `fin.costCentreMode` (branch), `fin.consolidationCurrency` (EGP).
- Rules: codes unique, parent must exist and be non-postable, class fixed by first digit, no posting to a header (`validateChart`); debit-normal for classes 1 and 5 (`debitNormal`); system accounts (drawers 1101, safe 1102, VAT 1150/2110, inter-branch 2190, cash over/short 4202/5502) cannot be deactivated.
- Permissions: `reports.financial` view; `settings.edit` + accountant/owner to edit. Cashier/waiter: hidden.
- Notifications: none. Audit: add/rename/deactivate with before/after.
- Reports: account list with balances, export xlsx (`ExportButton`). UI: tree table with class badges; empty state impossible (seeded).
- Smart: suggests the account for an unmapped expense from its description (normalised Arabic match).

**F2. Auto-posted journals from sales — قيود المبيعات التلقائية**
- Does: AR كل وردية بتتقيد تلقائياً: نقدية/كارت، مبيعات أكل ومشروبات، خدمة، خصم، ضريبة، وتكلفة المبيعات · EN each sale day posts itself.
- Who: system; accountant reviews. Data: `SaleDoc{id, branchId, date, food, beverage, service, discount, vat, tenders{cash,card,wallet}, cogs}` → `Journal{id, date, branchId, source:'sale', lines[{account, debit, credit, costCentre}], state}`.
- States: draft → posted (automatic at Z close) → reversed.
- Settings: `fin.vatRate`, `fin.serviceRate`, `fin.pricesIncludeVat`, `fin.vatOnService`, `fin.serviceTreatment`, `fin.perpetualCogs`.
- Rules: `postSale` balances to the piastre; a difference ≤ 1 EGP between tenders and the bill goes to rounding 4203, more is rejected; negative or fractional amounts rejected (`tidy`); a sale dated in a locked month cannot post (`canPost`); service as revenue (4104) or staff-service liability (2140) per setting.
- Tenders from the POS (`tendersFromPos`: payments in Units → piastres, voids dropped): cash rounding (`payments.rounding`) posts Dr 1101 / Cr 4203 when the guest paid more and Dr 4203 / Cr 1101 when less; foreign cash (`payments.currency, fx_amount, fx_rate`) posts Dr 1105 «خزينة العملات الأجنبية» at the EGP value recorded at the till (`tendered`, else amount × rate cut to piastres) and Cr 1101 for the EGP change given; foreign cash worth less than what it settles is refused. Each tender is posted once per payment id (`uniqueTenders`), and the journal id is `je-sale-<sale id>`, so posting again gives the same journal. Tests: `tenders.test.ts`.
- Permissions: system writes; `reports.financial` reads. Notifications: in-app when a day fails to post.
- Audit: system actor "pos-close" with the Z number. Reports: daily sales journal, sales by tender.
- UI: journal list filtered by source; a failed post shows the reason inline. Smart: flags a day whose discount % is 2σ above the branch norm.

**F3. Purchases, payroll, waste and cash-difference postings — قيود المشتريات والرواتب والهالك**
- Does: AR فواتير الموردين والرواتب والهالك وفروق الدرج بتتقيد لوحدها · EN supplier bills, payroll, waste and drawer differences post automatically.
- Who: system, accountant. Data: `PurchaseDoc{supplier, net, vat, paid, method}`, `PayrollDoc{gross, insuranceEmployee, insuranceEmployer, tax, advances}`, `WasteDoc{reason, cost}`, drawer diff.
- States: as journals. Settings: `fin.backdateDays`, `fin.manualJournalApprovalAbove`.
- Rules: `postPurchase` splits input VAT (1150) and AP (2101) or cash; `netPay` = gross − employee insurance − tax − advances, never below 0; `postWaste` books staff meals to 5203 not 5110; `postCashDifference` over → 4202, short → 5502.
- Permissions: accountant posts manual journals; above `fin.manualJournalApprovalAbove` (5,000 EGP) needs owner approval.
- Notifications: approval request to owner (in-app/WhatsApp). Audit: every manual post. Reports: AP ageing feed, labour cost %.
- UI: source chips (sale, purchase, payroll, waste, cash). Smart: duplicates detector (same supplier, amount, ±3 days).

**F4. Cost centres per branch — مراكز التكلفة**
- Does: AR كل فرع (واختيارياً كل قسم) مركز تكلفة، والمصروفات المشتركة بتتوزع · EN every branch is a cost centre; shared costs are allocated.
- Who: accountant, owner. Data: `costCentre` on each journal line = branch id or `branch:department`.
- States: n/a (derived). Settings: `fin.costCentreMode`, `fin.allocationDriver`.
- Rules: `allocateShared` uses largest remainder so the parts sum exactly; a driver of 0 everywhere falls back to equal; head-office costs never land on a closed branch.
- Permissions: `reports.financial`. Notifications: none. Audit: allocation run (driver, amounts).
- Reports: P&L per branch, contribution per branch. UI: branch selector on every statement. Smart: shows how the branch ranking changes per driver.

**F5. Profit & loss, balance sheet, cash flow — القوائم المالية**
- Does: AR قائمة الدخل والمركز المالي والتدفقات النقدية لكل فرع أو مجمعة · EN P&L, balance sheet and cash flow per branch or consolidated.
- Who: owner, accountant, manager (own branch). Data: computed from posted journals (`trialBalance`, `profitAndLoss`, `balanceSheet`, `cashFlow`).
- States: n/a. Settings: `fin.costCentreMode`.
- Rules: trial balance must balance; the balance sheet includes current-year profit in equity and must balance; indirect cash flow reconciles to the change in cash accounts (1101–1110) — a test proves it; food %, labour %, prime cost % computed on net sales.
- Permissions: `reports.financial`; manager sees only branches in their `branch_ids`.
- Notifications: monthly statement pack to owner on lock (email/WhatsApp, needs provider key). Audit: exports (who exported what).
- Reports: food cost %, labour %, prime cost %, net margin. UI: statement switcher (Segmented), xlsx export, print view. Smart: plain-Arabic one-line commentary ("الأكل زاد ٢٪ بسبب الطماطم").

**F6. VAT and ETA readiness — ضريبة القيمة المضافة والفاتورة الإلكترونية**
- Does: AR حساب الضريبة من داخل السعر، إقرار شهري، وقائمة جاهزية للإيصال/الفاتورة الإلكترونية · EN VAT maths, monthly return and ETA readiness checklist.
- Who: accountant, owner. Data: `computeBill`, `vatInside`, `vatReturns` (output, input, carry-forward), `etaReadiness` 10 checks (tax id, activity code, branch codes, device serials, item codes, env keys, …).
- States: return `draft → filed`; readiness `missing → ready` per check.
- Settings: `fin.vatRate`, `fin.etaEnvironment`, `fin.etaMode`.
- Rules: return due the end of the following month (`vatDueDate`, Cairo); negative net VAT carries forward; e-receipts submitted within `ETA_SUBMIT_HOURS` (24h); missing `ETA_CLIENT_ID` / `ETA_CLIENT_SECRET` → «needs owner setup».
- Permissions: `reports.financial`; ETA keys owner-only. Notifications: 5 days before the VAT due date. Audit: filing.
- Reports: VAT by month, carry-forward. UI: checklist with green/red badges. Smart: warns which items lack an ETA item code before go-live.

**F7. Budgets vs actuals — الموازنة مقابل الفعلي**
- Does: AR موازنة شهرية لكل حساب وفرع ومقارنتها بالفعلي · EN monthly budget per account and branch vs actual.
- Who: owner, accountant, manager (own branch). Data: `BudgetLine{month, branchId, account, amount}`.
- States: `draft → approved (owner)`. Settings: `fin.budgetFlagPct` (10%).
- Rules: `budgetVsActual` sign-aware (over-spending an expense or under-earning revenue is "bad"); variance flagged above the setting.
- Permissions: `reports.financial`; budget edit `settings.edit`. Notifications: in-app when a line passes the flag.
- Audit: budget changes. Reports: variance table. UI: red/green variance badges. Smart: proposes next month's budget from the last 3 months + season.

**F8. Period close and lock — إقفال الفترة**
- Does: AR إقفال مبدئي ثم نهائي للشهر بعد قائمة مراجعة، والفتح للمالك فقط · EN soft close, checklist, lock; owner-only unlock.
- Who: accountant (soft close, lock), owner (lock, unlock). Data: `Period{month, branchId?, state, lockedBy, lockedAt}`; DB `bo_periods`.
- States: see top. Settings: `fin.autoSoftCloseDay` (5th), `fin.backdateDays`.
- Rules: `closeChecklist` = no drafts, trial balance balances, drawers reconciled, stock count done, VAT computed; `readyToLock` only when all green; posting into a soft-closed month needs accountant + reason, into a locked month is impossible (`canPost`); DB trigger blocks non-owner unlock and delete of a locked month.
- Permissions: `reports.financial` + role checks. Notifications: owner notified on lock/unlock. Audit: every state change.
- Reports: close calendar. UI: checklist with blocking items linked. Smart: predicts the close date from open items.

**F9. Multi-branch consolidation — التجميع لأكثر من فرع**
- Does: AR قوائم مجمعة مع استبعاد الحركات بين الفروع · EN consolidated statements with inter-branch eliminations.
- Who: owner, accountant. Data: `consolidate(journals)`, `interBranchTransfer` pairs on 2190.
- States: n/a. Settings: `fin.consolidationCurrency`.
- Rules: 2190 balances eliminated; a non-zero net (one side missing) is reported as a mismatch with the branches involved.
- Permissions: `reports.financial`, all branches. Notifications: in-app on mismatch. Audit: n/a (read).
- Reports: consolidated P&L, per-branch columns. UI: consolidation card with mismatch list. Smart: suggests the missing counter-entry.

**F10. Journal reversal and corrections — عكس القيود**
- Does: AR تصحيح القيد بعكسه بدل تعديله · EN correct by reversing, never editing.
- Who: accountant. Data: `reverse(journal, date, actor)` → mirrored lines, `reverses: id`.
- States: posted → reversed. Settings: `fin.backdateDays`.
- Rules: only posted journals; the reversal date must be in an open period; a journal is reversed once.
- Permissions: `reports.financial` + accountant/owner. Notifications: none. Audit: reversal with reason.
- Reports: reversals count per month (a control KPI). UI: "عكس" button with reason dialog. Smart: flags users with many reversals.

**F11. Trial balance and exports — ميزان المراجعة والتصدير**
- Does: AR ميزان مراجعة بالأرصدة وتصدير Excel للمحاسب الخارجي · EN trial balance and xlsx export for the external auditor.
- Who: accountant, owner. Data: `trialBalance` rows {code, debit, credit, balance}.
- States: n/a. Settings: `ctl.exportWatermark`.
- Rules: totals equal or the screen shows the difference in red; export stamped with user and time.
- Permissions: `reports.financial`; export area `bo.finance:export`. Audit: export. UI: table with sticky totals. Smart: none needed beyond imbalance pinpointing (lists unbalanced journals).

**F12. Draft journals queue — قيود تحت المراجعة**
- Does: AR قائمة القيود المسودة اللي مستنية مراجعة · EN queue of drafts awaiting review.
- Who: accountant. Data: journals with `state='draft'`. States: draft → posted | deleted.
- Settings: `fin.manualJournalApprovalAbove`. Rules: drafts block period lock.
- Permissions: accountant. Notifications: daily digest (`ai.digestTime`). Audit: post/delete. Reports: count on overview. UI: badge count. Smart: auto-suggests accounts for each line.

### Finance settings (15)

| Key | Setting | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `fin.vatRate` | نسبة ضريبة القيمة المضافة · VAT rate | percent | 14 | org |
| `fin.serviceRate` | نسبة الخدمة · Service charge rate | percent | 12 | branch |
| `fin.pricesIncludeVat` | أسعار المنيو شاملة الضريبة · Menu prices include VAT | boolean | true | org |
| `fin.vatOnService` | الضريبة على الخدمة · VAT charged on service | boolean | true | org |
| `fin.serviceTreatment` | معالجة الخدمة · Service charge treatment | enum (revenue \| liability) | "revenue" | org |
| `fin.perpetualCogs` | تكلفة المبيعات مع كل بيع · Post COGS with each sale | boolean | true | org |
| `fin.backdateDays` | أقصى أيام للقيد بتاريخ سابق · Max back-dating days | days | 7 | role |
| `fin.manualJournalApprovalAbove` | موافقة على القيد اليدوي فوق · Manual journal approval above | money | 500000 | org |
| `fin.budgetFlagPct` | تنبيه تجاوز الموازنة عند % · Budget overrun flag % | percent | 10 | org |
| `fin.autoSoftCloseDay` | إقفال مبدئي تلقائي يوم · Auto soft-close on day | number | 5 | org |
| `fin.costCentreMode` | مراكز التكلفة · Cost centre per | enum (branch \| branch_department \| none) | "branch" | org |
| `fin.allocationDriver` | أساس توزيع المصروفات المشتركة · Shared cost driver | enum (sales \| headcount \| area \| equal) | "sales" | org |
| `fin.etaEnvironment` | بيئة الفاتورة الإلكترونية · ETA environment | enum (preprod \| prod) | "preprod" | org |
| `fin.etaMode` | نوع المستند الإلكتروني · ETA document type | enum (off \| receipt \| invoice \| both) | "receipt" | branch |
| `fin.consolidationCurrency` | عملة التجميع · Consolidation currency | enum (EGP \| USD) | "EGP" | org |

---

## H2. الصندوق والنقدية — Cash box & cash

Drawer state machine (`cash.ts → drawerTo`): `open ─count(cashier own | manager)→ counting ─submit→ counted ─reconcile(manager|accountant)→ reconciled`;
`counted ─recount(manager, diff > cash.recountAbove)→ counting`. One open drawer per device (DB unique index). The expected
cash is written only by `bo_submit_count` (security definer), so a cashier cannot read it before counting.

**C1. Drawers per device and cashier — الأدراج لكل جهاز**
- Does: AR كل جهاز كاشير له درج، وكل وردية جلسة باسم الكاشير · EN a drawer session per device and cashier shift.
- Who: cashier (own), manager. Data: `DrawerSession{id, branchId, deviceId, memberId, state, float, moves[], counted?, expected?, diff?, voids, openedAt, closedAt}`; DB `bo_drawer_sessions`.
- States: as above. Settings: `cash.floatAmount` (device).
- Rules: a second open drawer on the same device is refused; offline sales queue against the open session and sync in order; the shift belongs to the Cairo business day of its opening.
- Permissions: `accounting.view`; RLS: cashier sees own drawers, management + accountant the branch.
- Notifications: manager alerted if a drawer stays open past business-day end. Audit: open/close with device.
- Reports: drawers per day, average shift sales. UI: drawers table with state badges. Smart: predicts the float a device needs from its pay-out history.

**C2. Opening float — العهدة الافتتاحية للدرج**
- Does: AR فلوس فكة ثابتة في أول الوردية · EN a fixed change float at opening.
- Who: manager hands, cashier confirms. Data: `float_amount`, `CashMove{kind:'float'}`.
- States: part of open. Settings: `cash.floatAmount` (1,000 EGP), `cash.dropKeep`.
- Rules: float ≥ 0; the float counted back at close is not sales; a drawer cannot drop below the minimum kept (`addMove`).
- Permissions: manager. Notifications: none. Audit: float given. Reports: float tied up per branch. UI: float in drawer header. Smart: suggests the denomination mix for the float.

**C3. Cash drops to the safe — الترحيل للخزينة**
- Does: AR لما الدرج يعدي حد معين يتنقل جزء للخزينة · EN move cash to the safe when the drawer is above a limit.
- Who: cashier + manager. Data: `CashMove{kind:'drop', amount, approvedBy}` + `SafeMove{kind:'in'}`.
- States: requested → done. Settings: `cash.dropAbove` (5,000 EGP), `cash.dropKeep` (1,000 EGP).
- Rules: `dropDue` returns the amount to drop leaving `dropKeep`; a drop cannot exceed the expected cash.
- Permissions: `bo.cash:add`. Notifications: in-app nudge to the cashier when a drop is due. Audit: drop with both names.
- Reports: drops per shift. UI: "ترحيل مستحق" badge. Smart: times drops before rush hours.

**C4. Pay-ins and pay-outs with reasons and approvals — الصرف والإيداع من الدرج**
- Does: AR أي فلوس تخرج أو تدخل الدرج لازم سبب، وفوق حد معين لازم موافقة · EN every pay-in/out needs a reason; above a limit, approval.
- Who: cashier requests, manager approves. Data: `CashMove{kind:'pay_in'|'pay_out', amount, reason, memberId, approvedBy}`.
- States: pending → approved | rejected → posted. Settings: `cash.payoutApprovalAbove` (200 EGP), `cash.payInApprovalAbove`, `cash.payoutReasons`.
- Rules: reason code from the list (DB check: reason not null); no self-approval (DB check approved_by ≠ member_id; `addMove`); a pay-out cannot overdraw the drawer.
- Permissions: `bo.cash:add`; approval via the approvals engine (K3). Notifications: push/WhatsApp to the approver.
- Audit: request, decision. Reports: pay-outs by reason. UI: reason select, amount, approver PIN. Smart: frequent small pay-outs just under the limit are flagged.

**C5. Blind count by denominations — الجرد الأعمى بالفئات**
- Does: AR الكاشير بيعد الفلوس بالفئات من غير ما يشوف المفروض كام · EN the cashier counts by denomination without seeing the expected amount.
- Who: cashier, manager. Data: `DenomCount{200,100,50,20,10,5,1 EGP; 50,25 pt}` stored as pt → count; `bo_submit_count(session, counted)`.
- States: open|counting → counted. Settings: `cash.blindCount` (on), `cash.tolerance`, `cash.recountAbove`.
- Rules: `blindView` hides expected and diff until submitted; unknown denominations or negatives refused (DB); submitting twice refused (`already_counted`); verdict balanced/over/short with tolerance (`closeCount`); above `recountAbove` a manager recount is required.
- Permissions: `bo.cash:add`; RLS + function check (own drawer or management). Notifications: manager on a short above tolerance.
- Audit: count with the denomination breakdown. Reports: over/short per shift. UI: denomination steppers with running total (interactive on the cash tab). Smart: the denomination breakdown is compared with the safe's change needs.

**C6. Over/short per cashier — العجز والزيادة لكل كاشير**
- Does: AR سجل الفروق لكل كاشير على مدى الشهر · EN each cashier's over/short history.
- Who: manager, accountant, owner. Data: `overShortByCashier(sessions)` → {member, shifts, over, short, net, worst}.
- States: n/a. Settings: `cash.shortageDeduct` (above tolerance), `cash.tolerance`.
- Rules: shortages beyond tolerance feed payroll advances when the setting says so; overs are never paid to the cashier (posted to 4202).
- Permissions: `bo.cash:view`; cashier sees only themselves. Notifications: monthly summary. Audit: deductions.
- Reports: net per cashier, shifts with differences. UI: ranked table. Smart: anomaly z-score (`cashAnomalies`), void-then-short fraud pattern (`voidThenShort`).

**C7. X and Z reports — تقرير X و Z**
- Does: AR تقرير منتصف الوردية (X) وتقرير الإقفال (Z) وفرق بينهم · EN mid-shift X and closing Z, and their difference.
- Who: cashier (X own), manager. Data: `xz(session)` {sales by tender, refunds, pay-ins/outs, drops, expected}; `diffZ`.
- States: X any time; Z once at close. Settings: `prt.receiptCopies`.
- Rules: Z numbers are sequential per device; X never shows expected cash when blind count is on.
- Permissions: `bo.cash:view`. Notifications: Z summary to owner (WhatsApp, needs key). Audit: Z print and reprint.
- Reports: Z history. UI: X card on the cash tab. Smart: compares Z with the same weekday average.

**C8. The safe — الخزينة**
- Does: AR رصيد الخزينة وحركاتها بشاهد للمبالغ الكبيرة · EN safe balance and moves, with a witness for large amounts.
- Who: manager, owner, accountant. Data: `SafeMove{id, branchId, kind:'in'|'out'|'deposit', amount, by, witness?, at, ref}`.
- States: posted. Settings: `cash.safeLimit` (50,000 EGP), `cash.witnessAbove` (10,000 EGP).
- Rules: `safeMoveOk` requires a different witness above the threshold; balance can't go negative; above the safe limit a deposit is suggested.
- Permissions: `bo.cash:add` for manager+. Notifications: owner when the safe exceeds its limit. Audit: every move.
- Reports: safe balance per branch. UI: safe card. Smart: `depositSuggestion` keeps tomorrow's change float and banks the rest.

**C9. Bank deposits — الإيداعات البنكية**
- Does: AR إيداع النقدية في البنك ومطابقتها بالكشف · EN bank deposits and reconciliation to the statement.
- Who: manager, accountant. Data: `BankDeposit{id, branchId, amount, slipNo, at, bankRef?, state}`.
- States: `prepared → in_transit → banked | mismatch`. Settings: `cash.depositTransitDays` (2).
- Rules: `reconcileDeposit` matches amount and slip; `depositsInTransitTooLong` after N days; bank feed needs `BANK_FEED_KEY`, otherwise manual reconciliation.
- Permissions: accountant reconciles. Notifications: in-transit alert. Audit: reconciliation. Reports: in transit total. UI: deposits table with states. Smart: auto-matches statement lines when the feed is set up.

**C10. Petty cash (imprest) — النثرية**
- Does: AR صندوق نثرية بسقف ثابت يتعوض بالفواتير · EN a fixed-limit petty-cash box replenished against receipts.
- Who: manager, accountant. Data: `{limit, cash, receipts[]}`; `pettyStatus`.
- States: ok → low → needs top-up. Settings: `cash.pettyLimit` (3,000 EGP).
- Rules: cash + receipts = limit (imprest invariant); missing amount is a shortage.
- Permissions: `bo.cash:view`. Notifications: top-up request. Audit: top-up. Reports: petty spend by category. UI: petty card with gauge. Smart: predicts the top-up day.

**C11. Drawer reconciliation and posting — مطابقة الدرج وترحيله**
- Does: AR المدير يعتمد الدرج، والفرق يتقيد تلقائياً · EN manager reconciles; the difference posts to the GL.
- Who: manager, accountant. Data: drawer `reconciled`, `postCashDifference`.
- States: counted → reconciled. Settings: `cash.shortageDeduct`.
- Rules: reconciled drawers are read-only; journal uses 1101 vs 4202/5502.
- Permissions: management (DB update policy). Notifications: none. Audit: reconcile. Reports: unreconciled drawers (blocks period lock). UI: reconcile button. Smart: none.

**C12. Cash-variance anomaly feed — تنبيهات فروق الكاشير**
- Does: AR تنبيه لما فرق كاشير يبقى غريب عن نمطه أو يتكرر بعد إلغاءات · EN alert when a cashier's difference is unusual or follows voids.
- Who: owner, manager. Data: `SmartAlert{kind:'cash'|'fraud', severity, who, why}`.
- States: new → seen → resolved. Settings: `ai.cashZ`, `ai.fraudVoids`, `ai.fraudRepeats`.
- Rules: z-score on the branch's shift differences; repeated shortages below −tolerance; voids ≥ N followed by a short.
- Permissions: management. Notifications: `ai.channel`. Audit: resolve. Reports: alerts per cashier. UI: alerts on overview. Smart: this is the smart layer.

### Cash settings (14)

| Key | Setting | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `cash.floatAmount` | عهدة الدرج الافتتاحية · Opening float | money | 100000 | device |
| `cash.blindCount` | جرد أعمى عند الإقفال · Blind count at close | boolean | true | branch |
| `cash.tolerance` | سماحية الفرق · Over/short tolerance | money | 1000 | branch |
| `cash.recountAbove` | إعادة العد إذا تجاوز الفرق · Recount when difference above | money | 5000 | branch |
| `cash.dropAbove` | ترحيل للخزينة عند تجاوز · Cash drop when drawer above | money | 500000 | device |
| `cash.dropKeep` | المتبقي بعد الترحيل · Keep in drawer after drop | money | 100000 | device |
| `cash.payoutApprovalAbove` | موافقة على الصرف من الدرج فوق · Pay-out approval above | money | 20000 | role |
| `cash.payInApprovalAbove` | موافقة على الإيداع في الدرج فوق · Pay-in approval above | money | 100000 | role |
| `cash.payoutReasons` | أسباب الصرف · Pay-out reason codes | text | "supplier,petty,refund,tip,other" | org |
| `cash.safeLimit` | الحد الأقصى في الخزينة · Safe limit | money | 5000000 | branch |
| `cash.witnessAbove` | شاهد ثاني على حركة الخزينة فوق · Second witness on safe moves above | money | 1000000 | branch |
| `cash.depositTransitDays` | أيام الإيداع في الطريق قبل التنبيه · Deposit in-transit alert after (days) | days | 2 | org |
| `cash.pettyLimit` | سقف صندوق النثرية · Petty-cash imprest limit | money | 300000 | branch |
| `cash.shortageDeduct` | خصم العجز من الكاشير · Deduct shortages from cashier | enum (never \| above_tolerance \| always) | "above_tolerance" | org |

---

## H3. العهدة — Custody

Custody state machine (`custody.ts → FLOW`): `requested ─approve|reject(manager, accountant, owner, admin)→ approved | rejected`;
`approved ─handover(accountant, manager, owner, admin; holder signature)→ handed ─receipt(anyone incl. holder)→ partially_settled → settled`;
`handed|partially_settled ─return(accountant, manager, owner, admin)→ returned`; `─write_off(owner only)→ written_off`.
Kinds: `cash` (advance to spend and settle with receipts) and `asset` (laptop, phone, keys, tablet, uniform, tools).

**U1. Cash custody per employee — العهدة النقدية**
- Does: AR سلفة مصاريف لموظف بيسويها بالفواتير · EN a cash advance an employee settles with receipts.
- Who: manager/accountant issue, employee holds. Data: `CustodyItem{id, kind:'cash', employeeId, branchId, amount, purpose, issuedAt, dueAt, state, receipts[], returned, signedBy, witness?}`.
- States: as above. Settings: `cust.maxOpenPerEmployee` (5,000 EGP), `cust.defaultDueDays` (7).
- Rules: `approve` refuses beyond the per-employee open limit; due date in Cairo days; amounts integer pt.
- Permissions: `bo.custody:view`; holder sees own. Notifications: holder gets the handover receipt (WhatsApp). Audit: each event.
- Reports: open custody per employee. UI: register table. Smart: suggests the amount from the employee's last 5 settlements.

**U2. Asset custody — عهدة الأصول**
- Does: AR تسليم أصول للموظف (لابتوب، موبايل، مفاتيح) بحالتها · EN hand assets to an employee with their condition.
- Who: manager, accountant. Data: `kind:'asset', assetTag, condition: new|good|fair|damaged|lost, bookValue`.
- States: as above. Settings: `cust.witnessOnAssets` (off), `cust.deductFair/Damaged/Lost` (10/50/100%).
- Rules: condition recorded at handover and at return; deduction = book value × rate for the return condition.
- Permissions: `bo.custody:view`. Notifications: none. Audit: handover/return with condition. Reports: assets out per branch. UI: asset badge with condition. Smart: reminds when an asset of a leaving employee is still out.

**U3. Handover documents with signatures — مستند التسليم بالتوقيع**
- Does: AR محضر تسليم موقّع من المستلم وشاهد · EN signed handover record with optional witness.
- Who: issuer, holder, witness. Data: `{signedBy, witness?, at, condition?}`.
- States: approved → handed. Settings: `cust.signatureRequired` (on), `cust.witnessOnAssets`.
- Rules: `handover` refuses without signature when required; witness ≠ holder; a printable handover slip (printing templates).
- Permissions: issuer roles per FLOW. Notifications: copy to holder. Audit: signature timestamps + device. UI: signature pad on tablet, PIN fallback on POS. Smart: none.

**U4. Settlement against receipts — التسوية بالفواتير**
- Does: AR الموظف يرفع فواتير ويتخصم من العهدة · EN the holder adds receipts that settle the custody.
- Who: holder, accountant approves receipts. Data: `Receipt{id, amount, at, vendor, account, photo?, approved?}`.
- States: handed → partially_settled → settled. Settings: `cust.photoAbove` (200 EGP).
- Rules: `addReceipt` requires a photo above the threshold; rejected receipts don't settle; `overspend` when receipts exceed the advance (owed to the employee); `outstanding` never negative; each approved receipt posts an expense journal.
- Permissions: anyone on own custody adds; accountant approves. Notifications: accountant gets new receipts. Audit: each receipt.
- Reports: settled vs outstanding. UI: receipt list with photos. Smart: reads amount/vendor from the photo (OCR when configured) and spots duplicate receipts.

**U5. Return and closing — رد العهدة**
- Does: AR رد الباقي نقداً أو رد الأصل وإقفال العهدة · EN return remaining cash or the asset and close.
- Who: accountant, manager. Data: `returnCustody(c, role, {at, receivedBy, cash?, condition?})`.
- States: → returned / settled. Settings: deduction rates.
- Rules: returned cash + receipts must cover the advance or the remainder becomes a deduction (payroll); assets: deduction per condition.
- Permissions: FLOW roles. Notifications: holder gets a clearance slip. Audit: return. Reports: deductions. UI: return dialog. Smart: none.

**U6. Ageing — أعمار العهد**
- Does: AR تصنيف العهد المفتوحة حسب عمرها · EN age buckets of open custody.
- Who: accountant, owner. Data: `ageing(items, today)` → buckets 0–7, 8–30, 31–60, 60+ days {count, amount}.
- States: n/a. Settings: `cust.graceDays`.
- Rules: age from issue date in Cairo days; only outstanding amounts count.
- Permissions: `bo.custody:view`. Reports: ageing table, export. UI: bucket tiles. Smart: highlights the bucket that grew most since last month.

**U7. Overdue and limit alerts — تنبيهات العهد**
- Does: AR تنبيه للعهدة المتأخرة أو الموظف اللي عدّى الحد أو الموظف اللي ماشي وعنده عهدة · EN alerts for overdue, over-limit and leaving employees.
- Who: accountant, manager. Data: `custodyAlerts(items, {today, leaving, maxOpenPerEmployee, graceDays})`.
- States: alert new → seen. Settings: `cust.graceDays` (2), `cust.reminderChannel` (WhatsApp).
- Rules: overdue after due + grace; over-limit per employee total; leaving list from HR.
- Permissions: management. Notifications: reminder to holder on `cust.reminderChannel` (needs `WHATSAPP_TOKEN`). Audit: reminders sent.
- Reports: overdue count. UI: alert list. Smart: escalates to the owner after 2 ignored reminders.

**U8. Employee statement — كشف حساب العهدة**
- Does: AR كشف بكل عهد الموظف وحركاتها · EN a statement of every custody of an employee.
- Who: accountant, the employee (own). Data: `statement(items, employeeId)` {issued, settled, returned, outstanding, lines}.
- States: n/a. Settings: none. Rules: running balance in pt.
- Permissions: `bo.custody:view`; employee sees own. Reports: printable/xlsx. UI: employee selector + statement. Smart: none.

**U9. Exit clearance — إخلاء الطرف**
- Does: AR الموظف ما يخلّيش طرفه إلا بعد رد كل العهد · EN no exit clearance while custody is open.
- Who: accountant, HR, owner. Data: `exitClearance(items, employeeId)` {clear, open[], deductions}.
- States: blocked → clear. Settings: `cust.blockExit` (on).
- Rules: open cash custody and unreturned assets block; owner may override with reason (audited).
- Permissions: accountant/owner. Notifications: HR notified when clear. Audit: override. UI: clearance card (green/red). Smart: drafts the deduction lines for the final pay.

**U10. Write-off — الشطب**
- Does: AR شطب عهدة مستحيل استردادها بموافقة المالك · EN owner-only write-off of unrecoverable custody.
- Who: owner. Data: state written_off + journal to loss account.
- States: handed|partially_settled → written_off. Settings: none.
- Rules: owner only (FLOW); reason required; posts the outstanding amount to general & admin (5501) against staff custody (1161).
- Permissions: owner. Notifications: accountant informed. Audit: write-off with reason. Reports: write-offs per year. UI: danger button. Smart: none.

**U11. Custody register — سجل العهد**
- Does: AR سجل كل العهد بفلاتر وتصدير · EN the full register with filters and export.
- Who: accountant, owner, manager. Data: all `CustodyItem`. Settings: none.
- Rules: branch filter respects the user's branches. Permissions: `bo.custody:view/export`. Audit: export.
- Reports: totals by state. UI: table with state badges, xlsx export. Smart: none.

### Custody settings (11)

| Key | Setting | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `cust.maxOpenPerEmployee` | أقصى عهدة نقدية مفتوحة للموظف · Max open cash custody per employee | money | 500000 | role |
| `cust.defaultDueDays` | مدة التسوية الافتراضية (أيام) · Default settlement period (days) | days | 7 | org |
| `cust.graceDays` | أيام السماح بعد الاستحقاق · Grace days after due | days | 2 | org |
| `cust.photoAbove` | صورة الفاتورة إلزامية فوق · Receipt photo required above | money | 20000 | org |
| `cust.signatureRequired` | توقيع المستلم إلزامي · Holder signature required | boolean | true | org |
| `cust.witnessOnAssets` | شاهد على تسليم الأصول · Witness on asset handover | boolean | false | org |
| `cust.deductFair` | خصم الأصل المرتجع بحالة مقبولة % · Deduction for fair condition % | percent | 10 | org |
| `cust.deductDamaged` | خصم الأصل التالف % · Deduction for damaged % | percent | 50 | org |
| `cust.deductLost` | خصم الأصل المفقود % · Deduction for lost % | percent | 100 | org |
| `cust.blockExit` | منع إخلاء الطرف بعهدة مفتوحة · Block exit clearance with open custody | boolean | true | org |
| `cust.reminderChannel` | قناة تذكير المتأخر · Overdue reminder channel | enum (in_app \| whatsapp \| sms \| email) | "whatsapp" | org |

---

## H4. المخازن والتخزين — Stores & storage

Count state machine (`stores.ts → countTo`): `draft → counting → submitted (every line counted) → approved (manager) → posted`.
PO: `draft → sent → partial → received → closed`, `draft|sent → cancelled`. Transfer: `requested → dispatched → received | disputed`.
Every stock change is a `StockMove{id, itemId, warehouseId, qty (base units, signed), unitCost, kind, ref, reason?, at, batchId?}`.

**S1. Warehouses per branch and central — المخازن**
- Does: AR مخزن رئيسي ومخازن فرعية لكل فرع بمناطق تخزين (جاف، مبرد، مجمد) · EN central and branch warehouses with storage zones.
- Who: manager, chef, owner. Data: `Warehouse{id, branchId|null (central), name, zones: dry|chilled|frozen|ambient[]}`.
- States: active/inactive. Settings: `stk.negativeStock` (off).
- Rules: an item may only be stored in a matching zone (`wrongStorage`); deactivating requires zero stock.
- Permissions: `inventory.view`; edit `bo.stores:add`. Audit: create/edit. Reports: value per warehouse. UI: warehouse cards. Smart: flags items stored in the wrong zone.

**S2. Units and conversions — الوحدات والتحويلات**
- Does: AR الصنف له وحدة أساسية ووحدات شراء وصرف (كرتونة = ١٢ علبة = ٦ كجم) · EN base unit plus purchase/issue units.
- Who: manager, chef. Data: `StoreItem{baseUnit: g|ml|piece, units: {name, factor}[]}`.
- Rules: `toBase`/`fromBase`; unknown unit throws; `bestUnit` displays the largest whole unit. Settings: none (per item).
- Permissions: `inventory.view`. Audit: conversion changes (they revalue history display only). UI: unit chips. Smart: suggests a conversion from supplier invoices.

**S3. Par levels and reorder — الحد الأدنى وإعادة الطلب**
- Does: AR حد أدنى وحد طلب لكل صنف في كل مخزن واقتراح الكمية · EN par and reorder point per item/warehouse with order quantity.
- Who: manager, chef. Data: `par`, `reorderPoint` per warehouse; `reorderNeed` → out | below_rop | below_par | ok | over.
- Settings: `ai.parLeadDays`, `ai.parCoverDays`, `ai.serviceLevel`.
- Rules: order up to par; "over" when stock > 1.5 × par. Permissions: `inventory.view`. Notifications: below-ROP digest.
- Reports: items below ROP. UI: status badges. Smart: `suggestPar` from daily usage mean + z × σ × √lead (service level 90/95/98%).

**S4. Batches, expiry and FEFO — التشغيلات والصلاحية**
- Does: AR كل استلام تشغيلة بتاريخ صلاحية، والصرف بالأقرب انتهاءً · EN batches with expiry, issued first-expiry-first-out.
- Who: storekeeper, chef. Data: `Batch{id, itemId, warehouseId, qty, unitCost, receivedAt, expiresAt?}`.
- States: `expiryState` ok | near | expired. Settings: `stk.nearExpiryDays` (3), `stk.fefoEnforced` (on).
- Rules: `fefoPick` never picks expired stock, returns the short quantity; batches without expiry go last; ties by receipt date.
- Permissions: `inventory.view`. Notifications: near-expiry daily. Audit: pick overrides. Reports: value near expiry. UI: batch table with expiry badges. Smart: `expiryPush` suggests dishes that use near-expiry stock.

**S5. Stock counts: full, cycle, blind — الجرد**
- Does: AR جرد كامل أو دوري أو أعمى من غير ما العداد يشوف الرصيد · EN full, cycle and blind counts.
- Who: storekeeper counts, manager approves. Data: `StockCount{id, warehouseId, mode, state, lines[{itemId, expected, counted, unitCost}]}`.
- States: see top. Settings: `stk.blindCounts`, `stk.countVariancePct` (5), `stk.countVarianceValue` (500 EGP), `stk.cycleCountMax` (15).
- Rules: `countSheet` hides expected in blind mode until approved; `variances` flag by % or value; `cycleDue` ABC (A weekly, B fortnightly, C monthly); posting writes adjustment moves to 5111.
- Permissions: `bo.stores:add`. Notifications: manager when submitted. Audit: approve/post. Reports: variance value per count. UI: count sheet with big inputs (tablet). Smart: picks cycle items by value and recent variance.

**S6. Adjustments with reasons — التسويات**
- Does: AR أي تعديل في الرصيد بسبب ومن غير سبب مفيش · EN every adjustment carries a reason.
- Who: manager, storekeeper. Data: `adjustment({..., reason})` → StockMove kind adjust.
- Settings: `stk.adjustApprovalAbove` (200 EGP).
- Rules: reasons count, damage, expired, theft, found, data_fix, sample, staff_meal (`ADJUST_REASONS`); above the threshold needs an approver.
- Permissions: `bo.stores:add`; approval via engine. Audit: each. Reports: adjustments by reason. Smart: repeated "data_fix" by one user is flagged.

**S7. Waste — الهالك**
- Does: AR تسجيل الهالك بالسبب وقيده تلقائياً · EN record waste by reason; it posts itself.
- Who: chef, kitchen, manager. Data: `WasteDoc{itemId, qty, reason, cost}` → move + `postWaste` journal (staff meals to 5203).
- Rules: cost at the valuation method's cost; negative stock refused unless allowed. Settings: `stk.negativeStock`.
- Permissions: `bo.stores:add`. Notifications: waste over 2% of sales daily. Audit: each. Reports: waste % of food cost. Smart: waste trend per item.

**S8. Transfers between warehouses — التحويلات**
- Does: AR تحويل بين المخازن والفروع مع استلام وفروق · EN transfers with receipt and discrepancies.
- Who: sender storekeeper, receiver. Data: `Transfer{id, from, to, lines[{itemId, sent, received}], state}`.
- States: see top. Rules: `receiveTransfer` sets received; `transferDiscrepancy` lists differences → disputed; inter-branch value posts via 2190 (`interBranchTransfer`).
- Settings: none extra. Permissions: `bo.stores:add`. Notifications: receiver on dispatch. Audit: each step. Reports: in-transit. Smart: proposes transfers from overstocked to short branches.

**S9. Receiving against PO with Market GRN hook — الاستلام على أمر الشراء**
- Does: AR استلام البضاعة على أمر الشراء ومقارنة الكمية والسعر، وربطه باستلام سوق سُفرة · EN receive against the PO with tolerances; Sufra Market GRNs link in.
- Who: storekeeper, manager. Data: `PurchaseOrder{id, supplierId, warehouseId, lines[{itemId, qty, price}], state, marketGrnId?}`; `receiveAgainstPo(po, got, tolerances)`.
- States: PO as above. Settings: `stk.poQtyTolerancePct` (5), `stk.poPriceTolerancePct` (3), `stk.marketGrnHook` (on).
- Rules: over-quantity or price beyond tolerance blocks posting pending approval; partial → `partial`; posts purchase journal (input VAT).
- Permissions: `bo.stores:add`. Notifications: manager on a blocked line. Audit: receipt. Reports: supplier fill rate, price variance. Smart: supplier price creep alert.

**S10. Valuation FIFO / WAC — تقييم المخزون**
- Does: AR قيمة المخزون بالوارد أولاً أو المتوسط المرجح · EN inventory value by FIFO or weighted average.
- Who: accountant, owner. Data: `value(moves, method)` → {onHand, value, cogs} per item.
- Settings: `stk.valuation` (WAC).
- Rules: WAC recomputed on each receipt; FIFO consumes layers; changing method only at a period start (audited).
- Permissions: `reports.financial`/`inventory.view`. Audit: method change. Reports: value per warehouse, COGS. UI: method toggle shows both side by side. Smart: shows the P&L impact of switching.

**S11. Storage conditions and temperature log — سجل الحرارة**
- Does: AR تسجيل حرارة الثلاجات والفريزرات وتنبيه الخروج عن المدى · EN temperature log with excursion alerts.
- Who: kitchen, chef, manager. Data: `TempReading{warehouseId, zone, celsius, at, by}`; DB `bo_temp_readings`.
- Settings: `stk.tempEveryHours` (4), `stk.tempCriticalMinutes` (120).
- Rules: ranges chilled 0–5 °C, frozen −30 to −18 °C, dry 10–25 °C, ambient 5–30 °C (`TEMP_RANGE`); `excursions` join consecutive out-of-range readings, critical after N minutes (food safety: review the batches); `missingReadings` per zone.
- Permissions: any member logs; admin deletes. Notifications: push on a critical excursion. Audit: deletions. Reports: compliance %. UI: zone tiles with last reading. Smart: predicts compressor failure from a rising trend.

**S12. Stock card — كارت الصنف**
- Does: AR كل حركات الصنف برصيد جاري · EN every move of an item with running balance.
- Who: storekeeper, accountant. Data: `stockCard(moves, itemId, warehouseId)`.
- Rules: chronological; running qty and value. Permissions: `inventory.view`. Reports: export. UI: drawer from the item row. Smart: none.

### Stores settings (14)

| Key | Setting | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `stk.valuation` | طريقة تقييم المخزون · Inventory valuation | enum (fifo \| wac) | "wac" | org |
| `stk.nearExpiryDays` | قرب انتهاء الصلاحية (أيام) · Near-expiry window (days) | days | 3 | org |
| `stk.fefoEnforced` | إلزام السحب بالأقدم صلاحية · Enforce FEFO picking | boolean | true | branch |
| `stk.blindCounts` | جرد أعمى · Blind stock counts | boolean | true | branch |
| `stk.countVariancePct` | تنبيه فرق الجرد % · Count variance flag % | percent | 5 | org |
| `stk.countVarianceValue` | تنبيه فرق الجرد بقيمة · Count variance flag value | money | 50000 | org |
| `stk.adjustApprovalAbove` | موافقة على التسوية فوق · Adjustment approval above | money | 20000 | role |
| `stk.poQtyTolerancePct` | سماحية كمية الاستلام % · Receiving quantity tolerance % | percent | 5 | org |
| `stk.poPriceTolerancePct` | سماحية سعر الاستلام % · Receiving price tolerance % | percent | 3 | org |
| `stk.tempEveryHours` | قراءة الحرارة كل (ساعات) · Temperature reading every (hours) | number | 4 | branch |
| `stk.tempCriticalMinutes` | دقائق الخروج عن الحرارة الحرجة · Critical excursion minutes | number | 120 | org |
| `stk.cycleCountMax` | أصناف الجرد الدوري يومياً · Cycle-count items per day | number | 15 | branch |
| `stk.negativeStock` | السماح بالرصيد السالب · Allow negative stock | boolean | false | branch |
| `stk.marketGrnHook` | ربط استلام سوق سُفرة بأوامر الشراء · Link Sufra Market GRN to POs | boolean | true | org |

---

## H5. معادلات الوصفات — Recipe formulas (formulas only, no manufacturing screens)

A recipe is a formula: `Recipe{id, name, kind: 'dish'|'sub', yieldQty, yieldUnit, lines[{ref:{kind:'item'|'recipe', id}, qty, unit, yield?}], packaging?{takeaway, delivery}, price?, category}`.
States: `draft → active → archived` (chef/manager draft, manager activates; an archived recipe used by an active one cannot be archived).
No production orders, no batch-manufacturing screens: the owner said «التصنيع تاخدوش، وخد المعادلات بس».

**R1. Theoretical portion cost — التكلفة النظرية للطبق**
- Does: AR تكلفة الطبق من مكوناته بأسعار الخامات · EN dish cost from its ingredients.
- Who: chef, manager, owner. Data: `portionCost(id, items, recipes, channel?)` in pt.
- Settings: `rcp.costBasis` (last cost), `rcp.showCostTo` (manager).
- Rules: unit costs fractional pt per base unit; rounding once at the end; missing cost → line marked "no cost" and the dish shows a warning.
- Permissions: `reports.financial`; chef sees cost only if `rcp.showCostTo` = chef. Audit: none (computed). Reports: cost per dish. UI: cost card per recipe. Smart: highlights the line that drives most of the cost.

**R2. Yield % and trim tests — نسبة الصافي**
- Does: AR نسبة الصافي بعد التنظيف والطهي، ومن اختبار وزن قبل/بعد · EN yield from trim/cook tests.
- Who: chef. Data: line `yield` (0–1); `yieldFromTest(before, after)`; `apQty(epQty, yield)` = as-purchased quantity.
- Settings: `rcp.defaultYield` (100%).
- Rules: yield in (0, 1]; 0 or negative rejected; after > before is capped at 1.
- Permissions: chef/manager edit. Audit: yield changes (before/after). Reports: yield per item. UI: yield field with test helper. Smart: suggests the yield from the last 3 tests.

**R3. Sub-recipes — الوصفات الفرعية**
- Does: AR صوص أو عجينة معمولة مرة ومستخدمة في أطباق كتير · EN a sauce or dough used by many dishes.
- Who: chef. Data: `kind:'sub'`, `batchCost(id)` per yield unit.
- Settings: `rcp.maxDepth` (4).
- Rules: cycles detected and refused (a sub-recipe cannot include itself through any path); depth limit.
- Permissions: chef/manager. Audit: edit. Reports: subs list with cost per kg/l. UI: nested lines expandable. Smart: none.

**R4. Cost roll-up — تحديث التكلفة تلقائياً**
- Does: AR لما سعر خامة يتغير، كل الأطباق اللي فيها تتحدث · EN a raw-material price change rolls up to every dish.
- Who: system, manager. Data: `rollUp(itemId, newCost, items, recipes)` → {recipeId, before, after}[]; `usedBy(ref)` walks dependants.
- Settings: `rcp.driftAlertPct` (5%).
- Rules: through sub-recipes at any depth; unchanged dishes omitted.
- Permissions: `reports.financial`. Notifications: drift alert. Audit: the cost change (from receiving). Reports: impacted dishes. UI: "what-if" box on the recipes tab. Smart: `foodCostDrift`.

**R5. Actual vs theoretical (AvT) — الفعلي مقابل النظري**
- Does: AR الفرق بين الاستهلاك الفعلي من الجرد والمفروض من المبيعات · EN actual usage from counts vs theoretical from sales.
- Who: owner, manager, accountant. Data: `actualVsTheoretical({opening, purchases, closing, sold, recipes})` per item; `explode(id, portions)`.
- Settings: `rcp.avtFlagPct` (8%).
- Rules: actual = opening + purchases + transfers in − transfers out − closing; theoretical = Σ sold × exploded quantity; variance % of theoretical.
- Permissions: `reports.financial`. Notifications: weekly AvT digest. Reports: top variance items in value. UI: variance table. Smart: ranks likely causes (portioning, waste, theft) from waste and count history.

**R6. Price suggestion by target food cost — السعر المقترح**
- Does: AR سعر بيع مقترح عشان توصل لنسبة تكلفة مستهدفة · EN a suggested price for a target food cost %.
- Who: owner, manager. Data: `suggestPrice(cost, {targetPct, vatRate, pricesIncludeVat, step, charm})`.
- Settings: `rcp.targetFoodCostPct` (30), `rcp.targetBeverageCostPct` (22), `rcp.priceStep` (5 EGP), `rcp.charmEnding` (none).
- Rules: price ex-VAT = cost / target, then VAT added if prices include it; rounded up to the step; charm ending 9 or 5 never lowers below the computed price.
- Permissions: `reports.financial`; changing the menu price belongs to the POS/menu team. Reports: gap to suggested. UI: target slider + charm select. Smart: flags dishes priced below cost / target.

**R7. Food cost % per dish and menu mix — نسبة التكلفة ومزيج المنيو**
- Does: AR نسبة تكلفة كل طبق ومتوسط المنيو المرجّح بالمبيعات · EN per-dish and sales-weighted menu food cost.
- Who: owner, manager. Data: `foodCostPct(cost, price, vat)`, `menuMixFoodCost(rows)`.
- Settings: `fin.pricesIncludeVat`, targets. Rules: price ex-VAT is the base.
- Permissions: `reports.financial`. Reports: menu engineering grid (popularity × margin). UI: table with badges. Smart: stars/plow-horses classification.

**R8. Packaging by channel — تكلفة التغليف**
- Does: AR تكلفة العلبة والكيس للتيك أواي والدليفري · EN packaging cost per channel.
- Who: manager. Data: `packaging{takeaway, delivery}` lines. Settings: `rcp.includePackaging` (on).
- Rules: added only for that channel. Permissions: `reports.financial`. Reports: delivery margin. Smart: shows delivery dishes below target after commission.

**R9. Scaling — تكبير وتصغير الوصفة**
- Does: AR تكبير الوصفة لعدد بورشنات مختلف · EN scale a formula to a new yield.
- Who: chef. Data: `scale(recipe, newYield)`. Rules: proportional, keeps yields; base-unit maths so no unit drift.
- Settings: none. Permissions: chef. UI: yield field. Smart: none.

**R10. Explosion to raw materials — تفكيك الطبق لخامات**
- Does: AR كمية كل خامة لعدد بورشنات · EN raw-material quantities for N portions.
- Who: chef, storekeeper. Data: `explode(id, portions)` → Map itemId → base qty. Rules: through subs; AP quantities (yield applied).
- Permissions: `inventory.view`. Reports: prep list / requisition. Smart: feeds `suggestPar` usage.

**R11. Where-used — مستخدم في**
- Does: AR الخامة دي داخلة في أنهي أطباق · EN which dishes use this ingredient.
- Who: chef, manager. Data: `usedBy(ref, recipes)`. Rules: transitive. Permissions: `inventory.view`. UI: list on the item. Smart: used by expiry push.

### Recipe settings (11)

| Key | Setting | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `rcp.targetFoodCostPct` | نسبة تكلفة الأكل المستهدفة · Target food cost % | percent | 30 | org |
| `rcp.targetBeverageCostPct` | نسبة تكلفة المشروبات المستهدفة · Target beverage cost % | percent | 22 | org |
| `rcp.priceStep` | تقريب السعر المقترح لأقرب · Round suggested price to | money | 500 | org |
| `rcp.charmEnding` | نهاية السعر · Charm price ending | enum (none \| 9 \| 5) | "none" | org |
| `rcp.costBasis` | أساس تكلفة الخامة · Ingredient cost basis | enum (last \| wac \| standard) | "last" | org |
| `rcp.driftAlertPct` | تنبيه زيادة تكلفة الطبق % · Dish cost drift alert % | percent | 5 | org |
| `rcp.avtFlagPct` | تنبيه فرق الفعلي عن النظري % · Actual-vs-theoretical flag % | percent | 8 | org |
| `rcp.includePackaging` | إضافة التغليف لتكلفة التيك أواي · Include packaging in takeaway cost | boolean | true | org |
| `rcp.defaultYield` | نسبة الصافي الافتراضية · Default yield | percent | 100 | org |
| `rcp.maxDepth` | أقصى عمق للوصفات الفرعية · Max sub-recipe depth | number | 4 | platform |
| `rcp.showCostTo` | من يرى التكلفة · Who sees recipe costs | enum (owner \| manager \| chef) | "manager" | org |

---

## H6. الطباعة — Printing

Print-job state machine: `queued → sending → printed | failed`; `failed ─retry (backoff 5s·2ⁿ, ≤ 300s, ≤ prt.maxAttempts)→ sending`;
`failed|queued ─failover→ rerouted`; `queued ─cancel(manager)→ cancelled`. A reprint is a new job with `reprintOf`.

**P1. Printer registry per branch and station — سجل الطابعات**
- Does: AR كل طابعة بفرعها ومحطتها ونوعها وعنوانها · EN every printer with branch, station, kind and address.
- Who: manager, admin. Data: `Printer{id, branchId, name, kind: receipt|kitchen|label|report, station?, connection: lan|usb|bluetooth|cloud, address, width: 58|80, codepage: raster|cp864|cp1256, online, failoverId?, copies}`.
- States: online ↔ offline (heartbeat), disabled. Settings: `prt.paperWidth`, `prt.arabicMode`.
- Rules: `registryIssues`: unknown printer in a rule, failover to another branch, failover to a different kind (kitchen → receipt allowed as last resort), loops.
- Permissions: `settings.view`; edit `bo.printing:edit`. Notifications: printer offline (in-app). Audit: add/edit. Reports: uptime. UI: printer cards with status dots. Smart: detects a printer always failing at rush hour.

**P2. Routing category → printer — توجيه الطلبات**
- Does: AR كل قسم في المنيو يطبع على طابعته (مشويات على الشواية، مشروبات على البار) · EN route each menu category to its station printer.
- Who: manager. Data: `RouteRule{id, branchId, category?, channel?, station, printerId, priority}`; `matchRules`, `routeOrder(lines, channel, branch, rules, printers)`.
- Settings: `prt.kitchenCopies`.
- Rules: most specific rule wins (category + channel > category > catch-all), then priority; a line with no rule goes to the fallback printer; tickets grouped per printer.
- Permissions: `bo.printing:edit`. Audit: rule changes. Reports: tickets per station. UI: routing simulator on the printing tab. Smart: suggests rules from the menu categories that have none.

**P3. Failover — الطابعة البديلة**
- Does: AR لو الطابعة وقعت الطلب يروح للبديلة تلقائياً · EN auto-reroute to the backup printer.
- Who: system. Data: `withFailover(printerId, printers)` → {printer, hops}. Settings: `prt.failover` (on).
- Rules: follows the `failoverId` chain, stops on loops, same branch only; the ticket says «محوَّل من …».
- Permissions: n/a. Notifications: station screen + manager. Audit: reroute. Reports: failovers per day. Smart: none.

**P4. Queue monitor and retries — مراقبة الطباعة**
- Does: AR قائمة المهام العالقة والفاشلة وإعادة المحاولة · EN stuck/failed jobs with retry.
- Who: manager, cashier (own device). Data: `PrintJob{id, printerId, kind, ref, createdAt, state, attempts, reprintOf?, reason?, by?}`; `queueHealth(jobs, now, {stuckSec, maxAttempts})`.
- Settings: `prt.stuckSeconds` (30), `prt.maxAttempts` (5).
- Rules: `retryDelaySec` exponential; after max attempts → failed, needs a human.
- Permissions: `settings.view`. Notifications: stuck job alert. Audit: manual retry/cancel. Reports: success rate. UI: queue table. Smart: none.

**P5. Reprint with audit — إعادة الطباعة**
- Does: AR إعادة طباعة بسبب وبحد أقصى وعلامة «نسخة مكررة» · EN reprint with reason, limit and COPY watermark.
- Who: owner, admin, manager, accountant (default policy). Data: `reprint(job, {role, by, reason, at, device, allJobs})`.
- Settings: `prt.reprintReason` (on), `prt.maxReprints` (2), `prt.reprintWatermark`.
- Rules: errors denied | reason | limit | not_printed; every reprint writes an audit entry.
- Permissions: roles list. Notifications: owner digest of reprints. Audit: always. Reports: reprints per cashier (fraud signal). Smart: feeds the fraud pattern.

**P6. Receipt, kitchen and label templates with designer — قوالب الطباعة**
- Does: AR قوالب للفاتورة وطلبية المطبخ والملصق بمصمم بلوكات · EN block-based templates for receipt, kitchen ticket and label.
- Who: manager, owner. Data: `PrintTemplate{id, kind, width, name, blocks: TemplateBlock[header | logo | text{align,bold,size} | line | items | totals | qr{eta|feedback|menu} | field | barcode | footer{text}]}` stored as `bo_docs` kind `template`; `renderTemplate(t, data)` (header = restaurant bold, branch, address, «رقم التسجيل الضريبي»; footer = `{field}` text per line, centred); `templateIssues(t, {etaOn})`.
- Designer (`tabs/TemplateDesigner.tsx`): palette (رأس الفاتورة، الشعار، جدول الأصناف، الإجماليات، QR، التذييل، نص حر، حقل، خط فاصل) dragged onto the paper with native drag-and-drop, blocks dragged to reorder, up/down/remove buttons as the keyboard and phone path, inline editing (text, alignment, bold, size, footer lines, field, QR content); pick a printer and the preview is drawn at that printer's paper width (58 mm = 32 chars, 80 mm = 48); each printer's width is saved on the printer (`ops.savePrinter`, audit `bo.printer.save`); save / undo / new template (`ops.saveTemplate`, audit `bo.template.save`).
- Settings: `prt.logo`, `prt.qr`, `prt.labelExpiry`.
- Rules: ETA on → receipt must carry the ETA QR and tax id; label template must include expiry when the setting is on.
- Permissions: `bo.printing:edit`. Audit: template versions. UI: live preview at 58/80 mm. Smart: warns of lines that overflow the width.

**P7. Arabic shaping — تشكيل الحروف العربية**
- Does: AR الحروف العربية تطلع متصلة وفي الاتجاه الصح على الطابعات اللي مش بتدعمها · EN correct Arabic on printers without shaping.
- Who: system. Data: `shapeArabic` (presentation forms, lam-alef ligatures, strips harakat), `visualOrder`, `forPrinter(text, printer)`.
- Settings: `prt.arabicMode` (raster).
- Rules: raster mode prints the browser-rendered bitmap (best); code-page modes shape then reverse runs for RTL while keeping numbers LTR.
- Permissions: n/a. UI: shaping demo on the printing tab. Smart: none.

**P8. Logo and QR — الشعار و QR**
- Does: AR الشعار وكود QR للفاتورة الإلكترونية أو التقييم أو المنيو · EN logo and QR for ETA, feedback or menu.
- Data: `etaReceiptQr({portal, uuid, issuedAt, total, rin})`. Settings: `prt.logo`, `prt.qr` (eta).
- Rules: ETA QR only when ETA is configured, otherwise «needs owner setup: ETA_CLIENT_ID». Permissions: `bo.printing:edit`. UI: preview. Smart: none.

**P9. Columns and paper widths — تنسيق الأعمدة**
- Does: AR تنسيق اسم الصنف والسعر في أعمدة حسب عرض الورق · EN two-column layout per paper width.
- Data: `charsPerLine(58|80)` = 32 | 48, `columns(left, right, w)` wraps long names. Settings: `prt.paperWidth`.
- Rules: price never wraps; long names wrap under themselves. UI: preview. Smart: none.

**P10. Copies per document — عدد النسخ**
- Does: AR عدد نسخ الفاتورة وطلبية المطبخ لكل جهاز · EN copies per device.
- Settings: `prt.receiptCopies` (1), `prt.kitchenCopies` (1). Rules: 0–3. Permissions: `bo.printing:edit`. Audit: change. Smart: none.

**P11. Stock labels — ملصقات المخزن**
- Does: AR ملصق للتشغيلة باسم الصنف وتاريخ التحضير والصلاحية · EN batch labels with prep and expiry dates.
- Who: kitchen, storekeeper. Data: label template + batch. Settings: `prt.labelExpiry` (on).
- Rules: dates in Cairo; FEFO colour band per weekday (optional block). Permissions: `inventory.view`. Smart: prints the label automatically on receiving.

### Printing settings (13)

| Key | Setting | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `prt.receiptCopies` | نسخ فاتورة الكاشير · Receipt copies | number | 1 | device |
| `prt.kitchenCopies` | نسخ طلبية المطبخ · Kitchen ticket copies | number | 1 | device |
| `prt.arabicMode` | طريقة طباعة العربي · Arabic print mode | enum (raster \| cp864 \| cp1256) | "raster" | device |
| `prt.logo` | شعار على الفاتورة · Logo on receipt | boolean | true | branch |
| `prt.qr` | QR على الفاتورة · QR on receipt | enum (none \| eta \| feedback \| menu) | "eta" | branch |
| `prt.failover` | تحويل تلقائي لطابعة بديلة · Auto failover printer | boolean | true | branch |
| `prt.stuckSeconds` | اعتبار المهمة عالقة بعد (ثانية) · Job stuck after (s) | number | 30 | org |
| `prt.maxAttempts` | أقصى محاولات إعادة · Max retry attempts | number | 5 | org |
| `prt.reprintReason` | سبب إلزامي لإعادة الطباعة · Reason required to reprint | boolean | true | org |
| `prt.maxReprints` | أقصى عدد إعادة طباعة · Max reprints per document | number | 2 | org |
| `prt.reprintWatermark` | علامة النسخة المكررة · Reprint watermark | text | "نسخة مكررة — COPY" | org |
| `prt.paperWidth` | عرض الورق · Paper width (mm) | enum (58 \| 80) | "80" | device |
| `prt.labelExpiry` | تاريخ الصلاحية على الملصق · Expiry on stock labels | boolean | true | org |

---

## H7. لوحة التحكم — Control panel

Approval request state machine (`control.ts`): `pending ─decide(step role)→ pending (next step) | approved | rejected`;
`pending ─expireStale(now > at + expires_min)→ expired`. Settings resolve most-specific first: device › user › role › branch › org › platform › default.

**K1. Settings centre with search — مركز الإعدادات**
- Does: AR كل إعدادات المكتب الخلفي في مكان واحد بالبحث بالعربي والإنجليزي · EN every back-office setting in one searchable place.
- Who: owner, admin, manager (edit); accountant (read). Data: `SettingDef{key, headline, label{ar,en}, type, default, scope, options?, min?, max?}`, `SettingValue{key, scope, scopeId, value, by, at}`; DB `bo_settings` (unique key+scope+scopeId).
- States: default → overridden → reset. Settings: n/a (100 settings, tables in each headline).
- Rules: `searchSettings` normalises Arabic (hamza, taa marbuta, alef maqsura, harakat); `validateSetting` checks type/options/range; `canSetAt` refuses scopes finer than allowed; `resolveSetting` reports where the value came from.
- Permissions: `settings.view`; write `settings.edit` (accountant lacks it); DB policy: owner/admin/manager write. Notifications: none. Audit: every change before/after.
- Reports: overridden settings list. UI: search box, headline filter, inline edit, "from: branch" badge; overrides stored in `bo_settings` (`ops.saveSetting` / `resetSetting`, audit `bo.settings.update` / `bo.settings.reset`), written for the whole company or the current branch; "معدّل للفرع" badge and «رجّع». Smart: explains in one line what a change will affect.

**K2. Permission matrix editor — مصفوفة الصلاحيات**
- Does: AR جدول الأدوار × الصلاحيات يعدّله المالك بس، مع معاينة الفرق · EN owner-only role × permission editor with a diff preview.
- Who: owner. Data: `Matrix = Record<role, perm[]>`; `togglePerm`, `diffMatrix`, `matrixGuards`.
- States: draft → saved (owner) → (optional) approved. Settings: `ctl.ownerApprovesPermChanges` (on).
- Rules: guards: the owner keeps `settings.edit` and `audit.view`; a cashier never gets `accounting.post`; a waiter never gets `accounting.post` or `staff.payroll`; someone besides the owner must be able to post journals.
- Permissions: owner only. Notifications: all admins notified of a change. Audit: diff. UI: grid with toggles, diff list, guard warnings. Smart: flags risky grants (cash + approvals to the same role).
- Stored: `bo_docs` kind `matrix`, code `roles` (`ops.saveMatrix`), audit `bo.permissions.save` with the list of grants/revokes; RLS lets only the owner write it.

**K3. Approvals engine thresholds — محرك الموافقات**
- Does: AR قواعد الموافقة لكل عملية حسب المبلغ وسلسلة الموافقين · EN approval chains per action and amount.
- Who: owner, admin set; approvers decide. Data: `ApprovalRule{id, action, minAmount, chain: role[], expiresMin, branchId?}` (DB `bo_approval_rules`); `chainFor`, `openRequest`, `decide`, `expireStale`.
- Actions: pay_out, pay_in, adjustment, waste, manual_journal, custody_issue, custody_writeoff, reprint, period_unlock, price_change, transfer, refund.
- Settings: `ctl.approvalExpiryMin` (15), `ctl.approvalEscalateMin` (5).
- Rules: the highest threshold ≤ amount wins; branch rule beats org rule; the requester can never approve their own request; each step must be the expected role (the owner may sign any step); one person signs one step only; a decision after expiry returns `expired`.
- Permissions: rules owner/admin (DB policy); decisions by role. Notifications: push/WhatsApp to the next approver; escalation. Audit: each decision. Reports: approval time, rejections. UI: rules table + simulator. Smart: suggests thresholds from the distribution of past requests.

**K4. Audit log viewer — سجل المراجعة**
- Does: AR مين عمل إيه وإمتى ومن أنهي جهاز، بالقيمة قبل وبعد · EN who did what, when, from which device, before/after.
- Who: owner, admin, accountant. Data: `AuditEntry`; `filterAudit({actor, action, entity, from, to, branch, q})`, `auditDiff`.
- Settings: `ctl.auditRetentionDays` (730).
- Rules: append-only; Cairo-day filters; text search normalised Arabic.
- Permissions: `settings.view`. Reports: actions per user. UI: filters + diff drawer, xlsx export. Smart: unusual-hour activity highlighted.

**K5. Excel import with dry run — الاستيراد من Excel**
- Does: AR استيراد الأصناف والحسابات والموردين والرصيد الافتتاحي من Excel بتجربة الأول · EN xlsx import of items, accounts, suppliers, opening stock with a dry run.
- Who: owner, admin, accountant. Data: `IMPORT_SCHEMAS`, `validateImport(rows, cols)` → {ok[], errors[{row, col, msg}]}; parse via `readTable`.
- Stored: after the dry run, `ops.applyImport` writes the rows as `bo_docs` (items → `item` with kg/l prices turned into piastres per g/ml; accounts → `account`; suppliers → `supplier`; opening stock → a `stock_move` receipt + a `batch` per row, rows naming an unknown item or store are listed and skipped), adds an `import` run record and an audit `bo.import` entry (schema, file, rows, written).
- Settings: `ctl.importDryRun` (on).
- Rules: required columns, types, numbers with Arabic digits accepted, duplicates in file rejected; nothing is saved while errors exist.
- Permissions: `bo.control:import`. Audit: import with row count. UI: drop zone, errors table. Smart: maps Arabic column headers automatically.

**K6. Excel export — التصدير**
- Does: AR تصدير أي جدول لـ Excel باسم المستخدم · EN export any table to xlsx stamped with the user.
- Settings: `ctl.exportWatermark` (on). Permissions: per area `:export`. Audit: export. UI: `ExportButton` on every table. Smart: none.

**K7. Backups status — النسخ الاحتياطي**
- Does: AR حالة آخر نسخة احتياطية والتنبيه لو قديمة أو بتفشل · EN last backup, stale and failing alerts.
- Who: owner, platform. Data: `BackupRun{at, ok, sizeMb, target}`; `backupStatus(runs, now, rpoHours)` ok | stale | failing | never.
- Settings: `ctl.backupRpoHours` (24).
- Rules: failing after consecutive failures; storage target `BACKUP_BUCKET` → «needs owner setup» when missing.
- Permissions: owner. Notifications: owner on stale/failing. UI: status card. Smart: none.

**K8. Owner setup checklist — إعدادات المالك المطلوبة**
- Does: AR قائمة المفاتيح اللي محتاجة المالك (الفاتورة الإلكترونية، واتساب، البنك، النسخ) · EN which owner keys are missing.
- Data: `OWNER_ENV` = ETA_CLIENT_ID, ETA_CLIENT_SECRET, WHATSAPP_TOKEN, BACKUP_BUCKET, BANK_FEED_KEY; `ownerSetup(env)`.
- Rules: only presence is checked, values never shown. Permissions: owner. UI: checklist on the control tab. Smart: none.

**K9. Business day and time zone — يوم العمل والمنطقة الزمنية**
- Does: AR بداية يوم العمل (٦ الصبح) والمنطقة الزمنية القاهرة · EN business-day start and Cairo time zone.
- Settings: `ctl.businessDayStart` (06:00), `ctl.timezone` (Africa/Cairo).
- Rules: a sale at 01:30 belongs to the previous business day; DST-safe via IANA zone. Permissions: owner. Audit: change.

**K10. Session security — الأمان والجلسات**
- Does: AR طول الرقم السري والخروج التلقائي بعد الخمول · EN PIN length and idle sign-out.
- Settings: `ctl.pinLength` (4), `ctl.sessionIdleMin` (30, per role).
- Rules: shorter idle for management roles; PIN changes audited. Permissions: owner/admin. Smart: none.

**K11. Language — اللغة**
- Does: AR عربي أولاً وإنجليزي · EN Arabic first, English second. Settings: `ctl.language` (ar, per user). UI: RTL/LTR switch. Smart: none.

### Control settings (12)

| Key | Setting | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `ctl.backupRpoHours` | أقصى عمر لآخر نسخة احتياطية (ساعات) · Backup RPO (hours) | number | 24 | platform |
| `ctl.auditRetentionDays` | مدة حفظ سجل المراجعة (يوم) · Audit retention (days) | days | 730 | org |
| `ctl.approvalExpiryMin` | انتهاء طلب الموافقة بعد (دقيقة) · Approval request expires after (min) | number | 15 | org |
| `ctl.approvalEscalateMin` | تصعيد الطلب بعد (دقيقة) · Escalate pending approval after (min) | number | 5 | org |
| `ctl.pinLength` | طول الرقم السري · PIN length | number | 4 | org |
| `ctl.sessionIdleMin` | خروج تلقائي بعد خمول (دقيقة) · Auto sign-out after idle (min) | number | 30 | role |
| `ctl.importDryRun` | تجربة الاستيراد قبل الحفظ · Dry-run imports first | boolean | true | org |
| `ctl.exportWatermark` | اسم المستخدم على ملفات التصدير · Stamp exporter on exports | boolean | true | org |
| `ctl.language` | اللغة الافتراضية · Default language | enum (ar \| en) | "ar" | user |
| `ctl.timezone` | المنطقة الزمنية · Time zone | enum (Africa/Cairo) | "Africa/Cairo" | org |
| `ctl.businessDayStart` | بداية يوم العمل · Business day starts at | time | "06:00" | branch |
| `ctl.ownerApprovesPermChanges` | موافقة المالك على تغيير الصلاحيات · Owner approves permission changes | boolean | true | org |

---

## Smart layer — الطبقة الذكية (`smart.ts`, shown on the overview)

| Signal | Function | What it does | Settings |
| --- | --- | --- | --- |
| Cash-variance anomalies | `cashAnomalies(sessions, z, tolerance)` | z-score of a shift's difference against the branch's history, plus repeated shortages beyond tolerance per cashier | `ai.cashZ`, `cash.tolerance` |
| Fraud: repeated voids then shortages | `voidThenShort(sessions, {voids, repeats})` | a cashier whose shifts with ≥ N voids end short, at least M times | `ai.fraudVoids`, `ai.fraudRepeats` |
| Auto par suggestions | `suggestPar(daily, {leadDays, coverDays, serviceLevel})` | par = mean × (lead + cover) + z × σ × √lead; reorder point = mean × lead + safety stock; needs ≥ 7 days of usage | `ai.parLeadDays`, `ai.parCoverDays`, `ai.serviceLevel` |
| Expiry-driven menu push | `expiryPush(batches, items, recipes, today, withinDays)` | dishes that use stock expiring soon, ranked by value at risk — a suggestion for the menu/POS team to push | `ai.expiryPushDays`, `stk.nearExpiryDays` |
| Food-cost drift | `foodCostDrift(rows, pct, vatRate)` | dishes whose cost rose more than X%, with food cost % before and after | `rcp.driftAlertPct` |
| One feed | `smartAlerts(...)` | merges all signals with severity (info / warn / critical) and Arabic explanation | `ai.enabled`, `ai.channel`, `ai.digestTime` |

Alerts are in-app always; WhatsApp/push per `ai.channel` need the provider key. Every alert names the evidence (shifts, amounts, batches) so a manager can act.

### Smart settings (10)

| Key | Setting | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `ai.cashZ` | حساسية تنبيه فروق الكاشير (z) · Cash variance anomaly z | number | 2 | org |
| `ai.fraudVoids` | عدد الإلغاءات قبل الاشتباه · Voids before a fraud flag | number | 3 | org |
| `ai.fraudRepeats` | تكرار النمط قبل التنبيه · Pattern repeats before alert | number | 2 | org |
| `ai.parLeadDays` | مدة التوريد (أيام) · Supplier lead time (days) | days | 2 | branch |
| `ai.parCoverDays` | أيام التغطية · Cover days | days | 3 | branch |
| `ai.serviceLevel` | مستوى الخدمة للمخزون · Stock service level | enum (90 \| 95 \| 98) | "95" | org |
| `ai.expiryPushDays` | اقتراح طبق لخامة تنتهي خلال (أيام) · Push dishes for items expiring in (days) | days | 2 | branch |
| `ai.channel` | قناة التنبيهات الذكية · Smart alert channel | enum (in_app \| whatsapp \| push) | "in_app" | user |
| `ai.digestTime` | موعد ملخص التنبيهات · Daily digest time | time | "08:30" | user |
| `ai.enabled` | الطبقة الذكية مفعّلة · Smart layer on | boolean | true | org |

---

## Database (`supabase/migrations/0133_back_office.sql`)

| Table | RLS |
| --- | --- |
| `bo_settings` | members read; owner/admin/manager write |
| `bo_drawer_sessions` | cashier reads own drawers, management + accountant the branch (`in_branch`); insert only `open` with no count; only `state, closed_at, voids, updated_at` updatable (column grant); `expected`/`diff` written by `bo_submit_count` only |
| `bo_cash_moves` | read with the drawer; insert by the drawer's cashier or management while the drawer is open; checks: reason on pay-in/out, approver ≠ requester |
| `bo_temp_readings` | members read and add (own branches); owner/admin delete |
| `bo_approval_rules` | members read; owner/admin write |
| `bo_periods` | members read; owner/accountant write; trigger `bo_periods_guard`: only the owner unlocks, a locked month cannot be deleted |
| `bo_docs` | one row per back-office document: `kind` (journal, budget, safe_move, deposit, petty, people, custody, account, supplier, import, backup, branch, warehouse, item, recipe, batch, stock_move, po, transfer, printer, route, print_job, template, matrix) + `code` (unique per restaurant and kind) + `data jsonb`, with `branch_id`, `status`, `date`, `amount` for filtering. Policies through `bo_docs_can(rid, bid, kind, write)`: the matrix — owner writes, owner/admin read; stores kinds — owner/admin/manager/accountant/chef write, any member reads; printing kinds — owner/admin/manager write, any member reads; the books and everything else — owner/admin/manager/accountant only; all need `in_branch` when the row has a branch |

All seven tables carry `created_at` / `updated_at` (`set_updated_at` trigger), are in `supabase_realtime` with replica identity
full, are tracked by the history journal (`track_changes`), and grant nothing to `anon`.

Functions: `bo_submit_count(uuid, jsonb)`, `bo_periods_guard()` and `bo_docs_can(...)` (sql, stable) run with, `set search_path = ''`, EXECUTE revoked
from `public, anon`. Test: `supabase/tests/back_office_test.sql` (anon denied, blind count end-to-end, recount refused,
direct write of `expected` refused, pay-out without reason refused, two open drawers refused, accountant cannot write settings or
unlock, owner unlocks; bo_docs: accountant writes a journal but not the matrix, duplicate code refused, owner saves the matrix,
chef writes items but not journals or templates and cannot read the books, cashier reads items but writes nothing, anon denied
on the table and the function). App tests: `store.test.ts` (rows ⇄ set round trip, the screens compute the same figures from
stored rows, imports, and every write through an in-memory LocalAdapter with its audit entry).

## Coverage

| Headline | Capabilities | Settings |
| --- | --- | --- |
| H1 Finance | 12 | 15 |
| H2 Cash box & cash | 12 | 14 |
| H3 Custody | 11 | 11 |
| H4 Stores & storage | 12 | 14 |
| H5 Recipe formulas | 11 | 11 |
| H6 Printing | 11 | 13 |
| H7 Control panel | 11 | 12 |
| Smart layer | 6 signals | 10 |
| **Total** | **80 + 6** | **100** |

## Not yet wired (next steps)

- The saved permission matrix (`bo_docs` kind `matrix`) is stored and audited but `auth/permissions.ts` still enforces the built-in `MATRIX`; wiring the stored one into `can()` belongs to the auth owners.
- The cloud first-run demo leaves drawers out (they need real cashiers); drawers come from the POS shift flow.
- The local demo keeps 14 days of stock history (enough for par learning) so the first-run seed stays light.
- Device / user / role-scoped settings are written at company or branch scope from the settings centre; per-device editing belongs on the device's own settings screen.
- The Sufra Market GRN hook is the `receiveAgainstPo` contract (`marketGrnId` on the PO); the Market team calls it.
- Owner keys: `ETA_CLIENT_ID`, `ETA_CLIENT_SECRET` (e-receipts), `WHATSAPP_TOKEN` (reminders/alerts), `BACKUP_BUCKET` (backups), `BANK_FEED_KEY` (bank reconciliation).

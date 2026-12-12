# الفروع والصالة — Sufra branches & hall (spec)

Owner's words: multi-branch organisation, branch rules and conditions with HQ locks, branch staff, branch sourcing,
an HQ control tower, and a deep hall (dining room) layer. Depth standard: `docs/spec/DEPTH-STANDARD.md`.
Westeros was not used for this domain (no menu items, recipes or manufacturing screens taken).

## 0. Shape, contract and conventions

| Thing | Where |
| --- | --- |
| Types (shared with Market, Back-office, HR) | `sufra-os/src/data/branchTypes.ts` |
| Pure logic + tests | `src/modules/cc/branches/{org,rules,staff,sourcing,hq,smart,geo,settings,docs}.ts`, `src/modules/cc/hallmgr/hall.ts`; tests `*.test.ts` next to them |
| API for other teams | `src/modules/cc/branches/api.ts` (`rulesFor`, `profileOf`, `sourceFor`, `branchPrice`, `voidVerdict`, `transferIdeas`, …) |
| Storage | one collection `branchDocs` (table `branch_docs`), `kind` discriminator, typed by `readState()` |
| Demo data | `src/data/branchSeed.ts` → 3 branches (مدينة نصر، الشيخ زايد، الإسكندرية) next to the existing ones, 2 brands, rules, staff, loans, sources, transfers, budgets, 42 days of history with planted anomalies, live snapshots, stock positions, a waitlist |
| Screens | `/branches/*` (الفروع وقواعدها: org · rules · staff · sourcing · settings), `/hq` (برج المراقبة), `/hall-manage` (إدارة الصالة) |
| Registration | `cc/branches/module.tsx` (`cc-branches`, `settings.view`), `cc/hq/module.tsx` (`cc-hq`, `dashboard.view`), `cc/hallmgr/module.tsx` (`cc-hallmgr`, `floor.manage`) — auto-discovered by `registry.tsx`; screens in `cc/lib.ts` SCREENS; tab areas in `cc/access.ts` (`branches.org`, `branches.rules`, `branches.staff`, `branches.sourcing`, `hq.tower`, `hall.board`) |
| Fine permissions | `cc/branches/perms.ts` (11 keys, added to the roles screen through `cc/perms.ts`): `branches.profile`, `branches.rules`, `branches.lock`, `branches.staff`, `branches.loan`, `branches.sourcing`, `branches.transfer`, `branches.budget`, `hq.view`, `hall.manage`, `hall.layout` |
| SQL | `supabase/migrations/0114_branch_docs.sql` + `supabase/tests/branch_docs_test.sql` (run `supabase/tests/branch_docs_run.sh` as a Postgres superuser) |
| Settings catalogue | `cc/branches/settings.ts` (`DEFAULT_SETTINGS`, 65 settings in 6 sections) + the 24 branch rules of `rules.ts` (`RULES`) |

**Money** is `Units` (100 000 per pound, `@/lib/money`), rounded to piastres with `roundMinor`; rates are basis points
(14% = 1400). **Time**: every day and clock time is Africa/Cairo (`geo.ts → localParts`); a window that closes after midnight
belongs to the day it opened (Friday 12:00–02:00 covers Saturday 01:30); the Egyptian work week starts Saturday.
Every row carries `restaurant_id` (= org_id) and, when it belongs to one place, `branch_id`.

**Defaults for every capability unless it says otherwise**
- **Audit:** every write goes through `docs.ts` (`putDoc`, `addDoc`, `patchDoc`, `removeDoc`) which writes `audit_log`
  (`db.audit(action, "branchDocs", id, {before, after})`, actor = the signed-in member, device from the session). Table and
  check writes on the hall screen audit `hall.*`. `branch_docs` is also in the change journal (`track_changes()`).
- **UI states:** loading from the live store; empty states with the next action; toasts for success / warnings; RTL first,
  Latin digits with `num`; 360 px: one column, tables scroll, segmented controls scroll; tablet two columns; desktop up to six
  table tiles per row. Offline: the local adapter keeps working and syncs.
- **Notifications:** in-app (alerts on HQ, badges on tabs, toasts). SMS / WhatsApp go through the messaging layer; without a
  provider the screen says «needs owner setup: VITE_WAITLIST_SMS_PROVIDER» and opens WhatsApp / SMS on the device with the
  message ready (`notifyLink`).
- **RLS:** `branch_docs` rows are visible to members of the restaurant in the row's branch (or org rows); figures (day stats,
  budgets, chains, loans, headcount) are for owner/admin/manager/accountant; org rows are written by owner/admin only;
  branch rows by managers of that branch; hall rows (waitlist, table-state) by anyone working in that branch; a transfer or
  loan is also visible/editable to the sending branch. Policy acknowledgement goes through `branch_policy_ack()` (security
  definer, `search_path = ''`, EXECUTE revoked from anon).

**Open owner decisions → settings with defaults**: one brand or many (many, `org.multiBrand` on) · prices VAT-exclusive (exclusive, the
menu price plus VAT) · branch may override open rules (yes, no approval) · loans need both managers (yes) and HQ (no) · sourcing
nearest | fixed | cheapest (nearest, internal first) · transfer price cost | cost + markup (cost) · budgets hard stop (no,
warn at 80%) · league by sales | covers | avg check | health | labour (sales) · waitlist channel WhatsApp | SMS | none
(WhatsApp) · after payment the table goes dirty (yes) · merge across halls (no) · auto-seat (suggest only, off).

---
## H1. تنظيم الفروع — Multi-branch organisation

Branch lifecycle (`org.ts → canTransition`): `draft ─activate(owner|admin)→ active ─pause(owner|admin|manager)→ paused
─resume(owner|admin|manager)→ active`; `draft|active|paused ─close(owner|admin)→ closed` (final). Activating checks
`validateProfile` (required address, Egyptian phone, 9-digit tax number when `org.requireTaxIds`, geo when `org.requireGeo`,
valid hours).

**O1. Organisation tree — شجرة الشركة**
- Does: AR الشركة ← البراندات ← الفروع ← الصالات، بعدد الترابيزات والكراسي · EN org → brands → branches → halls with table and seat counts.
- Who: owner, admin (all); manager (own branches). Data: `buildOrgTree(brands, branches, profiles, zones, tables)` → `OrgTree{brands[], branches, halls, seats}`; seats per table `tableSeats` (override or 2 per 60 cm).
- States: none (derived). Settings: `org.multiBrand` (true, org). Rules: closed halls skipped; branches without a brand grouped under «فروع من غير براند»; central kitchens marked.
- Permissions: area `branches.org` view. Notifications: none. Audit: none (read). Reports: brand / branch / hall / seat counts tiles.
- UI: brand cards with branch cards (status, open-now, today's hours, halls). Smart: open-now badge per branch from the hours engine.

**O2. Brands — البراندات**
- Does: AR براند لكل مفهوم (اسم، لون، نوع مطبخ) وربط الفروع بيه · EN brands with name, colour, cuisine; branches belong to one.
- Who: owner/admin. Data: `Brand{id, name{ar,en}, color, logo, cuisine, active}`; doc `kind=brand`, `code=brand:<id>`, org row.
- States: `active ↔ inactive`. Settings: `org.multiBrand`. Rules: a brand layer of rules sits between org and branch (H2).
- Permissions: `branches.profile` + area edit. Audit: `branches.brand.save`. Reports: branches per brand. UI: brand sheet. Smart: brand inherited into the receipt header.

**O3. Branch profile — بيانات الفرع**
- Does: AR العنوان، المدينة والمنطقة، التليفون والواتساب والإيميل، المدير، عدد الكراسي · EN address, city/area, phones, email, manager, seats.
- Who: owner/admin/manager (own branch). Data: `BranchProfile{branchId, brandId, status, city, area, address, geo, phone, whatsapp, email, taxRegNo, commercialRegNo, etaBranchCode, currency, vatMode, vatBp, serviceBp{dineIn,takeaway,delivery}, receiptHeader[], receiptFooter[], hours, specialDays[], ramadan, seats, managerId, openedOn}`; doc `kind=profile`, one per branch (unique index).
- States: lifecycle above. Settings: `org.requireGeo`, `org.requireTaxIds`, `org.defaultCurrency`. Rules: Egyptian mobile/landline regex; validation per field shown inline.
- Permissions: `branches.profile`; others read-only. Audit: `branches.profile.save`, `branches.status.<to>`. Reports: missing-data count in the sheet header. UI: tabbed sheet (data · hours · tax & service · receipt). Smart: «انسخ الإعداد من فرع» (`cloneProfile`, never copies identity fields).

**O4. Location — الموقع**
- Does: AR خط العرض والطول للفرع عشان أقرب مصدر وأقرب فرع ونطاق التوصيل · EN branch geo for nearest source, nearest branch and delivery radius.
- Data: `GeoPoint{lat,lng}`. Rules: road distance = haversine × `sourcing.roadFactor` (1.3). Used by H4 and `delivery.radiusKm`. Permissions: `branches.profile`. Audit: with the profile. Smart: nearest branch for a guest address (`nearestBranch`).

**O5. Weekly hours with past-midnight windows — مواعيد الأسبوع**
- Does: AR فترة أو أكتر لكل يوم، والقفل بعد نص الليل محسوب صح · EN one or more windows per weekday; windows past midnight belong to the opening day.
- Data: `WeeklyHours{0..6: Interval[]}`. Rules: `isOpenAt` checks today then yesterday's overnight window; `openMinutes` per day; Africa/Cairo. Settings: `org.timezone` (Africa/Cairo). UI: one text field per day (`12:00-01:00, 17:00-23:00`), parser drops bad pieces. Smart: «فاتح لحد 01:00» / «بيفتح 12:00».

**O6. Holidays and special days — الإجازات والأيام الخاصة**
- Does: AR يوم مقفول أو بمواعيد خاصة (عيد، مناسبة) بيغلب على كل حاجة · EN closed or special-hours days that win over everything.
- Data: `SpecialDay{date,label,closed,intervals}`. Rules: special > Ramadan > weekly (`hoursFor`). UI: list with add row. Audit: profile save.

**O7. Ramadan hours — مواعيد رمضان**
- Does: AR مواعيد خاصة من يوم لحد يوم (إفطار وسحور) · EN a date range with its own windows (iftar to suhoor).
- Data: `RamadanHours{enabled, from, to, intervals}`. Settings: `org.ramadanAuto` (true, offers the range each year). Rules: inclusive range, overnight windows allowed.

**O8. Tax identity and e-invoice code — البيانات الضريبية**
- Does: AR رقم التسجيل الضريبي والسجل التجاري وكود الفرع في الفاتورة الإلكترونية · EN tax registration, commercial register, ETA branch code.
- Rules: 9-digit tax number; ETA code required to activate. Settings: `org.requireTaxIds` (true). Used by the receipt and e-invoice teams.

**O9. Receipt header and footer — رأس وذيل الإيصال**
- Does: AR سطور الفرع في الإيصال مع معاينة، وسطور الشركة بتتورث · EN branch receipt lines with a live preview; company lines inherited.
- Rules: `receiptLines(org, brand, profile, name, inheritFooter)` — brand name, branch, address, phone, legal lines; footer = branch lines then org lines when `org.receiptFooterInherit` (true), else branch lines replace them. UI: preview card in monospace.

**O10. VAT mode and service charge — الضريبة والخدمة**
- Does: AR الأسعار شاملة أو الضريبة بتتضاف، ونسبة خدمة لكل نوع طلب، مع تجربة على مبلغ · EN VAT inclusive/exclusive and service per order type, with a calculator.
- Rules: service on net; VAT on net + service (Egyptian practice); inclusive splits VAT out; all rounded to piastres (`priceBreakdown`). Settings: `org.defaultVatMode` (exclusive), `org.defaultVatBp` (1400), `org.defaultServiceBp` (1200, dine-in). Reports: breakdown per order type.

**O11. Branch code and numbering — كود الفرع**
- Does: AR كود تلقائي للفرع (BR-01…) بيملا أول فراغ · EN automatic branch codes filling the first gap. Settings: `org.branchCodePrefix` ("BR"). Rules: `nextBranchCode`.

**O12. Capacity — السعة**
- Does: AR عدد الصالات والترابيزات والكراسي لكل فرع · EN halls, tables and seats per branch (`capacitySummary`). Used by HQ occupancy and hall KPIs (seat-hours).

**Settings (H1, 11):** `org.multiBrand` true · `org.defaultCurrency` EGP · `org.defaultVatMode` exclusive · `org.defaultVatBp` 1400 ·
`org.defaultServiceBp` 1200 · `org.branchCodePrefix` BR · `org.requireGeo` true · `org.requireTaxIds` true · `org.ramadanAuto` true ·
`org.timezone` Africa/Cairo · `org.receiptFooterInherit` true (all org scope).

---
## H2. قواعد وشروط الفروع — Branch rules & conditions (inheritance + locked by HQ)

Model: a rule book of 24 keys (`rules.ts → RULES`, each with type, default, min/max, Arabic and English label/help) and
layers `RuleLayer{scope: org|brand|branch, scopeId, values, locked[], effectiveFrom, note}`. `resolveRules` = default → org →
brand → branch; a key locked by a higher layer cannot be changed below (the lower value is reported as `ignoredOverride`);
future-dated layers wait for their day. Every resolved rule says its source and lock (`ResolvedRule`).

**R1. Layered rule book — القواعد بالوراثة**: AR قيمة لكل قاعدة من الشركة ثم البراند ثم الفرع · EN one value per rule resolved company → brand → branch. Who: owner/admin (org, brand), manager (own branch). Permissions: area `branches.rules` + `branches.rules`; org/brand need `branches.lock`. Audit: `branches.rules.set` / `.clear`. UI: grouped list with source label, reset-to-above button.
**R2. Locked by HQ — القفل من الإدارة**: AR الإدارة تقفل أي قاعدة فالفرع مايقدرش يغيّرها · EN HQ locks a key for every layer below. Rules: `canOverride`, `setOverride` refuses; locking stores the current value. Settings: `rules.showLockedToBranch` (true). Audit: `branches.rules.lock` / `.unlock`. Smart: ignored overrides listed on the comparison view.
**R3. Effective dating — قواعد بتاريخ بداية**: AR قاعدة تبدأ من يوم معين لوحدها (أسعار رمضان) · EN layers that start on a date. Settings: `rules.effectiveDating` (true). UI: «قواعد هتبدأ بعدين» panel.
**R4. Pricing — الأسعار**: `price.adjustBp` (0, ±50%) and `price.roundTo` (0 pounds). `branchPrice(central, rules)` = central × (1 + adj) rounded half-up to `roundTo` pounds. Setting `rules.priceAdjustMaxBp` (2000) caps branches. Used by POS/menu teams.
**R5. Menu availability — إتاحة المنيو**: `menu.hiddenCategories`, `menu.hiddenItems` (lists); `isSoldHere(rules, item)`. Used by POS and online ordering.
**R6. Discounts allowed — الخصومات**: `discount.maxBp` (1500), `discount.reasons` (list). `discountVerdict` → ok / needs approval (above max) / denied (reason not allowed). Default lock in the demo: org locks discount, void and cash keys.
**R7. Max void without approval — الإلغاء**: `void.maxWithoutApproval` (150 EGP), `void.maxCountPerShift` (5). `voidVerdict(amount, voidsThisShift)`.
**R8. Cash limits — حدود النقدية**: `cash.drawerMax` (20 000), `cash.safeDropAt` (15 000). `cashState(inDrawer)` → ok / drop / over; HQ alert at `hq.cashAlertBp` of the limit.
**R9. Opening and closing checklists — قوائم الفتح والقفل**: `checklist.opening`, `checklist.closing` (template kinds required; the checklists module runs them).
**R10. Delivery radius and minimum — التوصيل**: `delivery.radiusKm` (6), `delivery.minOrder` (150), `delivery.fee` (25). `deliveryVerdict(km, subtotal)` → ok with fee / denied (outside radius / below minimum).
**R11. Reservation policy — الحجز**: `reservation.maxParty` (12), `reservation.leadMin` (60), `reservation.depositAboveParty` (8), `reservation.depositPerGuest` (100), `reservation.holdMin` (15). `reservationVerdict(party, minutesAhead)` → ok + deposit / denied.
**R12. Tipping policy — البقشيش**: `tip.allowed` (true), `tip.mode` pooled | individual | house (pooled), `tip.suggestedBp` (1000), `tip.houseShareBp` (0). `tipSplit(tip, waiterId, onShift)` with largest-remainder so piastres never drift.
**R13. Branch comparison and compliance — مقارنة القواعد**: AR جدول بالقواعد المختلفة بين الفروع والتعديلات اللي اتجاهلت · EN where branches differ and which overrides were ignored (`diffRules`). Settings: `rules.complianceAlerts` (true). Reports feed the HQ health score (compliance part).
**R14. Validation — التحقق**: `checkValue` per type (bp, money, int, km, minutes, bool, list, enum) with min/max; bad values never save (toast with the reason).

Common fields for R1–R14 — Who: owner/admin set org and brand; managers set their branch where open; cashiers/waiters
never see the screen but every check is applied in their flows. Data: doc `kind=rules`, one per scope (+ dated ones). States:
none per rule; a layer is pending → active on `effectiveFrom`. Notifications: `rules.notifyOnOverride` (true) — HQ in-app note
when a branch changes a value; `rules.overrideNeedsApproval` (false) marks the toast «مستنية موافقة». UI: 360 px stacks the
label above the input; locked rows show a lock badge. Smart: HQ policy push (H5) writes rules in bulk.

**Settings (H2, 10 + 24 rule keys):** `rules.allowBranchOverrides` true · `rules.overrideNeedsApproval` false · `rules.showLockedToBranch` true ·
`rules.effectiveDating` true · `rules.keepHistoryDays` 365 · `rules.priceAdjustMaxBp` 2000 · `rules.notifyOnOverride` true ·
`rules.complianceAlerts` true · `rules.pushRequiresAck` true · `rules.ackDeadlineHours` 24 (org scope); plus the 24 rule keys above
(scope org / brand / branch).

---
## H3. موظفين الفروع — Branch staff

**S1. Multi-branch assignment — الموظف في أكتر من فرع**: AR تسجيل الموظف في فرع أو أكتر بتاريخ بداية ونهاية · EN assign a member to one or more branches with dates. Data: `StaffAssignment{memberId, branchId, role, home, grant[], deny[], from, to}`; doc `kind=assignment`. States: `active → ended` (manager). Setting: `staff.multiBranch` (true). Rules (`assignmentErrors`): one home branch, no overlapping assignment at the same branch, dates in order. Audit: `branches.staff.assign`, `.end`.
**S2. Per-branch role — دور مختلف في كل فرع**: AR ويتر في فرع وكاشير في فرع تاني · EN a different role per branch (`roleAt`). 11 branch roles (`BRANCH_ROLES`).
**S3. Per-branch permissions — صلاحيات حسب الفرع**: AR صلاحيات زيادة أو ممنوعة في فرع بعينه · EN grant / deny on top of the role (`permsAt(base, member, branch, assignments, day)`).
**S4. Rosters across branches — الجداول بين الفروع**: AR كشف تداخل الورديات في فرعين، الراحة الأقل من الحد، الساعات الزيادة، وردية في فرع مش متسجل فيه · EN overlap across branches, short rest, weekly hours, unassigned branch (`rosterIssues` over HR's `rotaShifts`). Settings: `staff.minRestHours` (10), `staff.maxWeeklyHours` (48, week from Saturday), `staff.crossBranchOverlapBlock` (true).
**S5. Who is on shift — مين في الوردية**: `onShiftAt(shifts, branch, day, minutes)` including overnight shifts.
**S6. Cover candidates — مين يغطي**: `coverCandidates(slot, …)` — free, assigned to that branch first, fewest hours, no clash.
**S7. Loans — الإعارة**: AR موظف يروح فرع تاني لفترة · EN lend a member for dates. Data: `StaffLoan{memberId, kind:"loan", fromBranchId, toBranchId, from, to, reason, role, requestedBy, approvals[]}`; doc `kind=loan`, `LN-0001`. States: `requested → approved → active → returned-due/returned`, `→ rejected`, `→ cancelled` (`loanStatus`). Rules (`loanErrors`): different branches, not in the past, ≤ `staff.maxLoanDays` (14). On approval the dated assignment is added (`applyLoan`).
**S8. Permanent transfer — النقل**: kind `transfer`, notice ≥ `staff.transferNoticeDays` (7); approval closes the old home and opens the new one.
**S9. Manager approvals — موافقة المديرين**: both managers (`staff.loanNeedsBothManagers` true) and HQ (`staff.loanNeedsHq` false); `pendingSides` shows who is left. Permission `branches.loan`. Audit: `branches.loan.request|approve|reject|apply`.
**S10. Headcount targets — العدد المطلوب**: `HeadcountTarget{branchId, role, target, min}` vs live assignments (`headcount`) → ok / under / critical / over. Setting `staff.headcountAlerts` (true).
**S11. Labour cost — تكلفة العمالة**: `labourBp(labour, sales)` vs `staff.labourTargetBp` (2500); shown in HQ comparison and league.

Common: Who — owner/admin (all branches), manager (own branches), HR team reads the API. Permissions: area `branches.staff`
+ `branches.staff` / `branches.loan`. Notifications: in-app badge on «الإعارة والنقل» for pending approvals; WhatsApp to the
member needs the messaging key. Reports: people per branch, loans by status, headcount gaps, roster clashes. UI: segmented
views (people · loans · headcount · roster clashes), sheets for new assignment / loan with live validation. Smart: staffing
suggestions from forecast covers (H5 / X3) and cover candidates.

**Settings (H3, 10):** `staff.multiBranch` true · `staff.loanNeedsBothManagers` true · `staff.loanNeedsHq` false · `staff.maxLoanDays` 14 ·
`staff.minRestHours` 10 · `staff.maxWeeklyHours` 48 · `staff.crossBranchOverlapBlock` true · `staff.headcountAlerts` true ·
`staff.labourTargetBp` 2500 · `staff.transferNoticeDays` 7.

---
## H4. توريد الفروع — Branch sourcing (functions for Market / Back-office)

Transfer state machine (`sourcing.ts → canMoveTransfer`): `draft ─request(requester|to|hq)→ requested ─approve(from|hq)→
approved ─dispatch(from|hq, sent qty on every line)→ dispatched ─receive(to|hq, received qty on every line)→ received |
partial ─receive→ received`; `requested ─reject(from|hq)→ rejected`; `draft|requested|approved ─cancel→ cancelled`. Above
`sourcing.transferApprovalAbove` only HQ approves.

**P1. Source nodes — مصادر التوريد**: warehouse, central kitchen, supplier, branch. `SourceNode{id, kind, name, branchId, supplierId, geo, categories[], radiusKm, leadHours, cutoff, days[], minOrder, active}`; doc `kind=source`.
**P2. Routing rules per branch — قواعد التوريد**: `SourcingRule{branchId, category|"*", mode fixed|nearest|cheapest, primary, fallbacks[]}`; category rule beats the `*` rule.
**P3. Nearest-source routing with ETA — أقرب مصدر وميعاد الوصول**: `rankSources(branch, category, nodes, rules, s, at, price?)` → ordered `RankedSource{source, km, eta, reason, internal}`; covers radius and category; internal first when `sourcing.preferInternal`; `etaDay` honours cut-off time, lead hours and delivery weekdays (Cairo). `sourceFor` = first.
**P4. Nearest branch — أقرب فرع**: `nearestBranch(point, branches)` for delivery / call-centre routing.
**P5. Transfer document — إذن التحويل**: `TransferDoc{number TR-0001, fromBranchId, toBranchId, from/toLocationId, lines[{itemId, name, unit, qty, sentQty, receivedQty, unitCost}], status, reason, needBy, history[]}`; `nextTransferNumber`; printable sheet.
**P6. Transfer workflow — دورة التحويل**: state machine above, actor from the member's branches (`from`, `to`, `hq`). Audit: `branches.transfer.<status>` with before status.
**P7. Variances — فروقات الاستلام**: `variances(doc, s)` per line (sent − received, value) with alert above `sourcing.varianceAlertBp` (300).
**P8. Transfer pricing — تسعير التحويل**: `transferUnitPrice` at cost or cost + `sourcing.transferMarkupBp` (0); `transferValue` per stage.
**P9. Stock posting — الترحيل للمخزون**: `toStockLines(doc)` gives the Market/stores team the received lines to post.
**P10. Budgets — الميزانيات**: `BranchBudget{branchId, month, category|"*", amount, spent}`; `budgetCheck(..., amount)` → ok / warn (≥ `sourcing.budgetWarnBp` 8000) / over, `blocked` when `sourcing.budgetHardStop` (false).
**P11. Approval chains — سلاسل الموافقة**: `ApprovalChain{branchId|null, kind purchase|transfer|expense|loan, tiers[{above, role}]}`; `approversFor`, `nextApprover`. Branch chain beats the org chain.
**P12. Transfer suggestions — اقتراحات التحويل**: `transferIdeas(stock, geo, s)` — an item a branch holds more than `sourcing.overstockDays` (10) of while another has less than `sourcing.shortDays` (2), nearest pair first, quantity to the overstock line; one tap creates the request.

Common: Who — owner/admin/manager (both branch sides), storekeeper (dispatch / receive through the stores team), accountant
(budgets). Permissions: area `branches.sourcing` + `branches.transfer`, `branches.budget`. Notifications: badge on pending
transfers; WhatsApp to the receiving manager needs the messaging key. Reports: transfers by status and value, budget use,
variances, suggestions. UI: segmented views; transfer sheet with line inputs for the stage (sent / received), history,
print. Smart: P12 suggestions, P3 ranking with ETA.

**Settings (H4, 12):** `sourcing.routing` nearest · `sourcing.roadFactor` 1.3 · `sourcing.preferInternal` true · `sourcing.transferApprovalAbove` 5 000 EGP ·
`sourcing.transferPricing` cost · `sourcing.transferMarkupBp` 0 · `sourcing.partialReceiveAllowed` true · `sourcing.varianceAlertBp` 300 ·
`sourcing.budgetHardStop` false · `sourcing.budgetWarnBp` 8000 · `sourcing.overstockDays` 10 · `sourcing.shortDays` 2.

---
## H5. برج المراقبة — HQ control tower

**Q1. Live totals — الأرقام دلوقتي**: `totals(live)` → sales, covers, orders, open tables / tables, kitchen late, staff on shift / planned, cash, waiting, avg check, occupancy bp. KPI strip.
**Q2. Live branch cards — كروت الفروع**: per outlet: sales, covers, tables, late tickets, staff, waiting, health grade, alert count. Data: `BranchLive` (doc `kind=live` for pushed snapshots; the live-ops team can push from POS).
**Q3. Alerts — التنبيهات**: `alerts(live, s, cashLimit, names)` — kitchen late (count ≥ 1, avg > `hq.kitchenLateMin`), cash near the branch's `cash.drawerMax` (`hq.cashAlertBp`), staff gap (`hq.staffGapAlert`), voids / discounts above `hq.voidAlertBp` / `hq.discountAlertBp`, waiting ≥ `hq.waitingAlert`; danger first.
**Q4. Anomaly detection — كشف الغريب**: `detectAnomalies(dayStats, yesterday, hq.anomalyZ)` — z-score against the same weekday of the last 6 weeks (fallback 14 days); sales/covers both ways; voids, discounts, complaints, turn time, labour only up. Demo plants a sales drop (مدينة نصر) and a voids spike (الإسكندرية).
**Q5. Period comparison — المقارنة**: `compare(stats, ids, today, hq.compareDays)` — last N days vs the N before: sales, covers, avg check, labour %, food %, void %, turn time, rating, deltas.
**Q6. League table — ترتيب الفروع**: `league(rows, metric, lowerIsBetter)` with ties sharing a rank; metric picker (`LEAGUE_METRICS`).
**Q7. Health score — صحة الفرع**: `healthScore(c, s, turnTarget, compliance)` 0–100 from sales trend, service (turn, complaints), cost (prime cost), quality (rating), compliance (alerts, unacked policies, ignored overrides); weights `hq.healthWeights`; grade A/B/C/D.
**Q8. Policy push — نشر السياسات**: `PolicyPush{title, values, lock, branchIds[], note, pushedAt, acks{}}`; `applyPolicy` writes the values to the target branches' layers, or with `lock` onto the org layer locked (and removes branch overrides of those keys). Permission `branches.lock`. Audit `hq.policy.apply`, `hq.policy.push`.
**Q9. Acknowledgements — تأكيد الاستلام**: `ackStatus(p, ids, s, now)` → acked / missing / overdue (after `rules.ackDeadlineHours`). Branch managers acknowledge through `branch_policy_ack()` (DB) / `ackPolicy()` (app). Audit `hq.policy.ack`.
**Q10. Staffing suggestions — اقتراح الموظفين**: `forecastCovers` (same weekday, last 4 weeks × recent trend clamped ±25%) → `staffingPlan` (Egyptian day curve, covers per hour per role, minimums) → `staffingGaps` vs today's roster → `staffingSummary` (short / over per role and the short hours).
**Q11. Compliance view — الالتزام**: ignored overrides and unacknowledged policies feed Q7 and the rules comparison (R13).

Common: Who — owner, admin, manager (own branches; RLS narrows), accountant (figures). Permissions: module `dashboard.view`,
area `hq.tower`, fine key `hq.view`; policy push `branches.lock`. Notifications: in-app alerts list; push/WhatsApp for danger
alerts needs the messaging key. Reports: everything above; export through the table component. UI: KPI strip; 2-column
desktop (cards + alerts), stacked on phone. Refresh: live store + `hq.refreshSec`.

**Settings (H5, 11):** `hq.refreshSec` 30 · `hq.kitchenLateMin` 20 · `hq.cashAlertBp` 9000 · `hq.staffGapAlert` 2 · `hq.voidAlertBp` 200 ·
`hq.discountAlertBp` 800 · `hq.waitingAlert` 6 · `hq.anomalyZ` 2 · `hq.healthWeights` {sales 30, service 25, cost 20, quality 15, compliance 10} ·
`hq.leagueMetric` sales · `hq.compareDays` 7.

---
## H6. إدارة الصالة — Hall depth

Nine table states (`hall.ts → HALL_STATES`) and who may move them (`MOVES`, `canMove(from, to, role)`):
`free → seated (host|waiter|manager) | reserved (host|manager) | blocked (manager) | dirty`; `reserved → seated | free | blocked`;
`seated → ordered | bill | free`; `ordered → eating | bill`; `eating → bill | ordered`; `bill → paid (cashier|waiter|manager) |
eating`; `paid → dirty | free (busser|manager)`; `dirty → free (busser|waiter|host|manager)`; `blocked → free (manager)`.
Stored `DiningTable.status` keeps 7 values (`toTableStatus`: eating → ordered, paid → bill); the sub-state and who moved it
live in a `table-state` doc (`TableStateMark{tableId, state, at, by}`); `deriveState` reads the mark, the check (paid) and the
orders (all served → eating).

**H6.1 Nine-state board — حالة كل ترابيزة**: tiles per hall with state, minutes in state, turn time, party/seats, waiter; state counters. Who: host, waiter, cashier, busser, manager.
**H6.2 Role-checked transitions — الحركة حسب الدور**: the sheet shows only legal next states; illegal ones are disabled with the reason. Audit: `hall.state.<state>` (mark doc) + the table update.
**H6.3 Timers and alerts — التوقيت والتنبيه**: `stateAlerts` — a table longer than `hall.stateAlertMin[state]` in its state (danger at 1.5×) and parties past `hall.turnTargetMin`; banner of badges.
**H6.4 Turn time — مدة القعدة**: from the check's `openedAt` (seated) to `closedAt`; `turnMinutes`, average and median in KPIs.
**H6.5 Merge tables — دمج**: `canMerge` (≥ 2, none blocked/dirty, at most one occupied, same hall unless `hall.allowMergeAcrossZones`); the check's `tableIds` gets all tables (primary first). Audit `hall.merge`.
**H6.6 Split — فصل**: `splitPlan` — the primary keeps the check; used tables go dirty, unused free. Audit `hall.split`.
**H6.7 Move party — نقل**: `canMoveParty` (target free/reserved, seats ≥ party); check moves; old table dirty. Audit `hall.move`.
**H6.8 Walk-in waitlist — قائمة الانتظار**: `WaitlistEntry{name, phone, party, prefs[], joinedAt, quotedMin, status, notifiedAt, channel, tableIds, note}`; states `waiting → notified → seated | left | no_show`, `waiting → seated | left` (`canWaitMove`). Honest quote `quoteWait` from the tables that fit, turn target, cleaning time, place in line, `hall.quoteBufferMin`, rounded to 5 min.
**H6.9 SMS / WhatsApp hook — رسالة «ترابيزتك جاهزة»**: `readyMessage` (AR/EN) + `notifyLink` (wa.me / sms:) by `hall.waitlistNotify`; provider slot `VITE_WAITLIST_SMS_PROVIDER` («needs owner setup» when missing).
**H6.10 No-show — ماجاش**: `isNoShow` after `hall.waitlistHoldMin`; the row turns red and offers «ماجاش».
**H6.11 Seating suggestions / auto-seat — اقتراح الترابيزة**: `seatSuggestions(party, prefs, tables, s, {waiterId})` — score 0–100 = fit 45 + preferences 25 + waiter load 20 + ready 10, pairs of neighbouring free tables for big parties, reasons in Arabic; one tap seats the party and marks the entry seated. Setting `hall.autoSeat` (false: suggest, host taps), `hall.seatPreferSection` (true).
**H6.12 Host stand — الاستقبال**: waitlist + suggestions + counters on one view (the host module keeps its own screen; this is the manager's stand).
**H6.13 Sections and waiter load — الأقسام وحمل الويتر**: `waiterLoads` (tables, covers, needy) vs `hall.maxCoversPerWaiter`; `balanceSections` cuts the room into contiguous runs of equal seats and writes `tables.waiterId`. Audit `hall.sections.balance`.
**H6.14 Hall KPIs — مؤشرات الصالة**: `hallKpis(turns, seats, openHours)` → turns, covers, avg / median turn, covers per waiter, revenue, RevPASH (revenue per available seat-hour over today's opening hours), seat use %, avg check per cover.
**H6.15 Floor-plan checks — فحص التصميم**: `crowded` (pairs closer than 60 cm), `autoNumber` (right-to-left rows), `snap` to `hall.gridCm`; `align` and `distribute` helpers for the floor designer.

Common: Data uses `tables`, `checks`, `orders`, `zones`, `memberships` of the current branch (`useFloorData`) plus
`branch_docs` (waitlist, table-state). Permissions: module `floor.manage`, area `hall.board` (view / edit), layout tools for
owner/admin/manager (`hall.layout`). Notifications: in-app badges; guest message via WhatsApp/SMS link. Offline: writes queue
in the local adapter; two devices moving the same table: last write wins, the mark keeps who and when. UI: 2 tiles per row
on phone, 4 on tablet, 6 on desktop; sheets for actions. Smart: H6.11 auto-seat, H6.8 honest quotes, H6.13 balancing,
H5 staffing suggestions from forecast covers.

**Settings (H6, 11):** `hall.turnTargetMin` 75 · `hall.stateAlertMin` {seated 5, ordered 25, eating 50, bill 8, paid 6, dirty 7,
reserved 15, free 0, blocked 0} · `hall.autoDirtyOnPaid` true · `hall.waitlistNotify` whatsapp · `hall.waitlistHoldMin` 10 ·
`hall.quoteBufferMin` 5 · `hall.maxCoversPerWaiter` 24 · `hall.seatPreferSection` true · `hall.allowMergeAcrossZones` false ·
`hall.autoSeat` false (suggestions always shown; auto-assign off) · `hall.gridCm` 10.

---
## X. Smart layer (cross-headline)

| Smart piece | Function | Where it shows |
| --- | --- | --- |
| X1 Anomaly detection | `detectAnomalies`, `anomalyAlert` | HQ alerts («ذكي» badge), health score |
| X2 Forecast covers | `forecastCovers` | HQ staffing panel |
| X3 Staffing suggestions | `staffingPlan`, `staffingGaps`, `staffingSummary` | HQ «اقتراح الموظفين النهارده» |
| X4 Auto-seat | `seatSuggestions` | Hall waitlist |
| X5 Transfer suggestions | `transferIdeas` | Sourcing «اقتراحات التحويل» |
| X6 Honest wait quotes | `quoteWait` | Hall waitlist |
| X7 Balanced sections | `balanceSections` | Hall sections |
| X8 Nearest source / branch | `rankSources`, `nearestBranch` | Sourcing, call centre / delivery (API) |

## Y. Settings that act (phase 2)

Every setting below used to be stored without changing behaviour. Each one now drives behaviour, and each is covered by tests.

| Setting | What it does now | Code | Tests |
| --- | --- | --- | --- |
| `org.ramadanAuto` | With Ramadan hours on and no typed dates, the Umm al-Qura Hijri calendar (Intl `islamic-umalqura`, month 9) switches a branch to its Ramadan hours. Typed dates still win. New branches start with Ramadan hours on. The profile has a «املا تواريخ رمضان الجاي» button. | `org.ts` `hijriMonth`, `isRamadanDay`, `ramadanRange`, `inRamadan`, `hoursFor(…, auto)`, `isOpenAt(…, auto)` | `org.test.ts` |
| `org.branchCodePrefix` | Every branch profile gets a code under the prefix (`BR-03`). It uses the store number when that is free, otherwise the next free code. Older profiles get one when they are opened. The code is editable and shown on the org tree, and duplicates are flagged. | `org.ts` `branchCodeFor`, `defaultProfile(…, existingCodes)` | `org.test.ts` |
| `rules.overrideNeedsApproval` | A branch change saved by anyone below HQ becomes a request: a `rules` row with status `pending`, the changed keys and the requester. The rule book ignores it until HQ approves. HQ sees «طلبات تعديل من الفروع» with before → after values and approves or rejects. The nav shows a badge. The database enforces this too: migration `0116_branch_rules_approval.sql` adds a trigger that refuses a live branch layer from a non-owner/admin while the setting is on. | `governance.ts` `needsApproval`, `changedKeys`, `applyRequest`; `RulesTab` `RequestsPanel`; `useRequestsBadge` | `governance.test.ts`, `branch_docs_test.sql` |
| `rules.notifyOnOverride` | The HQ tower lists branch rule changes from the last 24 h (which branch, which rules). Pending requests are always listed first. | `governance.ts` `overrideNotices`; HQ «تعديلات الفروع على القواعد» | `governance.test.ts` |
| `rules.keepHistoryDays` | Operational rows older than the limit can be deleted from HQ «سجل قديم». These are day stats, tower snapshots, table-state marks, finished waitlist entries and decided rule requests. Transfers, loans and policies are never deleted. | `governance.ts` `prunable` | `governance.test.ts` |
| `hall.seatPreferSection` | When on, the requested waiter's own tables score +25, a joined pair inside one section is preferred, and a pair across sections loses 12. When off, the requested waiter follows the guest to the best table. A waitlist entry can name a waiter. | `hall.ts` `seatSuggestions`; `WaitlistEntry.waiterId` | `hall.test.ts` |
| `hq.refreshSec` | The tower recomputes its time-based figures and re-reads its rows on this beat, and only while the tab is visible. The rows also stream in live between beats. | `HqPage` | — |

### HQ live figures from the real rows

`live.ts` `deriveLive` builds each branch's board from the following rows:

| Figure | Rows |
| --- | --- |
| Sales and discounts | Checks paid today |
| Covers | Checks opened or paid today |
| Orders | Orders today, excluding voids |
| Kitchen | Late fired lines past `hq.kitchenLateMin`, and the average fire → ready time |
| Voids | Voided lines today |
| Open tables | Seated, ordered and bill tables, out of all non-blocked tables |
| Cash | Open till floats, plus cash taken since the first opened, plus paid-in, minus paid-out |
| Staff planned | Roster shifts on now, including overnight shifts |
| Staff on shift | Members whose last punch today is not an `out` |
| Waiting | The waitlist |

`liveBoard` uses these figures for any branch with POS activity. A branch with no activity keeps its newest snapshot `live` doc, shown with the badge «آخر لقطة». Tested in `live.test.ts`.

### New transfer

The «تحويل جديد» sheet in Sourcing has these fields and checks:

- From and to branch, including central kitchens.
- Item lines from the stores catalogue (`stockItems`), or from the stock snapshots. Each line shows what the sending branch holds from `stockLevels`.
- Quantities, reason and need-by date.
- The approval chain (`approversFor`) and the HQ limit.
- The receiving branch's budget this month (`budgetCheck`).
- Problems that block the save and warnings that do not.

The transfer can be saved as a draft or sent as a request.

`sourcing.ts` `planTransfer` prices each line at cost or cost plus markup, merges duplicate lines and numbers the document (`TR-0008`). `transferPrint.ts` `transferHtml` produces a printable A4 RTL document with the lines, the approval chain, signature boxes and the history. It is used from the new-transfer sheet and from every transfer. Tested in `sourcing.test.ts`.

### Hall editor: align and distribute

The «تصميم الصالة» view draws the zone plan. Managers pick tables on it, then use these actions:

- Align on the right, left, top or bottom edge, or on the horizontal or vertical centre (needs 2 tables).
- Distribute evenly across or down (needs 3 tables).
- Undo the last step.

Each change writes `tables.x/y` and an audit row. The pure `align` and `distribute` functions are tested in `hall.test.ts`.

### Budget spend from purchases (Market)

A purchase counts against its branch budget as one `branch_docs` row (kind `budget`, code `spend:market_order:<order id>`,
status `spent` or `reversed`). `budgetCheck` adds the recorded spends to each budget line's `spent` (a category line counts
its own category, the `*` line counts everything for the branch; reversed rows never count).

| Call | Who | What it does |
|---|---|---|
| `recordSpend(db, …)` | Market checkout (`placeOrders`) | Counts the order once. A second call for the same order does nothing. |
| `recordSpendReversal(db, …)` | Restaurant decline / cancel (`decideApproval`, `restaurantAct`) | Takes the order out. This is final: a later record does not count it again. A reversal that arrives first leaves a tombstone. |
| `recordSpendReversalAsSupplier(repo, …)` | Supplier reject (`supplierAct`) | The same reversal from the supplier side. On the server (0122) a supplier member may only reverse, only its own order, and only once the order is `rejected` or `cancelled`. The audit row has no actor and `by: "supplier"`. |
| `recordSpendAdjust(db, …)` | Dispute credit note (`settleDispute`, adjustment id `dispute:<id>`) | Lowers the recorded amount by a negative delta. It applies once per adjustment id, never goes below zero, and leaves a reversed spend alone. If the original record never landed, the order is counted first. |

On the server the amount, branch and month always come from the order row, never from the caller. These calls never block a purchase. A failure logs a console warning that names only the order id.

## Counts

| Headline | Capabilities | Settings |
| --- | --- | --- |
| H1 Multi-branch organisation | 12 | 11 |
| H2 Branch rules & conditions | 14 | 10 + 24 rule keys |
| H3 Branch staff | 11 | 10 |
| H4 Branch sourcing | 12 | 12 |
| H5 HQ control tower | 11 | 11 |
| H6 Hall depth | 15 | 11 |

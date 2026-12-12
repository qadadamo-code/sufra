# السوق — Sufra B2B supplier marketplace (spec)

Owner's words: «طلب عروض أسعار بأي وحدة … الموردين القريبين والبعيد … عرض لكل صنف ومزاياه وعرض جزئي … ترسية وتفاوض … التوصيل
النهارده 4–6 أو بكرة … الأسرع / الأرخص / الأجود … كتالوج زي طلبات … فواتير واستلام ومدفوعات … أكتر من فرع … ومساحة للمورد».
Depth standard: `docs/spec/DEPTH-STANDARD.md`. Research: `docs/market-research.md`.

## 0. Shape, contract and conventions

| Thing | Where |
| --- | --- |
| Types | `sufra-os/src/data/marketTypes.ts` (12 collections, registered in `data/types.ts`) |
| Pure logic + tests | `src/modules/market/lib/{geo,eta,pricing,search,branch,rfq,orders,smart,cart}.ts`, `lib/market.test.ts` |
| Writes (Db / repo) + tests | `src/modules/market/ops.ts`, `ops.test.ts` (finance & stores wired, in-memory DB) |
| Settings registry (every setting below) | `src/modules/market/settings.ts` → `pref(values, key, branchId?)` |
| Hooks for Logistics & Partners | `src/modules/market/hooks.ts` |
| Restaurant UI | `src/modules/market/*` (route `/market/*`, nav under المخازن) |
| Supplier UI | `src/modules/supplier/*` (route `/supplier/*`, own sign-in: email + PIN) |
| Platform UI | `/market/platform` (platform_admin): verification, plans & commission, disputes desk, analytics |
| SQL | `supabase/migrations/0111_market.sql` + `supabase/tests/market_test.sql` (`market_run.sh`) |
| Demo data | `src/data/marketSeed.ts` (12 suppliers + 1 applicant, ~210 offers, RFQs, bids, orders in every state) |

Money = Units (1 EGP = 100 000), rates in bp, VAT 14% (fresh produce / meat / plain milk / eggs / baladi bread 0%).
Times ISO, shown and computed in Africa/Cairo (`lib/eta.ts → cairoParts`). Every restaurant row carries
`restaurant_id` (= org_id) and `branch_id`; supplier rows carry `supplier_id`. Commission and subscription follow the
website's supplier plans (`inventory/marketplace/plans.ts`, copied from sufra-web): starter 0/mo 6% (min 15 EGP),
growth 1,490/mo 3.5% (min 10, cap 1,500), distributor 3,990/mo 2% (cap 2,500); commission only on delivered
(accepted) value; +1.5% collection fee only when Sufra collects online; Sufra's fees carry VAT 14%.

Roles: restaurant `owner`, `admin`, `manager`, `chef`, `accountant`, stores keeper (manager/chef with
`purchasing.manage`), `platform` (platform_admin), supplier `owner`, `sales`, `warehouse`, `driver`, `carrier`
(logistics). Permission keys: `inventory.view` (browse market, see orders), `purchasing.manage` (cart, RFQ, award,
receive, pay), `platform.admin` (platform desk); supplier roles are checked in `ops.ts → supplierCan`.

Order state machine (`lib/orders.ts`, tested):

```
placed ─confirm(S)→ confirmed ─prepare(S)→ preparing ─dispatch(S|L)→ dispatched ─deliver(S|L|R pickup)→ delivered
placed ─partial(S)→ partially_confirmed ─prepare→ …      placed ─reject(S)→ rejected
placed|confirmed|partially_confirmed ─cancel(R|P)→ cancelled
delivered|dispatched ─receive(R: QC+GRN)→ received ─invoice(S|R)→ invoiced ─pay(R|P)→ paid ─close(R)→ closed
S supplier · R restaurant · L logistics (deliveryMode "sufra" only) · P platform
```

RFQ: `open → closed (deadline) → awarded | cancelled`, rounds `1..n` (re-bid). Bid: `submitted → won | partial | lost |
withdrawn`. Dispute: `open → accepted | rejected → escalated → resolved (credit note)`.

Default for every capability unless it says otherwise —
**Audit:** a `market_events` row (who, side, action, entity, before/after data) + the order's own timeline.
**UI states:** skeleton while loading, `EmptyState` with the next action, inline error + toast, read-only banner
offline (local demo works offline), 360px single column with sticky actions, tablet 2-col, desktop 3-col, RTL first.
**Notifications:** in-app (live via the repo change feed); WhatsApp/SMS go through the existing notify layer and need
the owner's provider key (`WHATSAPP_TOKEN` / `WHATSAPP_PHONE_ID`) — without it the screen shows «needs owner setup».

---

## H1. RFQ order lists in any unit — طلب عروض أسعار

**H1.1 Compose an order list — قائمة الطلب**
- Does: AR اكتب الأصناف اللي محتاجها بأي وحدة (كيلو، فرخة، كيس، كرتونة…) والكمية · EN list what you need in any unit.
- Who: owner, manager, chef. Data: `RfqLine{id,name,key?,category,qty,unit,notes,targetPrice?}` in `market_rfqs.lines`.
- States: draft (in the composer) → open. Settings: `rfq.units`, `rfq.maxLines`, `rfq.requireTargetPrice`.
- Rules: qty > 0; free-text items allowed (key null, matched by category); duplicate names merge. Perm: `purchasing.manage`.
- Notify: none until published. Audit: `rfq.create`. KPIs: lines per RFQ. UI: one row per line, unit picker chips, keyboard-first on desktop.
- Smart: typing a name suggests the catalogue product, its usual unit and the last price paid.

**H1.2 Start from stock / reorder list — من النواقص**
- Does: AR ابدأ الطلب من الأصناف اللي تحت حد الطلب · EN prefill from items below par.
- Who: chef, manager. Data: `reorderList(items, onHand, usage)` → `ReorderNeed{key,need,reason}`.
- States: n/a. Settings: `catalog.reorderDays`, `catalog.reorderDays`. Rules: only items with a `marketKey`; need = par − on hand + usage × lead days.
- Perm: `purchasing.manage`. Notify: daily «النواقص» digest (in-app). Audit: n/a (draft). KPIs: items below par.
- UI: checklist with need and reason badge (out / below min / forecast). Smart: forecast from the last 14 days' usage.

**H1.3 Needed-by window & branch — ميعاد الاحتياج والفرع**
- Does: AR حدد إمتى محتاجها ولمين تتسلم · EN when it is needed and which branch receives.
- Who: manager. Data: `neededFrom/neededTo`, `branchId`, `deliverTo{mode,branchIds,centralBranchId}`, `point`, `area`.
- Settings: `delivery.defaultSlot`, `branch.deliverTo`. Rules: window end > start; point/area copied from the branch rule so suppliers never read restaurant tables.
- Perm: `purchasing.manage`. Notify: n/a. Audit: in `rfq.create`. KPIs: lead time asked vs offered. UI: date + slot chips (today 4–6 / tomorrow …).
- Smart: proposes the earliest window most matching suppliers can meet.

**H1.4 Budget & quality notes & photos — ميزانية وملاحظات جودة وصور**
- Does: AR ميزانية اختيارية وملاحظات جودة وصور للمواصفات · EN optional budget, quality notes and reference photos.
- Who: owner, chef. Data: `budget`, `qualityNotes`, `photos[]`. Settings: `rfq.showBudget`, `rfq.allowPhotos`.
- Rules: budget hidden from suppliers by default; photos downsized data URLs locally (storage bucket on Supabase).
- Perm: `purchasing.manage`. Notify: n/a. Audit: in `rfq.create`. KPIs: awarded total vs budget. UI: photo strip. Smart: warns when the budget is below the market index × quantities.

**H1.5 Visibility — مين يشوف الطلب**
- Does: AR القريبين / اللي بيوصلوا لمنطقتي / الكل / بدعوة · EN nearby, zone match, all, invited.
- Who: owner, manager. Data: `visibility`, `radiusKm`, `invited[]`. Settings: `rfq.defaultVisibility`, `rfq.nearbyKm`.
- Rules: `rfqMatches()` also needs a verified supplier and an overlapping category; RLS mirrors it (`market_rfq_visible`). Perm: `purchasing.manage`.
- Notify: matching suppliers get «طلب عروض جديد» (in-app; WhatsApp with key). Audit: visibility in `rfq.create`. KPIs: suppliers reached. UI: radio cards with live «هيوصل لـ N مورد». Smart: suggests widening when fewer than `rfq.minBidsWarn` suppliers match.

**H1.6 Sealed or open bidding & deadline — مظروف مغلق أو مزاد مفتوح**
- Does: AR العروض مقفولة لحد الميعاد أو مزاد مفتوح يشوف فيه المورد ترتيبه بس · EN sealed until deadline or open (rank only).
- Who: owner. Data: `mode`, `deadline`. States: open → closed at deadline (auto) → awarded/cancelled.
- Settings: `rfq.defaultMode`, `rfq.defaultHours`, `rfq.autoClose`. Rules: `visibleBids()` — restaurant sees only the count before a sealed deadline; supplier sees only its own bid (and its rank in open mode); deadline must be in the future.
- Perm: `purchasing.manage`. Notify: 1h-before-deadline reminder to invited suppliers. Audit: `rfq.create`, `rfq.round`. KPIs: bids per RFQ. UI: countdown pill. Smart: suggests a deadline from suppliers' cut-offs.

**H1.7 Live bid inbox for the restaurant — متابعة العروض**
- Does: AR عدد العروض اللي وصلت ومين لسه · EN track bids arriving.
- Who: owner, manager. Data: `market_bids` filtered by RLS. States: per bid submitted/withdrawn.
- Settings: `rfq.minBidsWarn`. Rules: sealed → counts only. Perm: `inventory.view`. Notify: «وصل عرض جديد» (in-app). Audit: bid events. KPIs: response rate. UI: progress ring. Smart: predicts the final number of bids from the first hours.

**H1.8 Cancel / extend — إلغاء أو مد الميعاد**
- Does: AR الغي الطلب أو افتح جولة جديدة بميعاد جديد · EN cancel or extend via a new round.
- Who: owner, manager. Data: `status`, `round`, `deadline`. States: open|closed → cancelled; closed → open (round+1).
- Settings: `award.counterRounds`. Rules: awarded RFQs can't be cancelled; new deadline > now. Perm: `purchasing.manage`.
- Notify: bidders told of cancel/new round. Audit: `rfq.cancel`, `rfq.round`. KPIs: rounds per award. UI: confirm with HoldToConfirm. Smart: suggests a re-bid when the best price is > index + 10%.

**H1.9 Duplicate / template — نسخ طلب سابق**
- Does: AR كرر طلب الأسبوع اللي فات بنفس الأصناف · EN repeat a previous RFQ.
- Who: chef. Data: new RFQ from old `lines`. Settings: `rfq.defaultHours`. Rules: quantities editable before publish.
- Perm: `purchasing.manage`. Notify: n/a. Audit: `rfq.create` (data.copyOf). KPIs: repeat rate. UI: «كرر» button on past RFQs. Smart: adjusts quantities by the forecast.

**H1.10 RFQ list & filters — قائمة الطلبات**
- Does: AR كل طلبات العروض بحالتها وعدد العروض · EN every RFQ with status and bid count.
- Who: owner, manager, accountant. Data: `market_rfqs`. Settings: n/a. Rules: branch users see their branch (RLS by branch_id via membership).
- Perm: `inventory.view`. Notify: n/a. Audit: n/a (read). KPIs: open RFQs, avg savings vs index. UI: DataTable with StatusSegments. Smart: highlights RFQs that will close with < 2 bids.

**H1.11 Supplier notifications on WhatsApp — إشعار الموردين واتساب**
- Does: AR الموردين المطابقين يوصلهم الطلب على الواتساب برابط · EN matching suppliers get a WhatsApp link.
- Who: system. Data: notify outbox. Settings: `rfq.notifyWhatsApp`. Rules: rate-limited; only verified suppliers; template «طلب عروض جديد من {restaurant} في {area}».
- Perm: n/a. Notify: WhatsApp (needs `WHATSAPP_TOKEN`). Audit: notify log. KPIs: open rate. UI: «needs owner setup: WHATSAPP_TOKEN» when missing. Smart: sends at the supplier's active hours.

#### H1 settings (12)

| Key | Setting (AR · EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `rfq.defaultHours` | مدة استقبال العروض (ساعة) · Bidding window (hours) | number | 24 | org |
| `rfq.defaultMode` | نوع المناقصة · Bidding mode | select: sealed / open | sealed | org |
| `rfq.defaultVisibility` | مين يشوف الطلب · Who sees the RFQ | select: nearby / zone / all / invited | zone | org |
| `rfq.nearbyKm` | نطاق «قريب» (كم) · "Nearby" radius (km) | number | 15 | org |
| `rfq.units` | الوحدات المتاحة · Units offered | text | كيلو,جرام,لتر,قطعة,فرخة,كيس,كرتونة,شيكارة,قفص,جركن,صفيحة,ربطة,طبق,علبة | org |
| `rfq.maxLines` | أقصى عدد أصناف في الطلب · Max lines per RFQ | number | 60 | org |
| `rfq.requireTargetPrice` | السعر المستهدف إجباري · Target price required | bool | false | org |
| `rfq.allowPhotos` | إرفاق صور بالطلب · Photos on RFQs | bool | true | org |
| `rfq.minBidsWarn` | نبهني لو العروض أقل من · Warn when bids are fewer than | number | 2 | org |
| `rfq.autoClose` | اقفل الطلب تلقائيًا عند الميعاد · Auto-close at the deadline | bool | true | org |
| `rfq.showBudget` | اعرض الميزانية للموردين · Show budget to suppliers | bool | false | org |
| `rfq.notifyWhatsApp` | ابعت الطلب للموردين واتساب · Send RFQs to suppliers on WhatsApp | bool | true | org |

## H2. Supplier discovery near & far, delivery zones — الموردين القريبين والبعيد

**H2.1 Service zones — مناطق التوصيل**
- Does: AR المورد يحدد مناطق وأحياء ونصف قطر ومحافظات · EN areas, radius and governorates a supplier serves.
- Who: supplier owner, platform. Data: `ServiceZone{areas[],radiusKm,governorates[]}`, `depot{lat,lng}`, `area`.
- Settings: `discovery.matchMode`, `sup.rejectOutOfZone`. Rules: `zoneCovers()` = area ∈ areas ∨ governorate ∈ governorates ∨ road km ≤ radius.
- Perm: supplier `settings`. Notify: n/a. Audit: `supplier.profile`. KPIs: areas covered. UI: area chips + radius slider. Smart: suggests areas where restaurants search most and nobody delivers.

**H2.2 Zone ∩ branch matching — المطابقة مع موقع الفرع**
- Does: AR السوق يعرض بس الموردين اللي بيوصلوا لفرعك · EN only suppliers whose zone covers this branch.
- Who: restaurant users. Data: branch point/area from `branch_purchase_rules`. Settings: `discovery.showFar`.
- Rules: out-of-zone offers hidden (or greyed when the setting is on); RLS doesn't restrict reading the catalogue (public to members). Perm: `inventory.view`.
- Notify: n/a. Audit: n/a. KPIs: suppliers available per branch. UI: «بيوصل لفرعك» badge. Smart: «مفيش مورد بيوصل للصنف ده هنا — اطلب عروض للكل».

**H2.3 Distance & road time — المسافة ووقت الطريق**
- Does: AR كم كيلو ووقت الطريق من مخزن المورد لفرعك · EN km and drive time from depot.
- Data: `haversineKm × 1.35` road factor, 25 km/h + 20 min handling (`driveMinutes`). Settings: `discovery.roadFactor`, `discovery.speedKmh`.
- Rules: Cairo traffic constants are settings; rounding to 0.1 km. Perm: `inventory.view`. Notify/Audit: n/a. KPIs: avg distance of awarded suppliers. UI: «12 كم · 50 دقيقة». Smart: learns the real delivery time per supplier from GRN times.

**H2.4 Supplier directory & profile — دليل الموردين**
- Does: AR صفحة لكل مورد: الأصناف، المناطق، الحد الأدنى، الآجل، التقييم، الشهادات · EN supplier profile.
- Who: restaurant users. Data: `market_suppliers` (verified only). Settings: `rank.minRating`.
- Rules: pending/suspended suppliers invisible (RLS + logic). Perm: `inventory.view`. Notify: n/a. Audit: n/a. KPIs: profile views → orders. UI: profile sheet. Smart: «بيشتري منه 4 مطاعم في منطقتك».

**H2.5 Far suppliers for big orders — البعيد للطلبات الكبيرة**
- Does: AR الموردين البعاد يظهروا لما الطلب كبير أو الرؤية «الكل» · EN far suppliers for wholesale / "all".
- Data: `visibility=all`, `minOrder`. Settings: `discovery.showFar`. Rules: far = not covering the branch; only for RFQs ≥ far minimum or consolidated to the central warehouse.
- Perm: `purchasing.manage`. Notify: n/a. Audit: n/a. KPIs: savings from far suppliers. UI: «بعيد · توصيل للمخزن المركزي». Smart: suggests consolidating to reach a far supplier's minimum.

**H2.6 Categories & certifications filter — الأقسام والشهادات**
- Does: AR فلتر بالقسم والشهادات (ISO 22000، حلال، سلامة الغذاء) · EN filter by category and certificates.
- Data: `categories[]`, `certified[]`. Settings: `discovery.verifiedOnly` (per category). Rules: certified filter keeps only certified products/suppliers. Perm: `inventory.view`.
- Notify/Audit: n/a. KPIs: share bought from certified suppliers. UI: FilterBar chips. Smart: auto-enable certified for meat & dairy when the restaurant's QC rejects rise.

**H2.7 Featured placement — المورد المميز**
- Does: AR المورد يدفع ليظهر أول (مع علامة «مميز») · EN paid featured placement, labelled.
- Who: supplier owner, platform. Data: `featured`, `market_settings.featuredWeekly`. Settings: `sup.featured`.
- Rules: featured never beats zone coverage or branch rules; always labelled. Perm: platform sets. Notify: invoice to supplier. Audit: `supplier.plan`. KPIs: featured CTR. UI: brass badge. Smart: suggests featured weeks before Ramadan peaks.

**H2.8 Invite a supplier — دعوة مورد**
- Does: AR ادعي مورد بتتعامل معاه يدخل السوق · EN invite your existing supplier.
- Who: owner. Data: invite (phone/email) → onboarding link. Settings: `discovery.newBoostDays`. Rules: invited supplier joins as pending, verified by the platform (Partners KYC hook).
- Perm: `purchasing.manage`. Notify: WhatsApp/SMS invite (needs key). Audit: `supplier.invite`. KPIs: invite → verified. UI: share link. Smart: proposes inviting finance suppliers you pay often who aren't on the market.

**H2.9 Supplier map — خريطة الموردين**
- Does: AR خريطة بسيطة بالمخازن والمناطق حوالين فرعك · EN map of depots around the branch.
- Data: depot points, AREAS. Settings: `discovery.maxKm`. Rules: static SVG map (no map key needed); a tile map needs `MAPS_API_KEY`.
- Perm: `inventory.view`. Notify/Audit: n/a. KPIs: n/a. UI: dot map on desktop, list on phone. Smart: clusters by delivery time, not straight distance.

**H2.10 Coverage gaps report — فجوات التغطية**
- Does: AR الأصناف اللي مفيش حد بيوصلها لفرع معين · EN items no supplier delivers to a branch.
- Who: owner, platform. Data: products × suppliers × branch rules. Settings: n/a. Rules: per branch. Perm: `inventory.view`, `platform.admin`.
- Notify: weekly to platform (recruit suppliers). Audit: n/a. KPIs: uncovered items. UI: table. Smart: platform gets the list of areas/categories to recruit for.

#### H2 settings (10)

| Key | Setting (AR · EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `discovery.matchMode` | مطابقة المنطقة · Zone matching | select: areas / radius / both | both | platform |
| `discovery.maxKm` | أبعد مسافة مورد (كم) · Farthest supplier (km) | number | 60 | org |
| `discovery.showFar` | اعرض الموردين البعاد (استلام من عندهم) · Show far suppliers (pickup) | bool | true | org |
| `discovery.verifiedOnly` | موردين موثقين بس · Verified suppliers only | bool | true | org |
| `discovery.roadFactor` | معامل الطريق · Road factor | number | 1.35 | platform |
| `discovery.speedKmh` | متوسط السرعة (كم/س) · Average speed (km/h) | number | 25 | platform |
| `discovery.loadMinutes` | وقت التحميل (دقيقة) · Loading time (min) | number | 20 | platform |
| `discovery.showDistance` | اعرض المسافة · Show distance | bool | true | org |
| `discovery.newBoostDays` | إبراز المورد الجديد (يوم) · New-supplier boost (days) | number | 30 | platform |
| `discovery.zoneRadiusKm` | نصف قطر التوصيل الافتراضي (كم) · Default delivery radius (km) | number | 20 | supplier |

## H3. Per-item bids, advantages, partial bids, supplier minimums — عرض لكل صنف

**H3.1 Line-by-line bid — سعر لكل صنف**
- Does: AR المورد يكتب سعر وكمية لكل صنف يقدر عليه · EN price and quantity per line.
- Who: supplier owner, sales. Data: `BidLine{lineId,price,qty,brand,grade,vatBp}`. States: bid submitted → won/partial/lost/withdrawn.
- Settings: `bid.allowPartial`, `bid.vatInclusiveView`. Rules: qty ≤ asked (`bidProblem`), price > 0; one bid per supplier per round (re-submit replaces). Perm: supplier `bid`.
- Notify: restaurant «وصل عرض» (count only while sealed). Audit: `bid.submit`/`bid.update`. KPIs: lines quoted per bid. UI: fast composer, Tab through prices. Smart: pre-fills its catalogue price per unit.

**H3.2 Partial bid — عرض جزئي**
- Does: AR يقدم على جزء من الأصناف أو جزء من الكمية · EN quote some lines or part of a quantity.
- Settings: `bid.allowPartial`, `bid.allowPartial`. Rules: when the RFQ forbids partial, every line at full qty is required. Perm: supplier `bid`.
- Notify/Audit: as H3.1. KPIs: coverage %. UI: coverage bar. Smart: shows which lines nobody quoted yet (open mode only).

**H3.3 Supplier minimum lines — أقل عدد أصناف**
- Does: AR «لازم آخد 3 أصناف على الأقل» · EN minimum number of lines to accept an award.
- Data: `minLines`. Settings: `bid.minLines` (supplier). Rules: `autoAllocate` never gives a supplier fewer lines; `allocationProblems` blocks a manual award that breaks it (override with confirmation).
- Perm: supplier `bid`. Notify: n/a. Audit: in bid. KPIs: awards blocked by minimums. UI: chip on the bid. Smart: tells the restaurant «لو ضفت الخيار للمورد ده يوفر X».

**H3.4 Supplier minimum value — أقل قيمة**
- Does: AR «أقل طلب 1500 جنيه» · EN minimum order value for the award.
- Data: `minValue`. Settings: `bid.minValue`. Rules: as H3.3 on value before VAT. Perm/Audit: as H3.3. KPIs/UI: as H3.3. Smart: shortfall shown in the matrix.

**H3.5 Advantages & extras — مزايا العرض**
- Does: AR مزايا زي تقطيع مجاني، تبريد، دفع آجل، عينة · EN extras like free cutting, chilled, credit.
- Data: `extras`, `deliveryHours`, `validUntil`. Settings: `bid.allowAlternatives`. Rules: free text + tags; shown in the matrix. Perm: supplier `bid`.
- Notify/Audit: as H3.1. KPIs: win rate with extras. UI: tag chips. Smart: suggests extras that won similar RFQs.

**H3.6 Brand / grade / origin per line — الماركة والدرجة والمنشأ**
- Does: AR لكل صنف الماركة والدرجة (أولى/تانية) · EN brand and grade per line.
- Data: `BidLine.brand/grade`. Settings: `bid.requireBrand`. Rules: grade feeds `gradeScore` (quality rank). Perm: supplier `bid`. Notify/Audit: n/a. KPIs: grade mix. UI: inputs under the price. Smart: flags grade mismatch with the RFQ notes.

**H3.7 Validity — صلاحية العرض**
- Does: AR العرض ساري لحد ميعاد · EN bid valid until.
- Data: `validUntil`. Settings: `bid.validityHours`. Rules: expired bids can't be awarded without re-confirmation. Perm: supplier `bid`. Notify: reminder before expiry. Audit: n/a. KPIs: expired before award. UI: pill. Smart: n/a.

**H3.8 Withdraw a bid — سحب العرض**
- Does: AR يسحب العرض قبل الترسية · EN withdraw before award.
- States: submitted → withdrawn. Settings: `bid.withdraw`. Rules: only own, only submitted (`withdrawBid`). Perm: supplier `bid`. Notify: restaurant informed. Audit: `bid.withdraw`. KPIs: withdrawals. UI: HoldToConfirm. Smart: n/a.

**H3.9 Late bids — عروض متأخرة**
- Does: AR قبول عرض بعد الميعاد لو المطعم سمح · EN late bids when allowed.
- Settings: `bid.lateAccepted`. Rules: `bidProblem(..., lateAccepted)`; marked late in the matrix. Perm: n/a. Notify/Audit: as H3.1. KPIs: late share. UI: «متأخر» badge. Smart: n/a.

**H3.10 Win probability — فرصة الفوز**
- Does: AR المورد يشوف فرصته تقريبًا قبل ما يبعت · EN estimated chance to win.
- Data: `winProbability({priceRatioToIndex,coverage,rating,pastWinRate,bidders})`. Settings: `sup.winProbability` (supplier). Rules: uses the market index, never other bids. Perm: supplier `bid`.
- Notify/Audit: n/a. KPIs: calibration. UI: gauge in the composer. Smart: «لو نزلت 3% فرصتك تبقى 70%».

#### H3 settings (10)

| Key | Setting (AR · EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `bid.allowPartial` | عروض جزئية مسموحة · Partial bids allowed | bool | true | org |
| `bid.minLines` | أقل عدد أصناف آخدها · Minimum lines I take | number | 1 | supplier |
| `bid.minValue` | أقل قيمة آخدها (ج.م) · Minimum value I take (EGP) | money | 0 | supplier |
| `bid.validityHours` | صلاحية العرض (ساعة) · Bid validity (hours) | number | 48 | supplier |
| `bid.maxRevisions` | أقصى تعديلات على العرض · Max bid revisions | number | 3 | platform |
| `bid.requireBrand` | الماركة/الدرجة إجبارية في العرض · Brand/grade required | bool | false | org |
| `bid.allowAlternatives` | بدائل مسموحة · Alternatives allowed | bool | true | org |
| `bid.vatInclusiveView` | اعرض الأسعار شامل الضريبة · Show prices incl. VAT | bool | false | org |
| `bid.withdraw` | سحب العرض قبل الميعاد · Withdraw before deadline | bool | true | platform |
| `bid.lateAccepted` | قبول عروض متأخرة · Accept late bids | bool | false | org |

## H4. Award per item / per supplier, split, counter-offers, re-bid rounds — الترسية والتفاوض

**H4.1 Comparison matrix — مصفوفة المقارنة**
- Does: AR جدول الأصناف × الموردين بالأسعار والأفضل ملون · EN lines × suppliers matrix.
- Who: owner, manager. Data: bids, `scoreBids`. Settings: `bid.vatInclusiveView`. Rules: visible only after the deadline (sealed). Perm: `purchasing.manage`.
- Notify: n/a. Audit: n/a. KPIs: spread per line. UI: sticky first column, horizontal scroll on phone, best cell highlighted. Smart: shows the market index per line.

**H4.2 Auto-allocation (best-of) — الترسية الذكية**
- Does: AR أرخص/أفضل مورد لكل صنف مع احترام حد كل مورد · EN best per line honouring minimums.
- Data: `autoAllocate(rfq,bids,{objective,allowSplit,maxSuppliers,extraSupplierCostBp,honourMinimums})`. Settings: `award.objective`, `award.maxSuppliers`, `award.splitPenaltyPct`.
- Rules: exact subset search (≤14 bidders), drops suppliers whose minimum can't be met, splits a line when one supplier is short, penalises uncovered lines. Perm: `purchasing.manage`.
- Notify: n/a until award. Audit: allocation in `rfq.award`. KPIs: savings vs single supplier. UI: «وزّع تلقائي» button. Smart: explains each choice.

**H4.3 Award all to one — ترسية لمورد واحد**
- Does: AR كل الأصناف لمورد واحد · EN everything to one supplier.
- Data: `allToOne`. Settings: `award.allowSplit` (off = one per line). Rules: lines it didn't quote stay open. Perm: `purchasing.manage`. Audit: `rfq.award`. KPIs: n/a. UI: per-column button. Smart: compares the total with the split award.

**H4.4 Manual per-line award — ترسية يدوي**
- Does: AR اختار المورد لكل صنف بإيدك · EN pick the supplier per line.
- Rules: `allocationProblems` lists broken minimums / over-quantities; award needs override confirmation. Settings: `award.honourMinimums`. Perm: `purchasing.manage`. Audit: `rfq.award` (problems recorded). UI: tap a cell. Smart: warns before breaking a minimum.

**H4.5 Split a line — تقسيم الصنف**
- Does: AR نص الفراخ من مورد ونصها من التاني · EN split a line's quantity.
- Settings: `award.allowSplit`. Rules: split only when a supplier is short or the setting allows. Perm: `purchasing.manage`. Audit: allocation. KPIs: split lines. UI: qty stepper per cell. Smart: n/a.

**H4.6 Counter-offer — عرض مضاد**
- Does: AR ابعت للمورد سعر مستهدف لكل صنف · EN send a target price per line.
- Data: `MarketBid.counter{at,note,lines[{lineId,price}]}`. Settings: `award.counterHintPct`. Rules: suggestion = best other price or own −`counterPct`% (`counterSuggestion`). Perm: `purchasing.manage`.
- Notify: supplier «عرض مضاد» (in-app/WhatsApp). Audit: `bid.counter`. KPIs: counter acceptance. UI: inline. Smart: suggests the counter that matches the index.

**H4.7 Re-bid round — جولة عروض جديدة**
- Does: AR افتح جولة تانية بميعاد جديد · EN another round with a new deadline.
- Data: `round`, `deadline`. Settings: `award.counterRounds`. Rules: last round's bids kept for history. Perm: `purchasing.manage`. Notify: bidders. Audit: `rfq.round`. KPIs: price drop per round. UI: round tabs. Smart: proposes a round when spread > 15%.

**H4.8 Award → purchase orders — أوامر شراء**
- Does: AR الترسية تعمل أمر شراء لكل مورد (ولكل فرع لو التوصيل للفروع) · EN one PO per supplier (× branch).
- Data: `awardRfq` → `market_orders` (status confirmed, `source.rfqId`), bids won/partial/lost. Settings: `award.notifyLosers`.
- Rules: per-branch split via `splitToBranches`; central delivery → one order. Perm: `purchasing.manage`. Notify: winners «اتّرسى عليك», losers optional. Audit: `rfq.award`. KPIs: award value. UI: summary sheet. Smart: n/a.

**H4.9 Award approvals — موافقة الترسية**
- Does: AR الترسية الكبيرة محتاجة موافقة المالك · EN large awards need approval.
- Settings: `award.approvalAbove`. Rules: same chain as H9.6. Perm: owner. Notify: approver. Audit: approve/decline. KPIs: time to approve. UI: banner. Smart: n/a.

**H4.10 Savings report — التوفير**
- Does: AR وفرت كام مقارنة بالمؤشر وبأغلى عرض · EN savings vs index and vs highest bid.
- Data: allocation × index. Settings: n/a. Perm: owner, accountant. KPIs: savings EGP/month. UI: KpiStrip. Smart: n/a.

#### H4 settings (11)

| Key | Setting (AR · EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `award.allowSplit` | ترسية مقسمة على أكتر من مورد · Split awards | bool | true | org |
| `award.maxSuppliers` | أقصى عدد موردين في الترسية · Max suppliers per award | number | 4 | org |
| `award.objective` | الترسية التلقائية على أساس · Auto-award objective | select: price / weighted | weighted | org |
| `award.honourMinimums` | احترم حد المورد الأدنى · Honour supplier minimums | bool | true | org |
| `award.counterRounds` | جولات التفاوض · Counter-offer rounds | number | 1 | org |
| `award.counterHintPct` | اقتراح التخفيض في التفاوض (%) · Counter suggestion (%) | number | 5 | org |
| `award.rebidHours` | مدة جولة إعادة التسعير (ساعة) · Re-bid round (hours) | number | 6 | org |
| `award.notifyLosers` | بلغ العروض الخسرانة · Notify losing bids | bool | true | org |
| `award.approvalAbove` | موافقة على ترسية فوق (ج.م) · Approval for awards above (EGP) | money | 20000 | org |
| `award.splitPenaltyPct` | تكلفة كل مورد زيادة (%) · Cost of each extra supplier (%) | number | 1 | org |
| `award.reasonIfNotCheapest` | سبب لو مش الأرخص · Reason when not the cheapest | bool | true | org |

## H5. Delivery windows — مواعيد التوصيل

**H5.1 Cut-off & lead time — آخر ميعاد للطلب**
- Does: AR الطلب قبل الساعة 2 يوصل النهارده، بعدها بكرة · EN before cut-off same day, else next delivery day.
- Data: `cutoff`, `leadDays`, `deliveryDays`. Settings: `delivery.prepMinutes`. Rules: `firstDeliveryDay` in Africa/Cairo; skips non-delivery weekdays (Friday). Perm: supplier `settings`. KPIs: orders after cut-off. UI: «اطلب خلال 1:20 ساعة يوصل النهارده». Smart: countdown on the cart.

**H5.2 Slots — الفترات**
- Does: AR فترات زي 6–10 الصبح و4–6 العصر · EN delivery slots.
- Data: `slots[{from,to}]`. Settings: `delivery.todayWindow`. Rules: today's slot offered only if reachable (now + prep 45 min + drive). Perm: supplier `settings`. UI: slot chips. Smart: hides slots that are full (capacity).

**H5.3 ASAP — بأسرع وقت**
- Does: AR أول ما يجهز يطلع · EN as soon as possible.
- Rules: ASAP only on a delivery day before cut-off; ETA = now + 45 + drive. Settings: `delivery.asap`. UI: «ASAP ~ 1:10». Smart: n/a.

**H5.4 Today 4–6 / tomorrow / scheduled — النهارده / بكرة / ميعاد**
- Does: AR اختيار النهارده العصر أو بكرة أو يوم معين · EN today, tomorrow, scheduled.
- Data: `window{kind,from,to}`. Settings: `delivery.defaultSlot`, `delivery.recurringDays`. Rules: `deliverySlots(s, point, now, days)`. UI: grouped chips by day. Smart: preselects the restaurant's usual window.

**H5.5 Recurring (standing) orders — طلب متكرر**
- Does: AR نفس الطلب كل أحد وأربع · EN the same cart every chosen weekday.
- Data: `MarketOrder.standing{days,slot,active}`. Settings: `delivery.recurring`. Rules: generated the evening before at the branch's cut-off; skipped when the supplier is closed. Perm: `purchasing.manage`. Notify: «اتعمل طلبك المتكرر». Audit: `order.place` (standing). Smart: adjusts quantities from stock.

**H5.6 ETA per offer — ميعاد الوصول لكل عرض**
- Does: AR كل عرض في البحث مكتوب يوصل إمتى لفرعك · EN ETA for my branch on each offer.
- Data: `earliestEta`, `etaHours`. Settings: n/a. Rules: per branch point. UI: «يوصل النهارده 4–6». Smart: real ETA from history.

**H5.7 Supplier capacity calendar — طاقة المورد**
- Does: AR المورد يحدد أقصى عدد طلبات/قيمة في اليوم ويقفل أيام · EN capacity per day and closed days.
- Data: `capacity[day]{orders,value,closed}`. Settings: `sup.ordersPerDay`. Rules: full days removed from slots. Perm: supplier `settings`. UI: month calendar. Smart: suggests opening capacity on forecast peaks.

**H5.8 Late delivery tracking — التأخير**
- Does: AR الطلب اللي وصل بعد الفترة يتحسب متأخر · EN on-time measurement.
- Data: `onTime(order, graceMin)`. Settings: `delivery.lateAlertMinutes`. Rules: delivered event vs window end. KPIs: on-time %. Notify: restaurant «الطلب متأخر» 15 min after window end. Smart: penalties via Partners.

**H5.9 Delivery mode — مين يوصل**
- Does: AR عربيات المورد / لوجستيات سُفرة / استلام من المخزن · EN own fleet, Sufra logistics, pickup.
- Data: `deliveryMode`, `deliveryRef`. Settings: `sup.delivery`, `sup.delivery`. Rules: "sufra" hands the job to logistics (`marketOrderDeliveryRequest`); pickup lets the restaurant mark delivered. Perm: supplier `deliver`. Audit: dispatch/handover. Smart: suggests Sufra logistics for cold goods without own fleet.

**H5.10 Driver view — السواق**
- Does: AR السواق يشوف طلبات النهارده ويعلّم «اتسلم» · EN driver marks dispatched/delivered.
- Who: supplier driver. Perm: supplier `deliver`. Rules: only own supplier's orders. UI: big buttons, 360px. Audit: deliver. Smart: route order by area.

#### H5 settings (11)

| Key | Setting (AR · EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `delivery.asap` | توصيل في أسرع وقت · ASAP delivery | bool | true | org |
| `delivery.todayWindow` | فترة النهارده · Today window | text | 16:00-18:00 | org |
| `delivery.defaultSlot` | الميعاد الافتراضي · Default slot | select: asap / today / tomorrow / scheduled | tomorrow | org |
| `delivery.recurring` | طلبات متكررة · Recurring orders | bool | true | org |
| `delivery.recurringDays` | أيام التكرار الافتراضية · Default recurring days | text | 0,3 | org |
| `delivery.receiveFrom` | استلام من الساعة · Receiving from | time | 08:00 | branch |
| `delivery.receiveTo` | استلام لحد الساعة · Receiving until | time | 20:00 | branch |
| `delivery.prepMinutes` | وقت التجهيز عند المورد (دقيقة) · Supplier prep (min) | number | 45 | platform |
| `delivery.lateAlertMinutes` | تنبيه التأخير بعد (دقيقة) · Late alert after (min) | number | 30 | org |
| `delivery.noFriday` | ممنوع الاستلام يوم الجمعة · No receiving on Fridays | bool | false | branch |
| `delivery.sameDay` | توصيل في نفس اليوم · Same-day delivery | bool | true | supplier |

## H6. Ranking modes: fastest / cheapest / best quality / weighted — الترتيب والمفاضلة

Headline defaults (apply to every H6 capability unless stated): Who owner/manager/chef · Perm `inventory.view` to see, `purchasing.manage` to save weights · States none (pure ranking) · Notify none · Audit weights saved with the RFQ / `settings.save` · KPIs share of awards that were not the cheapest, savings vs index · UI segmented control + sliders, 360px stacked · Smart: explains the winner in one line and proposes weights from past awards.

**H6.1 Cheapest — الأرخص**
- Does: AR الترتيب بإجمالي السعر للأصناف المغطاة · EN by total price. Data: `rankBids(scores,"price")`. Settings: `bid.vatInclusiveView` (net / incl. VAT). Rules: per-kilo normalisation in search; ties → coverage. Perm: `inventory.view`. KPIs: n/a. UI: segmented control. Smart: n/a.

**H6.2 Fastest — الأسرع**
- Does: AR الأسرع توصيلًا · EN by delivery hours / ETA. Data: `deliveryHours`, ETA. Settings: `rank.mode`. Rules: ties → price. UI/Smart: as H6.1.

**H6.3 Best quality — الأجود**
- Does: AR الدرجة والشهادات وتقييم الجودة · EN grade + certificates + quality rating. Data: `gradeScore`, `rating.quality`. Settings: `rank.wQuality`. Rules: unknown grade = neutral 0.5.

**H6.4 Best rated — الأعلى تقييمًا**
- Does: AR بالتقييم الموثوق (مش مورد عنده تقييم واحد 5) · EN trusted (Bayesian) rating. Data: `trustedRating(avg,count)`. Settings: `rank.ratingMinCount`. Rules: prior 4.0 with 3 virtual votes.

**H6.5 Weighted overall — الأفضل إجمالًا**
- Does: AR وزن قابل للتعديل: سعر/سرعة/جودة/تقييم · EN tunable weights. Data: `RfqWeights`, `scoreBids(weights, coverageWeight)`. Settings: `rank.wPrice`, `rank.wCoverage`. Rules: weights normalised to 100; coverage bonus.
- Perm: `purchasing.manage`. Audit: weights stored on the RFQ. UI: four sliders with live re-rank. Smart: «اقتراح أوزان» from the restaurant's past awards.

**H6.6 Checklist filters — شروط لازم تتحقق**
- Does: AR شروط زي «لازم يوصل النهارده» «لازم شهادة» «آجل» · EN must-have checklist. Settings: `delivery.sameDay`, `fin.defaultPayment`, `rank.preferredFirst`. Rules: filter before ranking. UI: checklist chips.

**H6.7 Per-branch ranking — الترتيب لكل فرع**
- Does: AR الترتيب حسب مكان الفرع: يغطي → أقرب → أبكر ميعاد → السعر → التقييم · EN owner's branch order. Data: `rankForBranch`. Settings: `rank.distanceBandKm`. Rules: preferred suppliers first among covering ones; forbidden suppliers removed.

**H6.8 Explain the rank — ليه ده الأول**
- Does: AR سطر يشرح السبب · EN one-line explanation. Data: BidScore parts. UI: tooltip/caption. Smart: natural-language reason.

**H6.9 Save a ranking profile — حفظ الأوزان**
- Does: AR الأوزان الافتراضية للمطعم ولكل فرع · EN default weights per org/branch. Data: `market_prefs.values["rank.weights"]` (+ `branch:<id>:`). Audit: `settings.save`.

**H6.10 Ranking in catalogue search — الترتيب في البحث**
- Does: AR نفس أوضاع الترتيب في البحث · EN sort options in search. Data: `MarketFilters.sort` (best / price / eta / rating). Settings: `catalog.sort`.

#### H6 settings (11)

| Key | Setting (AR · EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `rank.mode` | الترتيب الافتراضي · Default ranking | select: best / price / eta / rating | best | org |
| `rank.wPrice` | وزن السعر · Weight: price | number | 40 | org |
| `rank.wSpeed` | وزن السرعة · Weight: speed | number | 20 | org |
| `rank.wQuality` | وزن الجودة · Weight: quality | number | 20 | org |
| `rank.wRating` | وزن التقييم · Weight: rating | number | 20 | org |
| `rank.wCoverage` | وزن تغطية الأصناف · Weight: line coverage | number | 10 | org |
| `rank.preferredFirst` | الموردين المفضلين الأول · Preferred suppliers first | bool | true | org |
| `rank.ratingMinCount` | أقل عدد تقييمات للثقة · Ratings before trusting the average | number | 3 | platform |
| `rank.priorRating` | التقييم المبدئي · Prior rating | number | 4 | platform |
| `rank.distanceBandKm` | شرائح المسافة (كم) · Distance band (km) | number | 3 | org |
| `rank.minRating` | أقل تقييم يظهر · Minimum rating shown | number | 0 | org |

## H7. Talabat-style catalogue search, cart & reorder — كتالوج زي طلبات

Headline defaults: Who owner/manager/chef · Perm `inventory.view` (browse), `purchasing.manage` (cart/checkout) · States cart (local per device) → orders · Notify supplier «طلب جديد» on checkout · Audit `order.place` · KPIs searches, zero-result rate, cart → order conversion, avg basket · UI Talabat-like cards, sticky cart bar on phone, drawer on desktop · Smart: anomaly badges, «بدائل أرخص», reorder suggestions.

**H7.1 Arabic search with synonyms — بحث عربي ذكي**
- Does: AR «بندورة» تلاقي طماطم و«دجاج» تلاقي فراخ، من غير تشكيل أو همزات · EN Arabic normalisation + synonyms.
- Data: `SYNONYMS`, `expandQuery`, `productScore` (≥40). Settings: `catalog.synonyms`. Rules: ة/ه, ى/ي, أ/ا normalised; English names searchable. Perm: `inventory.view`. KPIs: zero-result searches. UI: search-as-you-type. Smart: learns synonyms from zero-result searches (platform list).

**H7.2 Grouped by product — كل العروض للصنف**
- Does: AR الصنف مرة واحدة وتحته كل الموردين وأسعارهم · EN product groups with every offer.
- Data: `ProductGroup{key,offers,best,low,high}`. Rules: grouped by key; best = sort mode. UI: card with offers list; «أرخص من 340 لحد 380».

**H7.3 Variants — الدرجة والحجم واللون والعبوة والمنشأ**
- Does: AR الدرجة، العبوة (قفص 20 كجم / كيلو)، اللون، المنشأ، الماركة · EN grade, pack, colour, origin, brand.
- Data: `MarketProduct.grade/colour/origin/brand/packs`. Rules: price per kilo/litre shown for comparison (`perKilo`). UI: pack selector.

**H7.4 Stock & minimums — المتاح والحد الأدنى**
- Does: AR المتاح عند المورد وأقل كمية · EN stock and minimum qty. Data: `stock`, `minQty`, supplier `minOrder/minLines`. Rules: cart problems `stock:` / `min_qty:` / `min_order` / `min_lines` block checkout. UI: «فاضل 3 بس», «نفد».

**H7.5 Filters — الفلاتر**
- Does: AR القسم، المورد، بيوصل النهارده، أقصى سعر، تقييم، معتمد · EN filters. Data: `MarketFilters`. Settings: `delivery.sameDay`. UI: FilterBar + bottom sheet on phone.

**H7.6 Cart split per supplier — السلة مقسمة على الموردين**
- Does: AR سلة واحدة تتقسم لطلب لكل مورد بحدوده · EN one cart, one order per supplier. Data: `splitCart`. Rules: shortBy shown («ناقص 160 ج للحد الأدنى»). UI: drawer grouped by supplier.

**H7.7 Checkout — إتمام الطلب**
- Does: AR الميعاد وطريقة الدفع (كاش عند الاستلام / آجل / أونلاين) وطريقة التوصيل · EN window, payment, delivery mode.
- Data: `placeOrders`. Settings: `fin.defaultPayment`. Rules: credit limit (`creditCheck`), approval per the Branches purchase chain, branch budget (Branches), online needs the payments gateway (`PAYMOB_API_KEY` etc. — «needs owner setup» otherwise). Perm: `purchasing.manage`. Notify: supplier «طلب جديد». Audit: `order.place`.

**H7.8 Price lists & contract prices — أسعار التعاقد**
- Does: AR سعرك الخاص من المورد (خصم أو سعر ثابت) · EN contract prices. Data: `market_price_lists`. Rules: override > tier > list discount > promo (`packPrice`). UI: «سعرك» badge.

**H7.9 Reorder — اطلب تاني**
- Does: AR كرر طلب سابق بضغطة · EN reorder a past order. Data: past order lines → cart. Rules: unavailable items flagged. UI: «اطلب تاني» on orders. Smart: «عادةً بتطلب ده كل أحد».

**H7.10 Smart suggestions — اقتراحات**
- Does: AR قائمة إعادة طلب من المخزون والتوقع + بدائل أرخص · EN reorder list + cheaper alternatives. Data: `reorderList`, `priceIndex`. Smart: price-anomaly badge when an offer is > index + `catalog.anomalyPct`.

**H7.11 Market price index — مؤشر الأسعار**
- Does: AR متوسط سعر الكيلو لكل صنف في السوق واتجاهه · EN median price per kilo + 30-day trend. Data: `priceIndex(products, orders)`. Settings: `catalog.anomalyPct`. UI: sparkline-free trend arrow + %. Perm: `inventory.view`.

#### H7 settings (10)

| Key | Setting (AR · EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `catalog.perKilo` | سعر الكيلو/اللتر للمقارنة · Price per kg/L | bool | true | org |
| `catalog.sort` | ترتيب النتائج · Result order | select: best / price / eta / rating | best | org |
| `catalog.pageSize` | عدد النتائج في الصفحة · Results per page | number | 24 | org |
| `catalog.showOutOfStock` | اعرض غير المتوفر · Show out-of-stock | bool | false | org |
| `catalog.synonyms` | مرادفات إضافية (كلمة=كلمة) · Extra synonyms (word=word) | text | قوطة=طماطم | org |
| `catalog.reorderDays` | إعادة الطلب من آخر (يوم) · Reorder from last (days) | number | 30 | org |
| `catalog.promos` | اعرض العروض المميزة · Show featured offers | bool | true | org |
| `catalog.anomalyPct` | تنبيه لو السعر أعلى من المؤشر بـ (%) · Alert when price is above the index by (%) | number | 15 | org |
| `catalog.compareLastPaid` | قارن بآخر سعر دفعته · Compare with last price paid | bool | true | org |
| `catalog.groupByProduct` | جمع العروض تحت المنتج · Group offers by product | bool | true | org |

## H8. Invoices, closing, PO, GRN, receipts, payments, statements — الفواتير والاستلام والمدفوعات

Headline defaults: Who stores keeper, accountant, owner (restaurant); supplier owner (money) · Perm `purchasing.manage` (receive, pay), accountant reads statements · States the order machine in §0 · Notify supplier on receive/short/pay, restaurant on invoice · Audit every step + finance documents (purchase, return, voucher) · KPIs fill rate, short lines, days payable, VAT input · UI stepper on the order page, printable GRN / invoice / receipt · Smart: auto-dispute for shortages, price-anomaly on invoices vs PO.

**H8.1 Send the PO — إرسال أمر الشراء**
- Does: AR أمر الشراء يوصل للمورد في مساحته وواتساب (PDF للطباعة) · EN PO to the supplier workspace (+WhatsApp).
- Data: `market_orders` (number MK-xxxx). Settings: `fin.invoicePrefix`. Perm: `purchasing.manage`. Notify: supplier (needs WhatsApp key). Audit: `order.place`. UI: printable PO.

**H8.2 Supplier confirmation / partial — تأكيد المورد**
- Does: AR المورد يأكد أو يأكد جزء أو يرفض · EN confirm, partial, reject. Data: `confirmedQty`. Rules: partial recomputes totals & commission; not before approval. Perm: supplier `orders`. Notify: restaurant.

**H8.3 Receiving with QC — الاستلام والفحص**
- Does: AR فحص الحرارة والصلاحية والشكل لكل بند، والمرفوض يترفض · EN QC per line. Data: `saveQcReceipt` (cc_docs qc-receipt + batches). Settings: `fin.qcRequired`. Rules: chilled ≤ 5 °C, frozen ≤ −15 °C (stores rules). Perm: `purchasing.manage` / stores keeper.

**H8.4 GRN with shortages & damages — إذن الاستلام بالنواقص**
- Does: AR إذن استلام فيه المستلم والمقبول والناقص · EN GRN with delivered/accepted/short. Data: `grn{no,at,by,locationId,qcDocId,finDocId,shortLines}`. Rules: accepted ≤ delivered. Notify: supplier «نواقص». Audit: `order.receive`.

**H8.5 Supplier invoice with VAT — فاتورة المورد**
- Does: AR الفاتورة على المقبول بس مع ضريبة كل صنف · EN invoice on accepted qty, VAT per line. Data: `invoiceTotals`, `vatByRate`; `postPurchase` (stock in + journal, credit). Settings: `fin.autoInvoice`. Rules: stock-mapped lines enter the receiving warehouse at the agreed price.

**H8.6 Closing invoice — فاتورة إقفال / كشف**
- Does: AR فاتورة مجمعة لكل طلبات المورد في الشهر · EN monthly consolidated invoice. Data: `monthlyStatement`. Settings: `fin.closeAfterDays`. UI: statement page.

**H8.7 Payment & receipt voucher — السداد والإيصال**
- Does: AR سداد جزئي أو كامل بسند صرف وإيصال برقم · EN pay (partial/full) with a voucher and receipt no. Data: `paySupplier` + `receipts[]`. Rules: amount ≤ remaining. Perm: accountant/owner (`purchasing.manage`). Audit: `order.pay`.

**H8.8 Returns, disputes & credit notes — المرتجع والإشعار الدائن**
- Does: AR نزاع بصور، والمورد يقبل → إشعار دائن ومرتجع مخزن · EN dispute → credit note (+ purchase return). Data: `market_disputes`, `postReturn`. States: open → accepted/rejected → escalated → resolved. Notify: Partners hook `onDispute`.

**H8.9 Supplier statement — كشف حساب المورد**
- Does: AR الطلبات والفواتير والمدفوعات والرصيد · EN statement. Data: orders + receipts; finance ledger. Perm: accountant.

**H8.10 Payouts (supplier side) — مستحقات المورد**
- Does: AR صافي المورد بعد العمولة والتحصيل والضريبة · EN net after commission, collection, fee VAT. Data: `payoutFor`, `monthlyStatement`. Perm: supplier `money`.

**H8.11 Escrow — الضمان**
- Does: AR فلوس الدفع الأونلاين تتحجز لحد الاستلام · EN online money held until GRN. Data: `escrow{held,releasedAt}`; Partners hooks. Settings: `fin.defaultPayment`.

#### H8 settings (11)

| Key | Setting (AR · EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `fin.autoInvoice` | فاتورة المورد تتعمل تلقائي من الاستلام · Supplier invoice from the GRN | bool | true | org |
| `fin.defaultPayment` | طريقة الدفع الافتراضية · Default payment | select: cod / credit / online | credit | org |
| `fin.qcRequired` | الفحص إجباري عند الاستلام · QC required on receiving | bool | true | org |
| `fin.shortageTolerancePct` | سماحية النقص (%) · Shortage tolerance (%) | number | 2 | org |
| `fin.autoDispute` | شكوى تلقائية للنقص والتالف · Auto-dispute shortages & damage | bool | true | org |
| `fin.creditNoteOnReturn` | إشعار دائن مع المرتجع · Credit note with returns | bool | true | org |
| `fin.invoicePrefix` | بادئة فاتورة المورد · Invoice prefix | text | MI- | org |
| `fin.grnPrefix` | بادئة إذن الاستلام · GRN prefix | text | GRN- | org |
| `fin.receiptPrefix` | بادئة سند القبض · Receipt prefix | text | RC- | org |
| `fin.withholdBp` | خصم من المنبع (نقطة أساس) · Withholding (bp) | number | 0 | org |
| `fin.closeAfterDays` | اقفل الطلب المدفوع بعد (يوم) · Close paid orders after (days) | number | 7 | org |

## H9. Multi-branch sourcing — التوريد لأكتر من فرع

Headline defaults: Who owner, admin, manager (all branches), branch manager (own branch) · Perm `purchasing.manage` · States rules are config; transfers are Branches transfer documents · Notify approvers, central warehouse on consolidated orders · Audit `branch.rules`, approvals · KPIs spend per branch vs budget, transfers vs purchases, savings from consolidation · UI branch switcher, rules editor per branch · Smart: transfer-first suggestions, consolidation proposals when 2+ branches order the same item the same week.

> **Owned by the Branches team.** Approval chains, branch budgets (and their hard stop), source nodes (nearest warehouse /
> central kitchen), routing and inter-branch transfers live in `src/modules/cc/branches` and are edited in
> الفروع ← التوريد والتحويلات. The market calls its API only (`approversFor`, `budgetCheck`, `rankSources`,
> `transferIdeas`, `readState`) through `src/modules/market/lib/sourcing.ts` and keeps no copy of those rules.

**H9.1 Internal transfer first — تحويل داخلي الأول**
- Does: AR قبل ما تشتري: فرع قريب أو المخزن المركزي عنده فايض؟ · EN surplus in a nearby branch / central warehouse first.
- Data: Branches `transferIdeas(stock, geo, settings)` via `transferIdeasFor` (overstocked branch → short branch, nearest first); «اطلب تحويل» opens a Branches transfer request. Settings: `branch.transferFirst` (Branches: `sourcing.overstockDays`, `shortDays`, `roadFactor`).

**H9.2 Branch-aware supplier ranking — ترتيب الموردين للفرع**
- Does: AR يغطي المنطقة → المسافة → أبكر ميعاد → السعر → التقييم · EN owner's order. Data: `rankForBranch`.

**H9.3 Consolidated RFQ — طلب موحد للفروع**
- Does: AR الإدارة تجمع احتياج الفروع في طلب واحد بسعر جملة · EN consolidate branch needs. Data: `consolidate()` with `perBranch`. Settings: `branch.consolidate`.

**H9.4 Delivery per branch or to the central warehouse — التوصيل**
- Does: AR كل فرع يستلم نصيبه أو الكل لأقرب مخزن مركزي · EN per branch or the nearest hub. Data: `deliverTo.mode`, `splitToBranches`, hub = Branches `rankSources` internal node (`centralBranchFor`). Settings: `branch.nearestHub`.

**H9.5 Allowed & preferred suppliers per category — الموردين المسموحين والمفضلين**
- Does: AR لكل فرع ولكل قسم مين مسموح ومين مفضل · EN per branch & category. Data: `branch_purchase_rules.allowed/preferred`. Rules: `allowedFor`.

**H9.6 Approval chain — سلسلة الموافقات**
- Does: AR كل مستوى فوق حده يوافق بالترتيب (من سلسلة «شراء» في الفروع) · EN every tier above its threshold approves, in order (Branches "purchase" chain). Data: Branches `approversFor(chains, "purchase", branchId, total)` via `approvalFor`/`purchaseApproval`, `decideApproval`. Settings: `branch.approvalWithoutPerm`. Notify: approvers.

**H9.7 Branch cut-off — آخر ميعاد للفرع**
- Does: AR الفرع يطلب قبل ساعة معينة · EN branch ordering cut-off. Data: `cutoff`, `pastBranchCutoff`.

**H9.8 Receiving warehouse — مخزن الاستلام**
- Does: AR البضاعة تدخل مخزن محدد لكل فرع · EN receiving location per branch. Data: `receiveLocationId`.

**H9.9 Branch budgets — ميزانية الفرع**
- Does: AR ميزانية الفرع من الفروع: تنبيه لما تقرب، ومنع لو «إيقاف عند الميزانية» شغال · EN the Branches budget: warn near it, block when its hard stop is on. Data: Branches `budgetCheck` via `purchaseBudget` (checked for the whole checkout before anything is written). Settings: `branch.useBudgets`, `branch.budgetScope` (Branches: `sourcing.budgetWarnBp`, `budgetHardStop`).

**H9.10 Branch comparison — مقارنة الفروع**
- Does: AR كل فرع اشترى بكام ومن مين ووفّر كام · EN spend & savings per branch. KPIs: spend, savings, on-time, fill rate per branch.

#### H9 settings (10)

| Key | Setting (AR · EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `branch.transferFirst` | اقترح تحويل داخلي قبل الشراء · Suggest an internal transfer first | bool | true | org |
| `branch.consolidate` | تجميع طلبات الفروع · Consolidate branches' needs | bool | true | org |
| `branch.deliverTo` | التوصيل في الطلب المجمع · Consolidated delivery | select: per_branch / central | per_branch | org |
| `branch.cutoff` | آخر ميعاد طلب للفرع · Branch order cut-off | time | 14:00 | branch |
| `branch.seeOtherBranches` | الفرع يشوف مخزون الفروع التانية · Branch sees other branches' stock | bool | true | org |
| `branch.useBudgets` | راجع ميزانية الفرع (من الفروع) قبل الطلب · Check the branch budget (from Branches) | bool | true | org |
| `branch.budgetScope` | الطلب يتحسب على · An order counts against | select: category / * | category | org |
| `branch.approvalWithoutPerm` | طلب من غير صلاحية شراء يروح للموافقة · No-permission orders go for approval | bool | true | org |
| `branch.nearestHub` | الطلب المجمّع يروح لأقرب مخزن مركزي · Consolidated orders to the nearest hub | bool | true | org |
| `branch.showInternalSources` | اعرض مصادر التوريد الداخلية قبل الموردين · Internal sources before suppliers | bool | true | org |

## H10. Supplier workspace — مساحة المورد

Headline defaults: Who supplier owner/sales/warehouse/driver as noted · Perm supplier role areas (`catalog`, `bid`, `orders`, `deliver`, `money`, `settings`) in `ops.ts → supplierCan` + RLS by supplier_id · States per entity (product active/inactive, bid, order, dispute) · Notify new RFQ, new order, counter-offer, dispute, payout · Audit every write with side `supplier` · KPIs orders, GMV, win rate, on-time %, fill rate, rating, commission · UI separate shell `/supplier/*`, bottom nav on phone · Smart: win probability, low-stock nudges, capacity hints.

**H10.1 Sign-in (email + PIN) & team roles — الدخول والفريق**
- Does: AR دخول بالإيميل والرقم السري، وأدوار مالك/مبيعات/مخزن/سواق · EN email + PIN, roles. Data: `market_supplier_users` (pin_hash never selectable). Rules: `supplierCan(role, area)`.

**H10.2 Onboarding — التسجيل**
- Does: AR السجل التجاري، البطاقة الضريبية، الأقسام، المناطق، أيام التوصيل، الحد الأدنى، الآجل · EN sign-up. Data: `registerSupplier` → pending. Hooks: Partners KYC.

**H10.3 Catalogue manager — إدارة الكتالوج**
- Does: AR المنتجات والعبوات والأسعار بالكمية والمخزون والصور · EN products, packs, tiers, stock. Data: `saveProduct`. Perm: owner, sales.

**H10.4 CSV import — استيراد**
- Does: AR ارفع ملف CSV بالأسعار والمخزون · EN CSV import (update by key+grade+brand). Data: `parseCatalogCsv` + `importProducts`.

**H10.5 Price lists per restaurant / zone / tier — قوائم الأسعار**
- Does: AR سعر خاص لكل مطعم وخصم/زيادة لكل منطقة · EN per restaurant and per zone. Data: `market_price_lists`, `zonePricing`.

**H10.6 RFQ inbox & fast bid composer — صندوق الطلبات**
- Does: AR الطلبات المطابقة لمناطقك وأقسامك ورد سريع · EN matching RFQs + composer. Data: `rfqMatches`, `submitBid`, `winProbability`.

**H10.7 Orders board — لوحة الطلبات**
- Does: AR جديد / مؤكد / بيتجهز / خرج / اتسلم · EN kanban by status. Data: `supplierAct`.

**H10.8 Capacity calendar — تقويم الطاقة**
- Does: AR أقصى طلبات لكل يوم وأيام الإجازة · EN capacity per day. Data: `capacity`.

**H10.9 Performance dashboard — الأداء**
- Does: AR الالتزام بالمواعيد، نسبة التوريد، التقييم، نسبة الفوز · EN on-time %, fill rate, rating, win rate. Data: `performance(orders)`.

**H10.10 Invoices, statements & payouts — الفواتير والمستحقات**
- Does: AR فواتيره وكشف الشهر: المبيعات − العمولة − التحصيل − الضريبة + الاشتراك · EN statements & payouts. Data: `monthlyStatement`, `payoutFor`.

**H10.11 Promotions — العروض**
- Does: AR خصم % لفترة على منتج · EN time-boxed % promotions. Data: `promo{pct,until,label}`.

**H10.12 Disputes (supplier side) — النزاعات**
- Does: AR يقبل أو يرفض النزاع مع سبب · EN accept / reject a dispute. Data: `respondDispute`.

#### H10 settings (13)

| Key | Setting (AR · EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `sup.autoConfirm` | تأكيد الطلبات تلقائي · Auto-confirm orders | bool | false | supplier |
| `sup.ordersPerDay` | أقصى طلبات في اليوم · Max orders per day | number | 40 | supplier |
| `sup.lowStock` | تنبيه نقص المخزون (عبوة) · Low-stock alert (packs) | number | 10 | supplier |
| `sup.bidReminderHours` | فكرني قبل ميعاد الطلب (ساعة) · Remind me before RFQ deadline (h) | number | 2 | supplier |
| `sup.payoutSchedule` | مواعيد التحويل · Payout schedule | select: weekly / biweekly / monthly | weekly | supplier |
| `sup.payoutMethod` | طريقة التحويل · Payout method | select: bank / instapay / wallet | bank | supplier |
| `sup.winProbability` | اعرض فرصة الفوز بالعرض · Show win probability | bool | true | supplier |
| `sup.featured` | ظهور مميز في السوق · Featured placement | bool | false | supplier |
| `sup.tierPricing` | أسعار بالكمية · Quantity tiers | bool | true | supplier |
| `sup.rejectOutOfZone` | ارفض الطلبات برة المنطقة · Reject out-of-zone orders | bool | true | supplier |
| `sup.delivery` | طريقة التوصيل الافتراضية · Default delivery | select: supplier / sufra / pickup | supplier | supplier |
| `platform.collectionBp` | رسوم التحصيل (نقطة أساس) · Collection fee (bp) | number | 150 | platform |
| `platform.feeVatBp` | ضريبة رسوم سُفرة (نقطة أساس) · VAT on Sufra fees (bp) | number | 1400 | platform |

## Platform (platform_admin) — لوحة المنصة

Verification queue (`verifySupplier`: verified / rejected / suspended), plans & commission & featured (`setSupplierPlan`,
`market_settings`), disputes desk (`platformRuling`), market analytics (GMV, take rate, active suppliers/restaurants,
on-time, top categories). All writes audited in `market_events` with side `platform`.

## Security (0111_market.sql)

- RLS on all 12 tables. Restaurant rows by `restaurant_id` membership (`is_member(restaurant_id)`); supplier rows by
  `market_supplier_member(supplier_id)` (auth.uid() ∈ `market_supplier_users.user_id`).
- A supplier reads: its own supplier row/products/users/price lists/bids/orders/disputes; RFQs that match it
  (`market_rfq_visible`) — never another supplier's bid; restaurants read bids on their RFQs only after a sealed
  deadline (`market_bid_visible`).
- Catalogue (verified suppliers + active products) is readable by any signed-in member; pending suppliers only by
  themselves and the platform.
- `pin_hash` column privilege revoked from `anon, authenticated`; PIN check via `market_supplier_pin_ok()` security
  definer, `set search_path = ''`, EXECUTE revoked from anon.
- `market_events` append-only (no update/delete policies).

## Needs an owner key / account

WhatsApp (`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`) for RFQ / PO / dispute messages · payment gateway keys used by the
existing payments API for «online» payment · Supabase project with migration 0111 applied for multi-device / real
suppliers · optional `MAPS_API_KEY` for tile maps (the static map works without it).

## Partners & Trust integration (src/modules/partners/api.ts)

Wired in `src/modules/market/partnersBridge.ts` → market partner hooks (`hooks.ts`), rules in `lib/trust.ts`:
suspended / banned suppliers (`canTransact` false) leave the catalogue, RFQ matching and bidding, and orders / awards
to them are refused · the tier is a badge (shop offers, bid matrix, supplier header) and a ±0.02–0.06 nudge in «best
overall» · probation suppliers are capped per order and in open orders · pay-later stays within the restaurant's
Partners credit (`creditLimitFor`; restaurants Partners doesn't manage keep the supplier's own terms) · online payments
are held with `holdEscrow` at checkout and released with `confirmReceipt` at the GRN (short / rejected amount stays held).
Extra settings: `trust.probationMaxOrder` (H2), `trust.probationMaxOpen` (H2), `trust.tierInRanking` (H6),
`trust.partnersCredit` (H8) — settings now 113.

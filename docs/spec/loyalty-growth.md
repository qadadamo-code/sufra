# Loyalty & Growth — نقاط، انتماء، كروت، هدايا، تسويق، إعلانات سُفرة

Owner's words: «نقاط ولاء وانتماء زي ريبلت، لويالتي كاردز، هدايا، التسويق داخل السفرة، إعلانات في سفرة لمطاعم معينة».

Team: Loyalty & Growth. Follows `docs/spec/DEPTH-STANDARD.md`.

## 0. Where it lives

| Part | Path |
| --- | --- |
| Types | `sufra-os/src/data/loyaltyTypes.ts` |
| Pure rules (tested) | `sufra-os/src/modules/loyalty/{points,network,tiers,cards,gifts,campaigns,ads,smart,time}.ts` |
| POS integration point | `sufra-os/src/modules/loyalty/posBridge.ts` (the only file the POS team imports) |
| Settings + defaults | `sufra-os/src/modules/loyalty/settings.ts` |
| Demo data (generic, Egyptian) | `sufra-os/src/modules/loyalty/seed.ts` |
| Store + sync | `sufra-os/src/modules/loyalty/{store,sync,docs}.ts` — shared data layer collection `lgDocs` (LocalAdapter IndexedDB offline, SupabaseAdapter table `lg_docs`); first open seeds demo data |
| Journey runner | `sufra-os/src/modules/loyalty/journeyRunner.ts` (pure, tested) + `api/journeys-run.ts` (Vercel schedule `growth-journeys`) |
| Ad events | `sufra-web/api/ads-event.ts` (+ root `api/ads-event.ts` entry), rules `sufra-web/src/lib/ads-event.ts`, feed `sufra-web/src/lib/sponsored-remote.ts` |
| Restaurant screens | `/growth/*` — module `loyalty` (`marketing.view`; edits need `marketing.manage`; ads spend needs `ads.buy`) |
| Platform screens | `/sufra-ads/*` — module `ads-admin` (`platform.admin`) approval queue, policy, settlement |
| DB | `sufra-os/supabase/migrations/0150_loyalty_growth.sql`, test `supabase/tests/loyalty_growth_test.sql` + `loyalty_growth_run.sh` |
| Marketplace | `sufra-web/src/lib/sponsored.ts` (+ test), `sufra-web/src/lib/sponsored-config.ts` (seeded static config), `sufra-web/src/components/sufra/Sponsored.tsx` |

It **extends** the existing Wave‑2 CRM/marketing code instead of replacing it: `src/lib/promo` (FIFO lot balance
`computeBalance`, gift-card code + check char `giftCardCode`/`validGiftCode`, `redeemCard`), the `customers`
module (segments/RFM) and `src/lib/notify` (consent, quiet hours, WhatsApp). `/marketing` stays the
single-restaurant offers/coupons screen; `/growth` is the deeper loyalty & growth product.

Conventions: money is `Units` (`major(1)` = EGP 1, 100 000 units), points are integers, times are ISO UTC and every
day/hour rule is evaluated in **Africa/Cairo** (`time.ts → cairoParts`, DST-aware). Every row carries
`restaurantId` (= org_id) and `branchId` where it applies.

Roles: owner, admin, manager, cashier, waiter, accountant, platform (Sufra staff), guest.

Shared UI states for every screen below: **empty** (EmptyState with the next action), **loading** (Skeleton),
**error** (toast + retry), **offline** (local store keeps working; queued writes flagged "هتتبعت لما النت يرجع"),
**success** (toast), **mobile 360px** (single column, tabs scroll), **tablet** (2 columns), **desktop**
(3–4 columns), **RTL** first (logical `ps/pe/start/end` only), English second.

Notifications use `src/lib/notify` templates through WhatsApp Cloud API / SMS / push / email; with no key the
channel shows **"needs owner setup: <ENV>"** and the message is kept as a `wa.me` click-to-chat link.

---

## 1. Points engine — محرك النقاط

### 1.1 Capabilities

| # | What it does (AR / EN) | Who | Data / properties | States | Rules & edge cases |
| --- | --- | --- | --- | --- | --- |
| P1 | كسب على كل جنيه / Earn per EGP spent | cashier (auto), guest | `PointsTxn{id, restaurantId, branchId, customerId, kind:'earn', points, wallet:'restaurant'\|'network', spend, checkId, at, lockedUntil, expiresAt}` | pending → available → (spent \| expired \| reversed) | Eligible spend = line nets after discounts, before service/VAT; floor rounding; excluded categories earn 0 |
| P2 | نقاط على الزيارة / Per-visit flat points | cashier | same txn, `rule:'visit'` | as P1 | Once per check; a split check earns visit points once (first paid part) |
| P3 | نقاط على صنف أو قسم / Per item / category bonus | manager sets, cashier auto | `ItemRule{targetType:'item'\|'category', targetId, points?, multiplierBp?}` | rule: active/paused | Flat points × qty; multiplier applies to that line's spend only; the highest multiplier per line wins (no stacking) |
| P4 | مضاعف حسب وقت اليوم / Day-part multipliers | manager | `DayPartRule{days[], from 'HH:mm', to, multiplierBp}` | active/paused | Cairo local time; windows past midnight (22:00–02:00) supported; highest matching multiplier wins |
| P5 | عيد الميلاد / Birthday multiplier | auto | `customer.birthday` | — | Within ±`birthdayWindowDays`; once per year (`birthdayUsedYear`); Feb‑29 birthdays celebrate on Feb‑28 |
| P6 | أول طلب / First-order bonus | auto | `customer.visits == 0` | — | Once per customer per restaurant; flagged for fraud review if phone was merged |
| P7 | الترشيح / Referral bonus (both sides) | auto | `Referral` (existing) + bonus txns | joined → qualified → rewarded | Referee must pay ≥ `referralMinSpend`; self-referral & same-device blocked; monthly cap |
| P8 | كتالوج المكافآت / Rewards catalogue burn | cashier, guest | `Reward{id, name, cost, kind:'free_item'\|'amount'\|'percent', value, itemId, stock, perCustomerLimit, tierIds}` | active/paused/sold_out | Stock decremented on commit; tier-locked rewards hidden for lower tiers |
| P9 | الدفع الجزئي بالنقاط / Partial pay with points | cashier, guest | `burnPlan{points, value, remainingDue}` | quoted → applied → committed \| released | ≤ `maxRedeemPctOfBill` of the bill; ≥ `minRedeem`; whole points; never > balance; restaurant wallet spent before network (setting) |
| P10 | انتهاء النقاط / Expiry (rolling or inactivity) | system cron | FIFO lots (`computeBalance` from `lib/promo`) | lot: open → expired | `rolling`: each lot expires `expiryMonths` after earn; `inactivity`: all points expire after N months without a visit; warning `expiryWarnDays` before |
| P11 | حدود الكسب / Earn caps | system | per txn / day / month counters | — | Cap trims the txn (never rejects the visit); trimmed amount is logged as `capped` |
| P12 | حدود الاحتيال / Fraud limits | system, manager | `FraudFlag{code, severity}` | flagged → reviewed (approved/blocked) | Max earn txns/day, min minutes between earns, max spend per earn txn, manual adjust above X needs approval PIN |
| P13 | عكس المرتجع والإلغاء / Returns & voids reversal | cashier, manager | `reversal{ofTxnId, points}` | earn → reversed (partial/full) | Proportional to refunded amount; if already spent the balance may go negative (debt) and is recovered from the next earn; void of a burn restores the points with the original expiry |
| P14 | الشبكتين / Two networks: restaurant, Sufra network, or both | owner, platform | `wallet` on every txn; `NetworkMember{restaurantId, earn, burn, joinedAt}` | member: invited → active → suspended | Default **both**; network points funded by the earning place, spent at participating places |
| P15 | تسوية بين المطاعم / Inter-restaurant settlement | platform, accountant | `SettlementLine{restaurantId, period, earnedFunding, burnedValue, fee, net}` | open → computed → invoiced → paid | Net = burnedValue × (1−fee) − earnedFunding; Σ nets + fees + liability change = 0 (tested) |
| P16 | فترة تأمين النقاط / Pending (lock) period | system | `lockedUntil` | pending → available | Points from delivery orders unlock after `lockHours` (return window) |

| # | Permissions | Notifications | Audit | Reports / KPIs | Smart layer |
| --- | --- | --- | --- | --- | --- |
| P1 | auto on `pos.use` paid check | WhatsApp "كسبت {points} نقطة" (opt-in) | earn txn | points issued, earn rate, cost of points | NBO suggests doubling on slow days |
| P2 | auto | — | txn | visits/member | churn model uses visit gaps |
| P3 | `marketing.manage` | — | rule edit before/after | points by item, item uplift | suggests items with high margin to boost |
| P4 | `marketing.manage` | — | rule edit | sales per day-part before/after | suggests windows from hourly sales dips |
| P5 | auto | WhatsApp birthday template | bonus txn | birthday redemptions | send-time optimisation |
| P6 | auto | welcome template | bonus txn | first→second visit conversion | — |
| P7 | auto; `customers.edit` to reject | both sides notified | referral state changes | referral K-factor | flags rings (same device/phone prefix) |
| P8 | `marketing.manage` edits; `pos.use` redeems | "استبدلت {reward}" | redeem txn | reward popularity, cost | reward cost vs lift |
| P9 | `pos.use`; over `otpAbove` points needs guest OTP | receipt line | burn txn | burn rate, avg points per bill | — |
| P10 | system; `marketing.manage` changes policy | warning N days before | expire txn | breakage %, liability | warns before expiry to drive visits |
| P11 | `marketing.manage` | — | capped amount logged | capped points | — |
| P12 | manager reviews | push to managers on high severity | flag + review | flags/week, blocked points | anomaly score |
| P13 | `orders.void` / `payments.refund` | — | reversal before/after | reversed points | — |
| P14 | `restaurant.billing` (owner) joins network; `platform.admin` approves | email to owner | membership change | network members, cross-visits | recommends partner places |
| P15 | `platform.admin`, `accounting.view` | email statement | settlement lifecycle | net payable per restaurant | — |
| P16 | system | — | unlock | pending points | — |

UI states: as shared above; POS bridge also has **"member not found → create in 1 tap"**, **"blocked member"**.

### 1.2 Settings (`PointsSettings`, scope org unless noted)

| Setting | Type | Default | Scope |
| --- | --- | --- | --- |
| `network` | `restaurant\|network\|both` | `both` | org (platform approves join) |
| `earnPoints` / `earnSpend` | int / Units | 1 / EGP 10 | org |
| `visitPoints` | int | 5 | org |
| `itemRules` | ItemRule[] | coffee category ×2 | org |
| `dayParts` | DayPartRule[] | Sun–Thu 15:00–18:00 ×2 | branch override allowed |
| `birthdayMultiplierBp` / `birthdayWindowDays` | bp / days | 20000 / 3 | org |
| `firstOrderBonus` | int | 50 | org |
| `referralReferrerPoints` / `referralRefereePoints` / `referralMinSpend` | int / int / Units | 100 / 50 / EGP 150 | org |
| `pointValue` | Units | EGP 0.10 | org |
| `minRedeem` | int | 100 | org |
| `maxRedeemPctOfBill` | bp | 5000 (50%) | org |
| `burnOrder` | `restaurant_first\|network_first` | `restaurant_first` | org |
| `expiryMode` / `expiryMonths` / `expiryWarnDays` | enum / int / int | `rolling` / 12 / 30 | org |
| `caps.perTxn` / `perDay` / `perMonth` | int | 1000 / 2000 / 10000 | org |
| `fraud.maxEarnsPerDay` / `minMinutesBetween` / `maxSpendPerEarn` / `adjustApprovalAbove` | int / int / Units / int | 4 / 20 / EGP 20 000 / 500 | org |
| `lockHours` | int | 0 dine-in, 48 delivery | org (per channel) |
| `networkEarnPoints` / `networkEarnSpend` | int / Units | 1 / EGP 20 | platform |
| `networkPointValue` | Units | EGP 0.10 | platform |
| `networkFeeBp` | bp | 500 (5%) | platform |
| `settlementCadence` | `weekly\|monthly` | `monthly` | platform |

---

## 2. Belonging tiers — الانتماء (برونزي / فضي / ذهبي / بلاتيني)

### 2.1 Capabilities

| # | What it does (AR / EN) | Who | Data / properties | States | Rules & edge cases |
| --- | --- | --- | --- | --- | --- |
| T1 | ٤ مستويات / Four tiers | owner sets, guest sees | `TierDef{id:'bronze'\|'silver'\|'gold'\|'platinum', name, threshold, multiplierBp, color, perks}` | — | Thresholds strictly increasing (validated); bronze = 0 |
| T2 | نافذة التأهيل / Qualification window | system | qualifying events (points/spend/visits) with dates | — | `rolling_12m`, `calendar_year` or `lifetime`; Cairo dates |
| T3 | ترقية فورية / Instant upgrade | system | `MemberTier{tierId, since, graceUntil, history[]}` | tier change up | Upgrade happens at the earn that crosses the threshold; celebration screen |
| T4 | هبوط ناعم / Soft landing on downgrade | system | `graceUntil`, `maxDropTiers` | hold → grace → down | Below threshold at review → keep tier for `graceDays`; then drop at most `maxDropTiers` |
| T5 | مراجعة دورية / Review cadence | system cron | `lastReviewAt` | — | monthly/quarterly; never downgrades during an active grace |
| T6 | أولوية الحجز / Priority booking perk | host, guest | `perks.priorityBooking` | — | Reservations team reads `perksFor(tier)`; gold+ default |
| T7 | توصيل مجاني / Free delivery perk | auto | `perks.freeDeliveryMinSpend` | — | Applied by checkout via `perksFor`; null = off |
| T8 | طبق عيد الميلاد / Birthday dish | auto | `perks.birthdayDishItemId` | issued → used/expired | Code issued in birthday window, once a year |
| T9 | هدايا مفاجأة / Surprise gifts | system | `surprise{chancePct, monthlyBudget}` | — | Deterministic per (customer, visit) draw; stops when monthly budget is spent |
| T10 | سلسلة الزيارات / Visit streaks | guest | weekly visit buckets | active → frozen → broken | A week = Cairo Sat–Fri; `streakFreezePerMonth` tokens skip a week |
| T11 | إنجازات / Achievements (badges) | guest | `Achievement{id, name, test}` | locked → unlocked | first visit, 5 visits, 3 branches, 4-week streak, tried 10 dishes, referred a friend, gold tier, night owl, early bird, explorer (3 network places) |
| T12 | شريط التقدّم / Progress-to-next UI | guest, cashier | `{pct, missing, nextTier}` | — | Nudge at `nudgeAtPct`; shows "باقيلك ١٢٠ نقطة للذهبي" |

| # | Permissions | Notifications | Audit | Reports / KPIs | Smart layer |
| --- | --- | --- | --- | --- | --- |
| T1 | `marketing.manage` | — | tier edit before/after | members per tier | suggests thresholds from spend percentiles (top 20/5/1%) |
| T2 | `marketing.manage` | — | setting change | — | — |
| T3 | system | WhatsApp/push "مبروك! بقيت ذهبي" | tier history | upgrades/month | — |
| T4 | system | warning when grace starts | tier history | members in grace | win-back targets grace members first |
| T5 | system | — | review run | — | — |
| T6 | `reservations.manage` reads | — | — | priority bookings used | — |
| T7 | checkout | — | — | delivery fees waived | — |
| T8 | system | birthday template | code issue | dish redemptions | — |
| T9 | system; `marketing.manage` budget | "مفاجأة! {gift}" | gift issue | gift cost vs revisit | picks gift by affinity |
| T10 | guest | "لا تكسر السلسلة" reminder | — | streak distribution | optimal send time for reminder |
| T11 | guest | unlock push | unlock | achievements unlocked | — |
| T12 | guest, cashier | — | — | — | NBO near threshold |

UI states: tier card with progress ring, empty ("زور ٣ مرات وتبقى فضي"), grace banner (warning tone), celebration.

### 2.2 Settings (`TierSettings`)

| Setting | Type | Default | Scope |
| --- | --- | --- | --- |
| `metric` | `points\|spend\|visits` | `points` | org |
| `thresholds` | per tier | 0 / 500 / 1500 / 4000 | org |
| `window` | `rolling_12m\|calendar_year\|lifetime` | `rolling_12m` | org |
| `reviewCadence` | `monthly\|quarterly` | `monthly` | org |
| `softLanding` | bool | true | org |
| `graceDays` | int | 90 | org |
| `maxDropTiers` | int | 1 | org |
| `multipliers` | bp per tier | 1× / 1.25× / 1.5× / 2× | org |
| `perks` | per tier | gold+: priority booking; silver+: birthday dish; platinum: free delivery | org |
| `surpriseChancePct` / `surpriseMonthlyBudget` | int / Units | 5 / EGP 2 000 | org |
| `streakFreezePerMonth` | int | 1 | org |
| `achievementsOn` | bool | true | org |
| `nudgeAtPct` | int | 80 | org |

---

## 3. Loyalty cards — كروت الولاء

### 3.1 Capabilities

| # | What it does (AR / EN) | Who | Data / properties | States | Rules & edge cases |
| --- | --- | --- | --- | --- | --- |
| C1 | رقم كارت / Card number with check digit | system | `LoyaltyCard{id, restaurantId, customerId, number, status, issuedAt, walletApple, walletGoogle}` | active → blocked → replaced | Luhn check digit; prefix setting |
| C2 | QR ديناميكي / Rotating QR (anti-screenshot) | guest, cashier | `SUFRA1.<number>.<window>.<sig>` | — | Signature = sha256(secret·number·window) 10 hex; ±1 window tolerance; `qrRotationSeconds=0` → static |
| C3 | باركود / Barcode fallback | cashier | Code128 of card number | — | Printed physical cards use static code |
| C4 | Apple Wallet pass model | system | `pass.json` storeCard fields (points, tier, name, barcode) | draft → signed (server) → installed → updated | Gated on `APPLE_PASS_TYPE_ID`, `APPLE_TEAM_ID`, `APPLE_PASS_CERT_P12`, `APPLE_PASS_CERT_PASSWORD`, `APPLE_WWDR_CERT` |
| C5 | Google Wallet object | system | `loyaltyObject` JSON + JWT save link | same | Gated on `GOOGLE_WALLET_ISSUER_ID`, `GOOGLE_WALLET_SA_KEY` |
| C6 | كارت الأختام / Stamp cards ("buy 9, the 10th free") | cashier, guest | `StampCardDef{id, name, itemIds, categoryIds, required, rewardItemId, expiryDays, maxPerVisit}` + `StampState{stamps, firstStampAt}` | collecting → full → reward issued → used | `required=9` means the 10th is the reward; stamps beyond full roll over; stamps expire `expiryDays` after the first stamp of the card |
| C7 | بحث الكاشير بالموبايل / POS lookup by phone | cashier | normalized Egyptian phone (01x…) | — | Accepts +20, 0020, Arabic digits; masked in UI except last 4 |
| C8 | مسح QR في الكاشير / POS scan | cashier | `posBridge.lookup` | — | Expired QR → "اطلب من الزبون يحدّث الكارت" |
| C9 | جسر الكاشير / POS bridge API | POS team | `posBridge.ts`: `lookup, quote, applyBurn, commit, reverse` | quote → committed → reversed | Idempotent per `checkId`; offline commit queued |
| C10 | OTP قبل الصرف الكبير / OTP above threshold | cashier, guest | `otpAbove` | otp_sent → verified | WhatsApp authentication template; demo shows code |
| C11 | إيقاف/استبدال الكارت / Block & replace card | manager | `status`, `replacedBy` | active → blocked → replaced | Balance moves to the new card |
| C12 | تحديث المحفظة / Wallet push updates | system | `walletUpdatedAt` | — | On every ledger change (APNs / Google patch); no key → skipped with setup note |

| # | Permissions | Notifications | Audit | Reports / KPIs | Smart layer |
| --- | --- | --- | --- | --- | --- |
| C1 | auto | — | issue | cards issued | — |
| C2 | guest | — | — | scans/day | — |
| C3 | `pos.use` | — | — | — | — |
| C4 | `settings.edit` (keys) | "ضيف الكارت لمحفظتك" | pass issue | installs | — |
| C5 | `settings.edit` | same | pass issue | installs | — |
| C6 | `marketing.manage` edits; `pos.use` stamps | "باقيلك ٢ وتاخد مجانًا" | stamp + reward | completion rate | suggests `required` from visit frequency |
| C7 | `pos.use` | — | lookup logged (privacy) | lookups/shift | — |
| C8 | `pos.use` | — | — | — | — |
| C9 | `pos.use` | — | commit/reverse | — | — |
| C10 | `pos.use` | OTP message | otp verify | — | — |
| C11 | `customers.edit` | guest notified | block/replace | — | — |
| C12 | system | wallet update | — | — | — |

UI states: card preview (front with QR), wallet buttons "needs owner setup: APPLE_PASS_CERT_P12" when missing.

### 3.2 Settings (`CardSettings`)

| Setting | Type | Default | Scope |
| --- | --- | --- | --- |
| `numberPrefix` | string | `SUF` | org |
| `codeFormat` | `qr\|code128\|pdf417` | `qr` | org |
| `qrRotationSeconds` | int | 60 | org |
| `qrTolerance` | windows | 1 | platform |
| `appleWallet` / `googleWallet` | bool | true / true (gated on keys) | org |
| `cardColor` / `logoUrl` | string | brand colour / null | org |
| `stampCards` | StampCardDef[] | coffee 9+1, shawarma 6+1 | org |
| `stampExpiryDays` | int | 180 | org |
| `maxStampsPerVisit` | int | 3 | org |
| `lookupByPhone` | bool | true | org |
| `otpAbove` | points | 500 | org |
| `maskDigits` | int | 4 | org |
| `physicalCards` | bool | false | org |
| `walletPush` | bool | true | org |

---

## 4. Gifts — الهدايا

### 4.1 Capabilities

| # | What it does (AR / EN) | Who | Data / properties | States | Rules & edge cases |
| --- | --- | --- | --- | --- | --- |
| G1 | كارت هدية برصيد / Gift card with balance | cashier, guest | existing `GiftCard` + `GiftLedger{id, cardCode, kind, amount, balanceAfter, at, branchId, actorId}` | active → redeemed/expired/void | Reuses `lib/promo/giftcards` (check char, partial redeem, top-up) |
| G2 | إهداء إلكتروني / E-gift to a friend | guest | `EGift{code, from, to{name, phone}, message, deliverAt, link}` | scheduled → sent → opened → redeemed | Delivered as `wa.me` link (slot for WhatsApp Cloud API); scheduled delivery in Cairo time |
| G3 | مواعيد الإرسال / Scheduled delivery | guest | `deliverAt` | scheduled → sent | Past time → send now; ≤ 365 days ahead |
| G4 | هدايا الترشيح للطرفين / Referral gifts both sides | system | referrer points + referee gift card | — | Both rewarded only after referee's first paid visit ≥ min spend |
| G5 | أكواد شركات بالجملة / Corporate bulk codes | manager, accountant | `CorporateOrder{id, company, taxId, qty, amount, discountBp, codes[], invoiceNo, status}` | quote → paid → issued → (partially) redeemed | Max 1000 codes; volume discount tiers; unique codes w/ check char |
| G6 | سعر الجملة / Volume pricing | manager | discount tiers | — | Highest tier reached; discount is a marketing cost, liability = face value |
| G7 | دفتر الاستبدال / Redemption ledger | accountant | `GiftLedger` | append-only | Σ ledger = card balance (tested) |
| G8 | تقرير الالتزام / Liability report for finance | accountant, owner | aging buckets 0–90/91–180/181–365/365+ | — | Outstanding, expiring 30 d, breakage estimate (historic rate × expiring), journal lines (Dr cash / Cr 2204) |
| G9 | الكسر / Breakage recognition | accountant | `breakage` | — | `on_expiry` or `proportional` to redemption pattern |
| G10 | PIN فوق مبلغ / PIN above amount | cashier | `pinAbove` | — | Codes ≥ amount need the 4-digit PIN on the e-gift |
| G11 | حد شراء / Purchase velocity limit | system | purchases per purchaser per day | — | Fraud: > `maxPerPurchaserPerDay` blocked |
| G12 | كروت للشبكة / Network-wide gift cards | platform | `networkRedeemable` | — | When on, redeemed at another place settles like network points |

| # | Permissions | Notifications | Audit | Reports / KPIs | Smart layer |
| --- | --- | --- | --- | --- | --- |
| G1 | `pos.use` sell/redeem; `marketing.manage` void | receipt | every ledger row | sold, redeemed, outstanding | — |
| G2 | guest | WhatsApp to recipient + sender receipt | send | e-gifts sent/opened | best delivery time |
| G3 | guest | — | — | — | — |
| G4 | system | both sides | reward issue | referral CAC | — |
| G5 | `marketing.manage`; invoice by `accounting.post` | email codes CSV | order lifecycle | corporate revenue | suggests re-order |
| G6 | `marketing.manage` | — | setting change | discount given | — |
| G7 | `accounting.view` | — | append-only | — | — |
| G8 | `accounting.view`, `reports.financial` | monthly email | — | liability, aging | breakage forecast |
| G9 | `accounting.post` | — | posting | breakage income | — |
| G10 | `pos.use` | — | failed PIN attempts | — | — |
| G11 | system | manager push | block | — | — |
| G12 | `platform.admin` | — | — | cross-redemptions | — |

### 4.2 Settings (`GiftSettings`)

| Setting | Type | Default | Scope |
| --- | --- | --- | --- |
| `denominations` | Units[] | 100 / 250 / 500 / 1000 | org |
| `customMin` / `customMax` | Units | 50 / 10 000 | org |
| `expiryMonths` | int | 36 | org |
| `allowTopUp` | bool | true | org |
| `allowPartial` | bool | true | org |
| `eGiftChannel` | `whatsapp\|sms\|email` | `whatsapp` | org |
| `scheduleMaxDays` | int | 365 | org |
| `referralRefereeGift` | Units | EGP 50 | org |
| `corporateMaxCodes` | int | 1000 | org |
| `corporateTiers` | [{minQty, discountBp}] | 50→5%, 200→10% | org |
| `breakage` | `on_expiry\|proportional` | `on_expiry` | org |
| `pinAbove` | Units | EGP 1 000 | org |
| `maxPerPurchaserPerDay` | int | 5 | org |
| `networkRedeemable` | bool | false | platform |

---

## 5. In-app marketing for restaurants — التسويق داخل سُفرة

### 5.1 Capabilities

| # | What it does (AR / EN) | Who | Data / properties | States | Rules & edge cases |
| --- | --- | --- | --- | --- | --- |
| M1 | منشئ الحملات / Campaign builder | manager, owner | `GrowthCampaign{id, restaurantId, name, audience{segmentId?, rfm?, tierIds?, churnAbove?}, channel, variants[], holdoutPct, scheduleAt, sendTimeOpt, offer, status, stats}` | draft → scheduled → sending → sent → (cancelled) | Audience resolved at send time, not at save |
| M2 | جمهور من الشرائح / Audience from segments | manager | existing `Segment` + tiers + churn score | — | Excludes no-consent, unsubscribed, capped, quiet-hour (deferred) — each with a reason |
| M3 | القنوات / Channels WhatsApp / push / SMS / email | manager | per-channel cost & consent | — | Channel without key → "needs owner setup: WHATSAPP_TOKEN" |
| M4 | الجدولة / Scheduling | manager | `scheduleAt` | — | Cairo time; never inside quiet hours (pushed to the next allowed minute) |
| M5 | اختبار A/B / A/B with holdout | manager | variants with share; holdout % | — | Deterministic hash split (stable on resend); auto-winner by redemptions after N h |
| M6 | رحلات تلقائية / Automated journeys | manager | `JourneyDef{trigger:'winback'\|'birthday'\|'post_visit_review'\|'abandoned_cart'\|'welcome'\|'tier_grace', delay, channel, template, offer}` | on/off; per-customer: eligible → sent → converted | One message per (journey, customer, occurrence); win-back after N days without visit |
| M7 | الموافقة والإلغاء / Consent & unsubscribe | guest, cashier | `Consent` (existing, PDPL 151/2020) | opted_in → opted_out | Keywords «stop/الغاء/إلغاء/وقف» opt out instantly on that channel |
| M8 | سقف التكرار / Frequency caps | system | per-customer send history | — | Max per week / month and min hours between marketing messages (transactional not counted) |
| M9 | ساعات الهدوء / Quiet hours | system | 22:00–10:00 Cairo | — | Message deferred, not dropped |
| M10 | الإسناد / Attribution | system | message → order within window | — | Last touch within `attributionWindowDays`; holdout gives incremental lift |
| M11 | تقرير العائد / ROI report | owner, accountant | revenue, cost (messages + offer), incremental revenue | — | ROI = (incremental revenue × margin − cost) / cost |
| M12 | موافقة الحملات الكبيرة / Big-send approval | owner | `needsApproval` | draft → awaiting_owner → scheduled | Audience > `maxAudienceWithoutApproval` |

| # | Permissions | Notifications | Audit | Reports / KPIs | Smart layer |
| --- | --- | --- | --- | --- | --- |
| M1 | `marketing.manage` | — | create/edit/send | campaigns | — |
| M2 | `marketing.view` | — | — | audience size | churn-score audience |
| M3 | `marketing.manage`; keys `settings.edit` | — | — | cost per channel | cheapest-channel suggestion |
| M4 | `marketing.manage` | — | — | — | optimal send hour per customer |
| M5 | `marketing.manage` | winner announced in-app | variant pick | lift per variant | auto-winner |
| M6 | `marketing.manage` | the journey message | toggle | conversions per journey | — |
| M7 | `customers.edit`; guest self-serve | confirmation | consent change (who, channel, via) | opt-out rate | — |
| M8 | `marketing.manage` | — | — | capped count | — |
| M9 | `marketing.manage` | — | — | deferred count | — |
| M10 | system | — | — | attributed revenue | — |
| M11 | `reports.view` | monthly email | — | ROI | reward cost vs lift |
| M12 | owner (`restaurant.billing`) | push to owner | approval | — | — |

### 5.2 Settings (`MarketingSettings`)

| Setting | Type | Default | Scope |
| --- | --- | --- | --- |
| `channels` | per channel on/off | whatsapp, push on; sms, email off | org |
| `costPerMessage` | Units per channel | WA 0.85 / SMS 0.35 / push 0 / email 0.02 | platform |
| `maxPerWeek` / `maxPerMonth` | int | 2 / 6 | org |
| `minHoursBetween` | int | 48 | org |
| `quietFrom` / `quietTo` | HH:mm | 22:00 / 10:00 | org |
| `consentRequired` | bool (locked on) | true | platform |
| `unsubscribeKeywords` | string[] | stop, الغاء, إلغاء, وقف | platform |
| `holdoutPct` | int | 10 | org |
| `autoWinnerAfterHours` / `winnerMetric` | int / enum | 24 / `redemptions` | org |
| `attributionWindowDays` | int | 7 | org |
| `winbackDays` / `birthdayDaysBefore` / `reviewAskHours` / `abandonedCartMinutes` | int | 45 / 3 / 2 / 60 | org |
| `sendTimeOptimization` | bool | true | org |
| `maxAudienceWithoutApproval` | int | 2000 | org |
| `grossMarginPct` | int | 65 | org (for ROI) |
| `smsSenderId` | string | `SUFRA` | org |

---

## 6. Ads in Sufra marketplace — إعلانات سُفرة

### 6.1 Capabilities

| # | What it does (AR / EN) | Who | Data / properties | States | Rules & edge cases |
| --- | --- | --- | --- | --- | --- |
| A1 | أماكن الإعلان / Placements | platform | `AdPlacement = 'search_top'\|'home_banner'\|'suggested'` + slots per placement | — | search_top per area/cuisine; home_banner per city; suggested next to personal picks |
| A2 | علامة «مُموَّل» / Always labelled | platform | label rendered by sufra-web component | — | Not configurable off (policy test); ≥ 11px, contrast ok |
| A3 | الميزانية والحد اليومي / Budget + daily cap | advertiser (owner) | `AdCampaign{id, restaurantId, placement, bidModel:'cpc'\|'cpb', bid, dailyBudget, totalBudget, spentToday, spentTotal, startsOn, endsOn}` | — | Stops serving at daily cap; resumes next Cairo day; total cap ends campaign |
| A4 | التسعير CPC أو لكل حجز / CPC or per booking | advertiser | `bidModel`, `bid` | — | Reserve price per model; per-booking charged on confirmed (not cancelled) booking |
| A5 | مزاد ونقاط جودة / Auction & quality score | platform | `qualityScore = f(CTR, booking rate, rating, relevance)` | — | Generalised second-price: price = next eCPM / own QS + 0.01, ≥ reserve, ≤ own bid |
| A6 | الاستهداف / Targeting by area & cuisine & city | advertiser | `targeting{cities[], areas[], cuisines[], dayparts[]}` | — | Empty = any; search_top requires a match on the query |
| A7 | توزيع الميزانية / Budget pacing | system | pacing throttle | — | `even` spreads by Cairo hour curve; `accelerated` spends ASAP |
| A8 | لوحة المعلن / Advertiser dashboard | owner, manager | `AdDaily{date, impressions, clicks, bookings, spend}` | — | CTR, CPC, cost per booking, ROAS |
| A9 | طابور الموافقة / Platform approval queue | platform | `review{by, at, note, violations[]}` | draft → pending_review → approved → live ⇄ paused → ended; pending_review → rejected → (edit) → pending_review | Auto policy check fills violations; approve blocked while violations exist unless override note |
| A10 | سياسة الإعلانات / Ad policy | platform | banned words, claims ("الأفضل في مصر"), price claims, phone numbers in headline, length | — | Arabic + English normalised; headline ≤ 60 chars |
| A11 | فلترة الضغطات الوهمية / Invalid click filtering | system | `(deviceId, adId, at)` | — | Same device clicking the same ad within `invalidClickSeconds` is free; > `maxClicksPerDevicePerDay` free |
| A12 | سقف الظهور / Frequency cap per user | system | impressions per device/day | — | Ad hidden for that device after cap |
| A13 | فاتورة الإعلان / Billing & invoices | accountant, platform | monthly ad invoice | open → invoiced → paid | VAT 14% on ad services |

| # | Permissions | Notifications | Audit | Reports / KPIs | Smart layer |
| --- | --- | --- | --- | --- | --- |
| A1 | `platform.admin` | — | slot change | fill rate | — |
| A2 | — | — | — | — | — |
| A3 | `ads.buy` | push at 80% of budget | budget change | spend vs budget | pacing |
| A4 | `ads.buy` | — | bid change | CPC/CPB | bid suggestion (win-rate curve) |
| A5 | platform | — | — | avg price, win rate | QS tips ("صور أحسن ترفع الجودة") |
| A6 | `ads.buy` | — | — | reach estimate | suggests areas near the place |
| A7 | system | — | — | pacing error | automatic budget pacing |
| A8 | `marketing.view` | weekly email | — | ROAS | — |
| A9 | `platform.admin` | advertiser notified (approve/reject + reason) | every review | queue age | auto-check |
| A10 | `platform.admin` edits | — | policy change | violations | — |
| A11 | system | — | — | invalid clicks | anomaly |
| A12 | system | — | — | — | — |
| A13 | `platform.admin`, `restaurant.billing` | invoice email | invoice | ad revenue | — |

UI: sufra-web shows sponsored cards with the «مُموَّل» chip in Explore (top of results, matching area/cuisine/city), a
home banner and a "مقترح ليك" sponsored rail; rendered from `sponsored-config.ts` (static seed) so the web build never
depends on a live API. Clicks/impressions are counted locally (per browser) until `public_sponsored_track` is wired.

### 6.2 Settings (`AdsSettings`)

| Setting | Type | Default | Scope |
| --- | --- | --- | --- |
| `slots` | per placement | search_top 2, home_banner 1, suggested 3 | platform |
| `reserveCpc` / `reserveCpb` | Units | EGP 2 / EGP 15 | platform |
| `minQualityScore` | 0–1 | 0.3 | platform |
| `qsWeights` | ctr/booking/rating/relevance | 0.4/0.3/0.2/0.1 | platform |
| `minDailyBudget` | Units | EGP 50 | platform |
| `pacing` | `even\|accelerated` | `even` | advertiser |
| `approvalRequired` | bool | true | platform |
| `bannedWords` | string[] | ‹list› | platform |
| `headlineMax` | int | 60 | platform |
| `invalidClickSeconds` / `maxClicksPerDevicePerDay` | int | 30 / 5 | platform |
| `freqCapPerDevicePerDay` | int | 3 | platform |
| `budgetAlertPct` | int | 80 | advertiser |
| `vatBp` | bp | 1400 | platform |
| `labelAr` / `labelEn` | string (locked) | مُموَّل / Sponsored | platform |

---

## 7. Smart layer — الطبقة الذكية

| # | What it does | Inputs | Output | Where shown | Tests |
| --- | --- | --- | --- | --- | --- |
| S1 | Churn-risk score (0–100) + reasons | recency vs personal cadence, frequency trend, spend trend, last rating, grace tier | `{score, band:'low'\|'medium'\|'high', reasons[]}` | Smart tab, campaign audience "churn > 60" | `smart.test.ts` |
| S2 | Next-best-offer | affinity (top category), tier, churn, offer catalogue with cost & expected uplift | ranked offers with expected value | member drawer, POS bridge quote | ✓ |
| S3 | Optimal send time | past opens/visits by Cairo hour, quiet hours, prior | hour 10–21 | campaign scheduling | ✓ |
| S4 | Automatic budget pacing | spent today, daily budget, hour curve | throttle 0–1, projected end-of-day spend | ads dashboard | `ads.test.ts` |
| S5 | Reward cost vs lift | treatment vs holdout revenue/visits, reward cost | incremental revenue, ROI, verdict keep/tune/stop | Smart tab | ✓ |
| S6 | Tier threshold suggestion | spend distribution | thresholds at top 40/15/4% | Tiers tab | ✓ |
| S7 | Bid suggestion | competitors' eCPM in slot | bid to win slot N | ads composer | ✓ |

Settings: `smart.churnHighAt` 60, `smart.churnMediumAt` 35, `smart.nboMaxCostPct` 15, `smart.sendTimePrior` 19 (7pm),
`smart.liftMinSample` 30, `smart.enabled` true — ≥ 6 settings, the rest inherit from the headlines above.

---

## 8. Database (`0150_loyalty_growth.sql`) and runtime

### 8.1 Storage — one document table
`public.lg_docs` (collection `lgDocs` in `src/data/types.ts`): `restaurant_id`, `kind` (settings, member, txn, tier,
card, reward, network_member, gift_card, gift_ledger, egift, corporate, campaign, send, journey, ad, audit), `key`
(the record's own id; unique per restaurant+kind), `status`, `customer_id`, `data jsonb`. `docs.ts` maps the whole
`GrowthState` to rows and back (`toDocs`/`fromDocs`) and diffs writes (`diffDocs`); `store.ts` keeps the screens
synchronous and `sync.ts` (`useGrowthSync`) hydrates from `useLive("lgDocs")` and writes through `useDb().repo`.
Offline the LocalAdapter (IndexedDB) keeps working; with Supabase configured the same rows go to `lg_docs`.
First open by a manager seeds the generic demo data (in the cloud: own ads only, as drafts).

RLS: read = members of the restaurant (ledger/sends/corporate only owner/admin/manager/accountant/cashier; ads also
platform admin); insert/update/delete = managers, cashier/waiter limited kinds; trigger `lg_docs_guard()`
(security definer, `search_path = ''`): `txn`, `gift_ledger`, `send`, `audit` are append-only; ad status changes to
approved/rejected/live only by `is_platform_admin()`; one earn per check/wallet/rule (unique index).
Functions: `lg_member_balance(rid, customer)` (authenticated), `lg_public_sponsored(placement)` (the only anon entry:
live, in-date ads — slug, creative, targeting, bids, stats; no PII), `lg_record_ad_event(ad, slug, type)` (service
role only) → `lg_ad_events(day, ad_id, slug, impressions, clicks)`.
Test: `supabase/tests/loyalty_growth_run.sh` (+ `loyalty_growth_test.sql`).

### 8.2 Marketplace feed + events
`sufra-web` shows the static list (`sponsored-config.ts`) instantly; with `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY`
it swaps in `lg_public_sponsored` (units → piastres, quality from rating/CTR); any error keeps the static list.
Impressions (once per ad per page) and clicks POST `{type, adId, slug}` to `/api/ads-event` via `sendBeacon`; when the
endpoint isn't deployed or fails it goes quiet (no-op). The endpoint accepts only those three fields, checks the slug
is a real place, rate-limits per client (salted daily hash of the address, memory only; 60/min, impression dedupe 60 s,
click dedupe 10 s), and records through `lg_record_ad_event` with `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`;
without them it answers 202 dry-run and logs what it would record.

### 8.3 Scheduled journeys
`planJourneyRun(input, now, {env, dryRun})`: per enabled journey × member → `journeyDue` → channel on → blocked →
unsubscribed → consent (marketing) → phone → frequency caps (marketing; planned sends count within the run) → quiet
hours (marketing deferred to a later run; `tier_grace` is a service notice) → channel keys. Items are `send`,
`dry_run` (+ "needs owner setup: <ENV>") or `skipped` (+ reason). Send key = `journey:<id>:<customer>:<minute>` and
`lastSentFor` stops repeats, so re-runs are idempotent. Logs carry ids only.

`api/journeys-run.ts` (hourly): needs `CRON_SECRET` (Bearer check), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; reads
settings/member/tier/send/journey docs for all restaurants; without `JOURNEYS_LIVE=1` (or with `?dry=1`) it only logs
"would send …"; live it appends `send` rows (`status: queued`, `on_conflict` ignore) for the messaging pipeline.

### 8.4 Vercel schedule (to add to the root `vercel.json` by the owner — not applied automatically)
Path target for now (no `@vercel/schedules` dependency in the repo yet), so the route checks `CRON_SECRET`:

```json
"schedules": {
  "growth-journeys": { "schedule": "7 * * * *", "timezone": "Africa/Cairo", "path": "/api/journeys-run", "requestMethod": "POST" }
}
```
When the repo adds `@vercel/schedules`, switch to a private function target (keep the name): wrap the handler in
`handleSchedule`, add `"functions": { "api/journeys-run.ts": { "experimentalTriggers": [{ "type": "schedule/v1beta" }] } }`,
replace `path`/`requestMethod` with `"function": "api/journeys-run"` and drop the secret check.

## 9. Owner setup needed

| Feature | Env |
| --- | --- |
| Apple Wallet | `APPLE_PASS_TYPE_ID`, `APPLE_TEAM_ID`, `APPLE_PASS_CERT_P12`, `APPLE_PASS_CERT_PASSWORD`, `APPLE_WWDR_CERT` |
| Google Wallet | `GOOGLE_WALLET_ISSUER_ID`, `GOOGLE_WALLET_SA_KEY` |
| WhatsApp | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` (templates approved by Meta) |
| SMS | `SMS_API_KEY`, `SMS_SENDER_ID` |
| Email | `EMAIL_API_KEY` |
| Push | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (existing) |
| QR signing | `LOYALTY_QR_SECRET` (demo uses a dev secret) |
| Ad events + journeys (server) | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; optional `ADS_EVENT_SALT` |
| Scheduled journeys | `CRON_SECRET`, `JOURNEYS_LIVE=1` to queue for real (otherwise dry run) |
| Live sponsored feed (browser) | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (public anon key) |

## 10. Counts delivered

| Headline | Capabilities | Settings |
| --- | --- | --- |
| 1 Points engine | 16 | 21 |
| 2 Tiers | 12 | 13 |
| 3 Loyalty cards | 12 | 15 |
| 4 Gifts | 12 | 14 |
| 5 In-app marketing | 12 | 16 |
| 6 Ads in Sufra | 13 | 15 |
| Smart layer | 7 | 6 |

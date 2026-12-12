# POS, Menu, Notes, Kitchen & Onboarding — الكاشير والمنيو والملاحظات والمطبخ والتجهيز

Owner's words: «نجيب مميزات ويستروس للسفرة بهوية سفرة، معمّمة لأي مطعم: منيو، كاشير، ملاحظات، أدوات، كله متكامل».

Team: POS & Menu. Follows `docs/spec/DEPTH-STANDARD.md`. Back-office (finance, cash box, custody, stores,
printing setup, recipe formulas, control panel) belongs to the Back-office team and is out of scope here.

## 0. Where it lives

| Part | Path |
| --- | --- |
| Types (restaurant profile = all settings below) | `sufra-os/src/data/posMenuTypes.ts` → `Settings.profile` |
| Presets per business type × size | `sufra-os/src/modules/onboarding/presets.ts` |
| Pure rules on the profile (tested) | `sufra-os/src/modules/onboarding/profile.ts` |
| Apply a preset (adds, never deletes) | `sufra-os/src/modules/onboarding/apply.ts` |
| Tests | `sufra-os/src/modules/onboarding/presets.test.ts`, `src/modules/pos/components/orderNote.test.ts`, existing `src/modules/pos/*.test.ts`, `src/modules/kitchen/*.test.ts`, `src/data/channels.test.ts` |
| Screens | `/setup` (wizard), `/setup/profile` (operating settings), `/setup/roles` (staff role presets, edits need `staff.manage`) — module `onboarding`, permission `settings.edit`; `/pos` (cc-pos), `/menu` (cc-menu), `/kitchen`, `/orders` |
| DB | `supabase/migrations/0115_restaurant_profile.sql` (+ `supabase/tests/restaurant_profile_test.sql`); `0117_pos_till_extras.sql` (+ `supabase/tests/pos_till_extras_test.sql`): `menu_items.open_price`, `payments.rounding/currency/fx_amount/fx_rate`, `checks.loyalty` |
| Till rules (tested) | `sufra-os/src/modules/pos/tillRules.ts` (+ `tillRules.test.ts`, `tillZ.test.ts`) |

Conventions: money is `Units` (`major(1)` = EGP 1); profile money values are plain EGP numbers (owner-friendly)
and converted with `major()` when written to rows. Every row carries `restaurantId` (org) and `branchId` where it
applies. Times are evaluated in **Africa/Cairo**. Roles: owner, admin, manager, cashier, waiter, chef, kitchen,
accountant (driver/guest touch delivery & QR only).

Shared UI states for every screen below: **empty** (EmptyState + next action), **loading** (Skeleton),
**error** (toast + retry), **offline** (LocalAdapter/IndexedDB keeps selling; queued writes sync later),
**success** (toast), **mobile 360/390px** (single column; POS uses bottom sheets), **tablet 1024px**
(POS two-pane), **desktop 1440px**, **RTL** first (logical `ps/pe/start/end`), English second, light + dark.

Status legend in the tables: **✓** built and wired · **◐** setting stored in the profile and partly wired ·
**○** specified with its default; wiring is the next step.

Open owner decisions are settings (defaults in §6), never blockers.

---

## 1. Cashier / POS — الكاشير

### 1.1 Capabilities

| # | What it does (AR / EN) | Who | Data / properties | States | Rules & edge cases | St |
| --- | --- | --- | --- | --- | --- | --- |
| C1 | كل أنواع الطلبات: صالة، تيك أواي، توصيل، تطبيقات، استلام لاحقاً، درايف ثرو / All order types | cashier, waiter | `Order{mode, channelId, tableId, guests, pager, externalRef, customerId}` | draft → open → sent → ready → served/delivered → closed \| cancelled | The visible types come from `profile.pos.orderTypes`; aggregator orders ask the app code when the channel `askCode` | ✓ |
| C2 | قنوات البيع بسعر لكل قناة / Price per channel | owner, cashier | `SalesChannelDef{priceLevel 1-3, markupPct, askCode, partnerId}`; `channelPrice()` | channel visible/hidden | Item price level 2/3 wins; otherwise base × (1+markup) rounded to 0.50; switching channel re-prices open lines | ✓ |
| C3 | تقسيم ودمج ونقل / Split, merge, transfer | cashier, waiter | `splitIntoChecks`, `mergeChecks`, `moveCheckToTable`, `moveItems` | check: open → split parts → paid | Split by items / seats / even / amount (`profile.pos.splitModes`); merge only open unpaid checks; transfer keeps kitchen status | ✓ |
| C4 | خصم بسبب وموافقة / Discounts with reasons and approval | cashier, manager | `Discount{kind pct/amount, value, reason, approvedBy}` | requested → approved \| refused | Above `approvals.maxDiscountPct` needs a manager PIN or remote approval; reasons from `profile.pos.discountReasons` | ✓ |
| C5 | إلغاء صنف بسبب / Voids with reasons | cashier, manager | `OrderItem.status='void', voidReason, voidedBy` | new → void (free) · sent → void (approval) | After kitchen send follows `approvals.voidAfterSend`; waste vs no-waste choice; reasons from profile | ✓ |
| C6 | البقشيش / Tips | cashier | `Payment.tip` | — | Only on non-cash tenders by default; presets `%` from profile; pooling none/equal/hours × role points/points with house cut % and eligible roles (`poolTips`); hours from attendance punches (`hoursFromPunches`); payout table + cash-jar amount on the shift page (`TipPoolCard`), recorded as audit `tips.payout` | ✓ |
| C7 | الخدمة / Service charge | cashier | `Check.service`, `tax.serviceRate/serviceModes` | — | Rate and modes from profile (applied to `tax` on preset apply); `minGuests`; removable by cashier only if allowed | ◐ |
| C8 | الضرايب / Taxes (VAT 14% + ETA) | system | `TaxSettings` | — | Inclusive/exclusive; returns mirror the sale's tax and channel (`returnBill`) | ✓ |
| C9 | دفع متعدد / Multi-tender & shares | cashier | `Payment{method, amount, tip, change}` | tendering → paid | Cash, card, wallet, InstaPay, pay link, gift card, credit (آجل), staff; quick cash buttons | ✓ |
| C10 | يشتغل من غير نت / Offline queue | system | LocalAdapter (IndexedDB) + sync | online ↔ offline | Sales continue offline; order numbers per device; queue drains on reconnect | ✓ |
| C11 | الوردية وإقفال اليوم X/Z لكل جهاز / Shift & day close per device | cashier, manager | `staffRequests kind=dayclose {device, day}`; Z report with per-method counts | open → counting → closed | Per-device close (`dayClose.perDevice`); required steps from profile (`dayCloseBlockers`); auto-close hour | ✓ |
| C12 | إمسك ورجّع / Hold & recall | cashier | open check list | held → recalled | Held checks show under Open checks; never-sent empty drafts are discarded and the number released | ✓ |
| C13 | مرتجع فاتورة مقفولة / Closed-bill refund | manager | `returnBill(picks, opt, reason, deliveryFee)` | paid → refunded (partial/full) | Exact refund amount, delivery fee once, approval per `approvals.refund` | ✓ |
| C14 | الآجل للزبائن / Customer credit | cashier, accountant | customer balance + `credit` tender | — | Default limit from profile; above limit needs manager | ✓ |
| C15 | وجبة وشراء الموظف / Staff meals & staff buy | cashier | `StaffPayDialog` + `staffMealCheck` | — | Discount %, free-meal value, per-shift / per-day / monthly limits (EGP, 0 = none) on top of the person's own limit; over a limit → blocked or manager approval (`staffMeals.overLimit`, audit `staffmeal.over_limit`) | ✓ |
| C16 | ملاحظة للطلب كله / Whole-order note | cashier, waiter | `Order.note` via `setTicketMeta` | — | Chips from `profile.notes.orderNotes` + free text; allergy words turn red; prints above items | ✓ |
| C17 | عملة تانية / Multi-currency display & tender | cashier | `profile.pos.multiCurrency.currencies[{code, rate}]` (rate table in settings); `Payment.currency/fxAmount/fxRate` | — | Currency chips on cash; amount needed in that currency; EGP value cut to piastres (`fxTender`); change always in EGP; Z shows each currency's amount + EGP value and expected EGP cash excludes it (`withTill`) | ✓ |
| C18 | تقريب الإجمالي / Rounding | system | `roundTotal()`; till: `roundingStepFor` + `cashRound` → `Payment.rounding` | — | Bill rounding 0 / 0.5 / 1 / 5 EGP; cash rounding per method (`roundingByMethod`, off by default) nearest/down/up (`roundingMode`); the drawer line «تقريب الكاش في الدرج» in Z and expected cash include it | ✓ |
| C19 | الولاء على الكاشير / Loyalty at POS | cashier, guest | `checks.loyalty` = `CheckLoyalty{customerId, burnPoints, burnValue, rewardId, otpVerified, committedAt}` (`pos/loyaltyTill.ts` `attachOf`/`toCheckLoyalty`; follows the bill to any device) → loyalty `posBridge` | none → attached → (redeemed) → committed on payment \| dropped on cancel → reversed on refund | Lookup by phone / card / QR (`posLookup`); shows tier, points, pending, network, rewards (`posQuote`); redeem points or an amount/percent reward as a bill discount (capped at due); OTP switch above `otpAbove`; quick-enroll on "not found"; `posCommit` at `finish()` (idempotent per check); `posReverse` with refunded share on closed-bill refund; free-item rewards are added from the menu | ✓ |

| # | Permissions | Notifications | Audit | Reports / KPIs | Smart layer |
| --- | --- | --- | --- | --- | --- |
| C1 | `pos.use` | new order → KDS + expo | order created | orders by mode/channel | start screen per business type |
| C2 | `menu.edit` for prices | — | channel edit | sales by channel, app commission | markup suggested from commission % |
| C3 | `pos.use`; transfer between waiters `orders.manage` | — | split/merge/move | avg check, covers | suggests split by seat when seats on |
| C4 | `pos.discount`; approval `orders.approve` | remote approval ring to managers (`ringSec`) | discount + approver | discounts by reason/cashier | flags cashiers above their usual rate |
| C5 | `orders.void` | ring to manager after send | void + reason + approver | voids by reason, waste value | flags repeated void-after-send |
| C6 | `pos.use` | — | tip on payment | tips per staff | — |
| C7 | `settings.tax` | — | settings change | service collected | — |
| C8 | `settings.tax` | ETA failures | e-receipt log | tax report | — |
| C9 | `pos.use` | pay-link paid → POS toast | each tender | method mix (Z) | quick cash from common notes |
| C10 | — | offline banner | sync log | unsynced count | — |
| C11 | `pos.dayclose`; reopen `orders.approve` | over/short alert to owner | close + counts | over/short per device | auto-close at configured hour |
| C12 | `pos.use` | — | — | held time | — |
| C13 | `payments.refund` | owner alert above threshold | refund + reason | refunds by reason | — |
| C14 | `customers.credit` | statement via WhatsApp (owner key) | credit sale | receivables ageing | — |
| C15 | `pos.use` | — | staff sale | staff meals cost | — |
| C16 | `pos.use` | — | — | — | learned notes join the chips |
| C17 | `pos.use` | — | rate used | foreign tenders | — |
| C18 | — | — | — | rounding total in Z | — |
| C19 | `pos.use`; setting `settings.edit` | toast with points earned | loyalty audit (`loyalty.commit`, `member.enroll`) in the loyalty store; bill discount reason "نقاط ولاء" | points issued/burned per check (Growth screens) | next-best-offer shown by reward name |

### 1.2 Settings (`profile.pos`, scope org unless noted)

| Name | Type | Default (casual, medium) |
| --- | --- | --- |
| `orderTypes.{dineIn,takeaway,delivery,aggregator,pickupLater,driveThru}` | bool ×6 | on, on, on, on, on, off |
| `tableService` | full \| counter \| none | full |
| `askGuests` | bool | on |
| `seats` / `courses` / `courseNames` | bool / bool / string[] | off / off / مقبلات، رئيسي، حلو |
| `startScreen` | menu \| tables \| channels | menu |
| `serviceCharge{rate, modes, minGuests, removable}` | % / modes / int / bool | 12 / dine_in / 0 / on |
| `tips{on, presetsPct, pooling}` | bool / %[] / enum | on / 5,10,15 / equal |
| `tips{roleShares, roles, houseCutPct}` | role → points / role[] / % | manager 2, waiter 3, cashier 2, chef 2, kitchen 1 / all / 0 |
| `discountReasons`, `voidReasons`, `refundReasons`, `compReasons` | string[] ×4 | Egyptian lists in `presets.ts` |
| `discountPresetsPct` | %[] | 5, 10, 15, 20 |
| `quickCash` | EGP[] | 50, 100, 200, 500 |
| `rounding` | 0 \| 0.5 \| 1 \| 5 | 0 |
| `roundingByMethod` | method → 0 \| 0.5 \| 1 \| 5 | {} (off; cash falls back to `rounding`) |
| `roundingMode` | nearest \| down \| up | nearest |
| `paymentMethods[{id,name,kind,on}]` | list | cash, card, wallet, InstaPay, staff on; credit & gift card off |
| `multiCurrency{on, currencies}` | bool / list | off / USD 50, EUR 54, SAR 13.3 (EGP per unit) |
| `customerCredit{on, defaultLimit}` | bool / EGP | off / 2000 |
| `staffMeals{on, discountPct, monthlyLimit, freeMealValue}` | bool / % / EGP / EGP | on / 30 / 1500 / 100 |
| `staffMeals{perShiftLimit, perDayLimit, overLimit}` | EGP / EGP / block \| manager | 0 (none) / 300 / manager |
| `splitModes` | enum[] | items, seats, even, amount |
| `holdRecall`, `offlineQueue`, `autoPrintReceipt`, `openPriceItems`, `barcode` | bool ×5 | on, on, on, off, off |
| `loyaltyAtPos` | bool | on |
| `favourites` | item ids | [] |
| `approvals{maxDiscountPct, voidAfterSend, refund, reprint, noSale, priceOverride, ringSec, onTimeout}` | % / who ×5 / s / enum | 10 / manager / manager / reason / reason / manager / 30 / owner (small: 20 + reason; chain: 5 + manager) |
| `dayClose{autoHour, blockOpen, perDevice, steps}` | hour? / bool / bool / steps | 5 / off / off (on for large & chain) / 6 steps: open bills, shifts, card batch, safe, waste, Z |
| `deviceRoles` | enum[] | main, kitchen |

**Count: 19 capabilities, 32 settings.**

---

## 2. Menu & items — المنيو والأصناف

### 2.1 Capabilities

| # | What it does (AR / EN) | Who | Data / properties | States | Rules & edge cases | St |
| --- | --- | --- | --- | --- | --- | --- |
| M1 | فئات بلون ومحطة ووقت تحضير / Categories with colour, station, prep time | owner, chef | `MenuCategory{name, color, stationId, sort}`; `PrintSetup.catPrepMin`, `posCatColors` | active/inactive | Preset adds missing categories by name only; prep time feeds the kitchen ETA | ✓ |
| M2 | مقاسات وأنواع / Variants & sizes | owner | modifier group "الحجم" (required, max 1) + `menu.sizes` | — | Size price deltas; default option preselected | ✓ |
| M3 | كومبو / Combos | owner | `MenuItem.comboOf[]` | — | Selling deducts each component's recipe; `menu.combos` toggles builder | ✓ |
| M4 | مواعيد وفترات اليوم / Schedules & day-parts | owner | `MenuItem.schedule[]`, `menu.dayParts` | on/off by time | Cairo time; outside window the POS refuses with the window label | ✓ |
| M5 | سعر وتوفر لكل فرع / Per-branch price & availability | owner, manager | `branchPrices`, branch availability (`menuBranch`) | — | Branch price beats base; hidden in branch → not on its POS | ✓ |
| M6 | خلصان (86) / Out of stock | chef, manager | `MenuItem.available`, stock info | available ↔ 86 | `menu.outOfStock` hide vs grey; short-stock "!" mark on POS tile | ✓ |
| M7 | مسببات الحساسية والسعرات / Allergens & calories | owner | `allergens[]`, `calories` | — | `menu.showAllergens/showCalories`; allergen list editable | ✓ |
| M8 | صور الأصناف / Photos | owner | `imageUrl` | — | `menu.photosOnPos` shows photo tiles | ✓ |
| M9 | مستويات السعر ١/٢/٣ / Price levels | owner | `prices[2..3]`, `menu.priceLevels` names | — | Used by channels (C2) | ✓ |
| M10 | باركود وكود / Barcode & SKU | owner, cashier | `sku`; `menu.autoSku`, `skuPrefix` | — | Scan adds the item; duplicates refused | ◐ |
| M11 | تحذير نسبة التكلفة / Food-cost warning | owner | recipe cost vs price | — | Above `costWarnPct` shows red in the menu list | ◐ |
| M12 | ترتيب وألوان فئات الكاشير / POS category order & colours | owner | `PrintSetup.posCatOrder`, `posCatColors` | — | Colour bar on each tile | ✓ |
| M13 | زيادة سعر التطبيقات / Delivery-app markup | owner | `menu.aggregatorMarkupPct` → channel `markupPct` | — | Rounded to 0.50 | ✓ |

| # | Permissions | Notifications | Audit | Reports / KPIs | Smart layer |
| --- | --- | --- | --- | --- | --- |
| M1 | `menu.edit` | — | category edit | sales by category | prep time learned from KDS |
| M2 | `menu.edit` | — | group edit | size mix | — |
| M3 | `menu.edit` | — | combo edit | combo attach rate | suggests combos from co-purchase |
| M4 | `menu.edit` | — | schedule edit | sales by day-part | — |
| M5 | `menu.edit` | — | branch price edit | branch price variance | — |
| M6 | `menu.availability` | 86 → POS + guest menu instantly | 86 toggle | 86 minutes per item | predicts run-out from stock & pace |
| M7 | `menu.edit` | — | edit | — | allergy note keyword detection |
| M8 | `menu.edit` | — | — | — | — |
| M9–M13 | `menu.edit` | — | edit | margin by channel | markup from commission |

### 2.2 Settings (`profile.menu`)

| Name | Type | Default |
| --- | --- | --- |
| `categories[{key,name,nameEn,color,station,prepMin,notes,modifiers}]` | list | per business type |
| `sizes` | string[] | صغير، وسط، كبير |
| `dayParts[{id,name,from,to}]` | list | فطار 07–12، طول اليوم 12–02 |
| `showCalories` | bool | off |
| `showAllergens` | bool | on |
| `allergens` | string[] | جلوتين، ألبان، مكسرات، بيض، سمسم، صويا، سمك، قشريات |
| `photosOnPos` | bool | on |
| `priceLevels` | [string×3] | سعر الصالة، سعر التوصيل، سعر التطبيقات |
| `aggregatorMarkupPct` | % | 15 |
| `autoSku` / `skuPrefix` | bool / string | on / "" |
| `outOfStock` | hide \| grey | grey |
| `costWarnPct` | % | 35 |
| `combos` | bool | on |

**Count: 13 capabilities, 14 settings.**

---

## 3. Notes & modifiers — الملاحظات والإضافات

### 3.1 Capabilities

| # | What it does (AR / EN) | Who | Data / properties | States | Rules & edge cases | St |
| --- | --- | --- | --- | --- | --- | --- |
| N1 | مجموعات إجبارية واختيارية / Forced & optional groups | owner | `ModifierGroup{min,max,required,multi}` | — | Required groups open the sheet automatically; a line missing them is yellow and blocks send/pay (`requiredOptions.ts`) | ✓ |
| N2 | حد أدنى وأقصى / Min / max | owner | min, max | — | Over max refused; min ≥ 1 when required | ✓ |
| N3 | فرق السعر / Price deltas | owner | `Modifier.price` (Units) | — | Templates in EGP converted with `major()` | ✓ |
| N4 | إضافات بالمخزون / Modifiers with stock | owner | modifier recipe link | — | Deducts like an ingredient | ✓ |
| N5 | قوالب إضافات / Modifier templates | owner | `notes.modifierTemplates` (13 built-in: size, sugar, milk, shots, doneness, sauce, extras, side, pizza size, crust, toppings, ice, weight) | — | Apply adds missing groups by name | ✓ |
| N6 | ملاحظات سريعة لكل فئة / Quick notes per category | cashier, waiter | `CategoryPreset.notes` + `notes.general` + learned | — | `notesFor()` merges category → general → learned, dedups, caps at `maxChips` | ✓ |
| N7 | تعلّم من الملاحظات / Learn from history | system | `useFame().notes` | — | Only when `learnFromHistory` | ✓ |
| N8 | ملاحظة حساسية بالأحمر / Allergy alerts | all | `notes.allergyKeywords` | — | `isAllergyNote()`; chip, sheet and KDS show red | ✓ |
| N9 | ملاحظة للمطبخ بس / Kitchen-only notes | cashier | prefix `notes.kitchenOnlyPrefix` | — | `receiptNote()` hides it from the guest receipt; `kitchenNote()` strips the prefix | ◐ |
| N10 | ملاحظة الطلب كله / Whole-order notes | cashier | `Order.note`, `notes.orderNotes` | — | Toggle chips + free text (240 chars) | ✓ |
| N11 | كرسي وكورس لكل صنف / Seat & course per line | waiter | `OrderItem.seat, course` | course held → fired | Only when `pos.seats`/`pos.courses`; course names from profile | ✓ |
| N12 | طباعة الملاحظات / Note printing | system | `printItemNotes`, `printOrderNotes`, `notesOnReceipt` | — | Kitchen ticket prints `* note`; receipt per setting | ◐ |
| N13 | الصنف المفتوح لازم ملاحظة / Open item requires a note | cashier | `MenuItem.openPrice`, `requireNoteForOpenItem`, `openItemProblem` | — | Item switch «سعر مفتوح» in the menu; at the till `OpenPriceDialog` asks price + note; approval per `approvals.priceOverride`; audit `pos.open_price` | ✓ |

| # | Permissions | Notifications | Audit | Reports / KPIs | Smart layer |
| --- | --- | --- | --- | --- | --- |
| N1–N5 | `menu.edit` | — | group/option edits | option attach rate, option revenue | suggests price for popular free options |
| N6–N7 | `pos.use` | — | — | top notes per item | learned chips |
| N8 | `pos.use` | KDS red banner | — | allergy orders count | keyword match |
| N9–N13 | `pos.use`; settings `settings.edit` | — | — | — | — |

### 3.2 Settings (`profile.notes`)

| Name | Type | Default |
| --- | --- | --- |
| `general` | string[] | من غير بصل، سبايسي، قليل الملح، … |
| `orderNotes` | string[] | العميل مستعجل، التقديم مع بعض، حساسية، … |
| `learnFromHistory` | bool | on |
| `maxChips` | int | 10 |
| `allergyKeywords` | string[] | حساسية، allergy، جلوتين، مكسرات، سوداني، لاكتوز |
| `printItemNotes` | bool | on |
| `printOrderNotes` | bool | on |
| `notesOnReceipt` | bool | off |
| `kitchenOnlyPrefix` | string | "!" |
| `requireNoteForOpenItem` | bool | on |
| `modifierTemplates` | list | by business type |
| category `notes` (in `menu.categories`) | string[] | by category |

**Count: 13 capabilities, 12 settings.**

---

## 4. Kitchen / KDS & orders flow — المطبخ

### 4.1 Capabilities

| # | What it does (AR / EN) | Who | Data / properties | States | Rules & edge cases | St |
| --- | --- | --- | --- | --- | --- | --- |
| K1 | محطات وتوجيه / Stations & routing | owner, chef | `KitchenStation`, `MenuCategory.stationId` | — | Category → station; preset adds missing stations | ✓ |
| K2 | شاشة المطبخ / KDS tickets | chef, kitchen | `buildTickets()` | new → preparing → ready → served | Bump per item or ticket (`kitchen.bump`) | ✓ |
| K3 | ألوان التأخير / Ageing colours | kitchen | `amberMin`, `redMin` | — | Timer from the oldest still-cooking line (`firedAt`) | ✓ |
| K4 | أصناف مضافة بعدين / Added lines timer | kitchen | `firstFiredAt` | — | Added lines show their own timer and sort | ✓ |
| K5 | شاشة التجميع / Expo with section progress | expo | `sectionOf` | — | "X من Y جاهز" chips per printer section | ✓ |
| K6 | وقت متوقع / Kitchen ETA | cashier | `orderBase` + per-category prep | — | `kitchenEstimate()` uses category prep minutes | ✓ |
| K7 | ملاحظات بالأحمر / Allergy highlighting | kitchen | `isAllergy` | — | Item and order notes | ✓ |
| K8 | كورسات / Fire courses | waiter, kitchen | `OrderItem.course` | held → fired | `fireCourses` auto/manual | ◐ |
| K9 | استرجاع / Recall bumped tickets | kitchen | `lastBumped` | ready → preparing | Within `recallMin` | ✓ |
| K10 | مراجعة المتأخر / Late review | manager | review queue | — | After `reviewMin` | ✓ |
| K11 | شاشة الاستلام / Pickup board | guest | ready orders | — | `pickupBoard` | ✓ |
| K12 | لوحة الطلبات / Orders board | manager | `/orders` | — | Filters by mode/channel/status | ✓ |
| K13 | إلغاء الطلب الفاضي / Discard never-sent bills | cashier | `discardTicket` + `releaseOrderNumber` | draft → deleted | DB policy only allows deleting unsent orders (0115) | ✓ |

| # | Permissions | Notifications | Audit | Reports / KPIs | Smart layer |
| --- | --- | --- | --- | --- | --- |
| K1 | `settings.edit` | — | edit | load per station | — |
| K2–K5 | `kitchen.view`, `kitchen.bump` | sound on new (`kitchen.sound`) | bump | avg ticket time, prep stats | prep time learning |
| K6 | — | — | — | promised vs actual | ETA learned per category |
| K7–K11 | `kitchen.bump` | — | recall | recalls, late tickets | — |
| K12 | `orders.view` | — | — | orders per hour | — |
| K13 | `pos.use` | — | delete | discarded drafts | — |

### 4.2 Settings (`profile.kitchen` + `PrintSetup`)

| Name | Type | Default |
| --- | --- | --- |
| `mode` | kds \| printers \| both | kds |
| `stations` | list | per type (e.g. grill: شواية، قلاية، تجهيز، مشروبات) |
| `amberMin` / `redMin` | min | 10 / 20 |
| `sound` | bool | on |
| `bump` | item \| ticket | item |
| `expo` | bool | on |
| `recallMin` | min | 30 |
| `autoReady` | bool | off |
| `reviewMin` | min | 0 (off) |
| `pickupBoard` | bool | off (type presets may turn it on) |
| `fireCourses` | auto \| manual | auto |
| `sort` | entry \| category | category |
| `PrintSetup.catPrepMin` | per category min | from category preset |

**Count: 13 capabilities, 14 settings.**

---

## 5. Onboarding presets — التجهيز بقالب

### 5.1 Capabilities

| # | What it does (AR / EN) | Who | Data / properties | States | Rules & edge cases | St |
| --- | --- | --- | --- | --- | --- | --- |
| O1 | ٩ أنواع مطاعم / 9 business types | owner | `BusinessType` | — | café, casual, grill, pizza, fine, cloud, juice, bakery, chain | ✓ |
| O2 | ٤ أحجام / 4 size tiers | owner | `SizeTier` | — | small loosens approvals; large/chain closes per device; chain tightens | ✓ |
| O3 | معاينة قبل التطبيق / Preview plan | owner | `planApply()` → summary | — | Shows what is new vs already present (by name) | ✓ |
| O4 | تطبيق آمن / Safe apply (adds only) | owner | `applyPlan()` | not applied → applied (`appliedAt`) | Never deletes or renames; HoldToConfirm | ✓ |
| O5 | قنوات بيع جاهزة / Sales channels | owner | `channelsFor()` | — | Existing channels kept; hidden if the type has no such order type | ✓ |
| O6 | أدوار حسب الحجم / Role presets | owner | `rolesFor(size, type)` | — | Small: owner + cashier/chef; chain: area manager etc.; `/setup/roles` applies them to staff (`roleChanges` skips owner, yourself, inactive; audit `staff.role_preset`) | ✓ |
| O7 | إعدادات تشغيل قابلة للتعديل / Editable operating settings | owner, admin | `/setup/profile` | dirty → saved | Writes `profile` and mirrors legacy fields (tips, discount limit, kitchen colours) | ✓ |
| O8 | رجوع لافتراضي القالب / Reset to template | owner | `buildPreset()` | — | Local until saved | ✓ |
| O9 | قالب الفاتورة / Receipt preset | owner | `ReceiptPreset` → `invoice` | — | Paper 58/80, logo, QR, waiter | ✓ |
| O10 | دليل حسابات مبدئي / Chart template pick | owner | `chartTemplate` → `onboarding/chartTemplate.ts` | — | Base = back-office `EGYPT_RESTAURANT_COA`; café adds 1143/4105/5104, multi-currency adds 1105; checked with `validateChart`, saved through back-office `saveDoc` as `boDocs kind=account` on apply; never edits the base | ✓ |
| O11 | سجل التطبيق / Audit of apply | owner | audit `profile.apply`, `profile.update` | — | Type, size, counts | ✓ |
| O12 | ملف افتراضي آمن / Safe default when empty | system | `profileOf()` | — | Missing/old profile merged over `DEFAULT_PROFILE` | ✓ |

| # | Permissions | Notifications | Audit | Reports / KPIs | Smart layer |
| --- | --- | --- | --- | --- | --- |
| O1–O9 | `settings.edit` | toast | `profile.apply` / `profile.update` | setup completeness | preset per type; learned notes later |
| O10–O12 | `settings.edit` | — | — | — | — |

### 5.2 Settings (top-level `RestaurantProfile`)

| Name | Type | Default |
| --- | --- | --- |
| `businessType` | enum (9) | casual |
| `size` | enum (4) | medium |
| `appliedAt` | ISO \| null | null |
| `roles` | `RolePreset[]` | by size |
| `receipt.paper` | 58 \| 80 | 80 |
| `receipt.showLogo` / `showQr` | bool | on / on |
| `receipt.itemNotes` / `modifiers` / `waiter` | bool | off / on / on (off when not full service) |
| `receipt.footer` | string | "شكراً لزيارتكم" |
| `chartTemplate` | eg-restaurant \| eg-cafe \| none | eg-restaurant (type presets may pick eg-cafe) |
| `version` | 1 | 1 |

**Count: 12 capabilities, 12 settings.**

---

## 6. Owner decisions made into settings

| Question | Setting | Default |
| --- | --- | --- |
| Who approves discounts above the limit? | `approvals.maxDiscountPct` + remote ring | 10%, manager, ring 60 s then owner |
| Close the day per device or per branch? | `dayClose.perDevice` | per branch (per device for large/chain) |
| Show notes on the guest receipt? | `notes.notesOnReceipt` | off |
| Delivery app pricing | `menu.aggregatorMarkupPct` / channel price level | 15% markup |
| Tip pooling | `tips.pooling` | none |

## 7. Not in this team's scope / next

- Printing hardware setup, cash box, safe, custody, finance postings, stores, recipe formulas and the
  control panel → Back-office team.
- Daily prep labels, per-user permission overrides, staff advances, partners/gift cards/online inbox
  (Westeros post-port features) → left for their owning teams.
- Ledger postings for till cash rounding (account 4203) and foreign-currency cash (1105) → Back-office/finance team: the
  data is on `payments` and in the Z (`till`), the journal lines are theirs.

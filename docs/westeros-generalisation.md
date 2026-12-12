# Westeros → Sufra: feature inventory and generalisation

Scope: cashier/POS, menu & items, notes/modifiers, kitchen/KDS & order flow, and onboarding presets
(POS & Menu team). Finance, cash box, custody, stores, printing setup, recipe formulas and the control panel
belong to the Back-office team and are only listed here when they touch the POS.

Westeros (`/home/user/qadadamo-code/westeros-eg/westeros-os`) was used **read-only**: a local
`git fetch` of `origin/claude/project-thread-erj3kt` into that clone, nothing modified, committed or pushed,
and no Westeros database touched. No Westeros menu items, recipe data or manufacturing screens were copied.

Spec for what Sufra now does: `docs/spec/pos-menu.md`.

## 1. Inventory diff — counts

| Measure | Count |
| --- | --- |
| Sufra's port base = Westeros local `HEAD` (ccff81a) | 1 base |
| Westeros commits newer than the port (`HEAD..origin/claude/project-thread-erj3kt`) | 129 |
| Files changed upstream in this team's scope (pos, kitchen, orders, cc/menu, cc/pos, cc/callcenter, cc/constants, data/channels) | 45 (38 modified, 7 added; +1262 / −315 lines) |
| … brought into Sufra by 3-way merge (clean) | 29 |
| … brought in by hand-resolving conflicts (Westeros side, names scrubbed) | 5 (MenuPanel, ShiftPage, ZReportView, StaffPayDialog, OpsConstants cat prep/colours) |
| … brought in partly (generic hunks only) | 1 (Register.tsx) |
| … new files copied (pure logic + tests) | 5 (requiredOptions ±test, methodCount ±test, returnBill.test) |
| … left out (other team's domain or Westeros-specific) | 7 (PaymentDialog, DeliveryBoard, daily-prep labels ×5) |
| Paths that exist only in Westeros and stay out | 5 (`data/westeros`, `cc/menu/BonbellImport.tsx`, `cc/mfg`, `production`, `showcase`) |
| Paths that exist only in Sufra in this scope | 10 (`cc/menu/scan/*` AI menu import) + `modules/onboarding/*` (new) |
| Westeros-specific behaviours turned into settings / templates | 16 (table §3) |

## 2. Per feature

Legend — **Present**: in Sufra before this work · **Identical**: same behaviour as Westeros latest ·
**Dropped**: lost or simplified in the original port · **Now**: state after this work.

| Feature | Present | Identical | Dropped | Westeros-specific? | Now |
| --- | --- | --- | --- | --- | --- |
| Order types & sales channels | yes | no (no markup / app code) | markup %, ask app code, partner link | default "طلبات" channel | merged; channel set built from the restaurant profile (`channelsFor`) |
| Price per channel | levels only | no | `priced()`, `channelPrice()` | — | merged |
| Required options (yellow lines, block send/pay) | no | — | whole feature | — | merged (`requiredOptions.ts` + tests) |
| Quick notes | learned only | yes | — | Westeros notes vocabulary | preset per category + general + learned (`notesFor`) |
| Whole-order note | data only | — | no UI | — | new chip + dialog on the Register header |
| Seat / course per line | removed in Westeros | — | — | removed for one restaurant | profile toggles `pos.seats`, `pos.courses`, course names |
| Void / discount reasons | hard-coded lists | yes | — | Westeros wording | profile lists, editable (`reasonsOf`, `profileReasons`) |
| Discount approval limit | setting | yes | — | — | profile + size tier (small 20%, chain 5%) |
| Split / merge / transfer / hold | yes | yes | — | — | unchanged |
| Closed-bill refund | yes | no | exact refund, delivery-fee once, mirrors sale tax/channel | — | merged (`returnBill.test.ts`) |
| Discard never-sent bills + release number | no | — | whole feature | — | merged + DB delete policies for unsent rows (0115) |
| Day close per device | per branch | no | per-device close, saved device code | — | merged; profile `dayClose.perDevice` (on for large/chain) |
| Z report method counts | no | — | per-method counts | — | merged (`methodCount.ts`) |
| Shift count dialog | simple | no | per-method counting | staff advance button | merged without staff advance |
| Menu tiles | plain | no | category colour bar, short-stock mark, photo tiles | — | merged; colours editable in constants |
| Category prep minutes → ETA | no | — | per-category prep | — | merged (`autoTime.orderBase`, `catPrepMin`) |
| KDS timers | ticket age | no | oldest still-cooking line, added-line timer | — | merged |
| Expo section progress | no | — | "X من Y جاهز" chips | — | merged |
| Daily prep labels | no | — | labels screen | needs production module | left out (Back-office / production) |
| Call-center required options | no | — | required groups | — | merged |
| Ticket panel polish | partial | no | swipe delete, bigger +/−, incomplete marks | — | merged |
| Closed checks sort/filter | no | — | sort & filter | — | merged |
| Bonbell import | yes | yes | — | Bonbell is one vendor | kept as one importer behind the generic AI menu import |
| Burger / meat types in lists | yes | yes | — | Westeros manufacturing | left untouched (manufacturing = Back-office); not used by POS presets |
| Per-user permission overrides | no | — | yes upstream | — | left out (users/security team) |
| Partners, gift cards, online inbox, dispatch hand-off | partial | — | upstream additions | — | left out (marketing / logistics teams) |
| Onboarding presets | no | — | — | Westeros is a single restaurant | new: 9 types × 4 sizes |

## 3. Westeros-specific → setting / template

| Westeros customisation | Generalised as | Default |
| --- | --- | --- |
| One fixed order-type mix | `pos.orderTypes` ×6 | by business type |
| Table service style | `pos.tableService` full/counter/none | by type |
| Seat & course removed | `pos.seats`, `pos.courses`, `courseNames` | off (on for fine dining) |
| Hard-coded void / discount reasons | `pos.voidReasons`, `discountReasons`, `refundReasons`, `compReasons` | Egyptian lists |
| Fixed discount limit | `approvals.maxDiscountPct` + size tier | 10% |
| Who approves void/refund/reprint/no-sale/price | `approvals.*` none/reason/manager | manager/manager/reason/reason/manager |
| Learned-only quick notes | category notes + `notes.general` + `learnFromHistory` | per category |
| Westeros category list | `menu.categories` per type | café, casual, grill, pizza, fine, cloud, juice, bakery, chain |
| Westeros station names | `kitchen.stations` per type | e.g. hot / cold / bar / pastry |
| Westeros option groups (sauces, sides…) | 13 modifier templates | per type |
| Service charge rate & modes | `pos.serviceCharge` | 12%, dine-in |
| Tips on/off | `pos.tips` (+ presets, pooling) | on, 5/10/15, equal |
| Payment methods | `pos.paymentMethods` | cash, card, wallet, InstaPay, staff |
| Day-close steps | `pos.dayClose.steps` (required flags) | 6 steps |
| Default "طلبات" aggregator channel | generic aggregator channel + `menu.aggregatorMarkupPct` | 15% |
| Receipt look | `receipt` preset → invoice settings | 80 mm, logo, QR |

Branches, staff structure and fixed account codes are outside this team's scope: role presets per size are
in `rolesFor()` and the chart-of-accounts choice is stored as `profile.chartTemplate` for the Back-office team.

# Logistics — الشحن والتوصيل (spec)

Sufra OS · 2026-12-12 · code: `sufra-os/src/modules/logistics` · types: `src/data/logisticsTypes.ts` · seed: `src/data/logisticsSeed.ts` · DB: `supabase/migrations/0118_logistics.sql` (RLS) + `supabase/tests/logistics_test.sql`.

## 0. Conventions used below

- **Std UI states**: empty (EmptyState with a next action), loading (PageFallback / skeleton), error (toast tone error, retry), offline (local repo queues writes, banner), success (toast), mobile 360–390px (cards instead of tables, bottom sheets), tablet, desktop, RTL first + EN.
- **Permission** `logistics.view` gates the module (owner/admin/manager automatic; accountant, carrier, platform_admin explicit). What a role *sees* is by perspective: restaurant (own tenant + received), supplier (own), carrier (only its own shipments — enforced by RLS), platform (all).
- **Audit**: `db.audit(action, "lgxDocs", id, before/after)`; actor = staff + device from the session.
- **Money** in Units (1 EGP = 100000), percentages in basis points; times Africa/Cairo.
- **Partners seam** (onboarding, KYC, tiers, dispute desk): `src/modules/logistics/partnersBridge.ts` → `src/modules/partners/api.ts` (standing, tier priority, penalty ledger, escrow release on POD).
- **Owner decisions** are settings with defaults (tables per headline).

## 1 · Carriers — شركات الشحن: المناطق والعربيات والأسعار

Shipping companies (national express, last-mile, cold chain, trucking) listed in one directory with coverage, vehicles and a price card. Onboarding/KYC/tiers belong to Partners (hooks only).

### Capabilities (10)

| # | Capability | What it does (AR / EN) | Who | Data / properties | States | Settings | Rules & edge cases | Permissions | Notifications | Audit | Reports / KPIs | UI states | Smart layer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Carrier directory | دليل شركات الشحن بالحالة والتقييم والتغطية / Directory of carriers with standing, rating and coverage | owner, manager, supplier, platform | lgx_docs kind=carrier: id, code, name, status, data(CarrierData: kind, legalName, phones, rating, vehicles[], coverage[], priceCard, services[], docs[], memberIds) | applied → under_review → probation → active ⇄ suspended → rejected (Partners/platform only) | carriers.maxQuotes | Suspended / not-onboarded carriers hidden from quotes; directory readable by any signed-in user (RLS) | logistics.view | — | logistics.carrier.save | Count by kind / standing; KPIs on CarriersPage | Table desktop, cards ≤ md, filter by kind, empty state 'no carriers in this area' | Grade A–D from the scorecard next to each name |
| 2 | Coverage matrix (zones) | مناطق التغطية لكل شركة: محافظات وأحياء / Coverage per carrier by governorate and district | carrier office, platform | zone rows (22: Cairo, Giza, Alexandria, Delta) + CarrierData.coverage[{from,to,days,leadHours}] | zone active/inactive | carriers.priceCardReviewDays | Most specific lane wins (district > governorate > Delta region 0.5); a point outside every zone = no quote | logistics.view | — | logistics.carrier.save | Lanes per carrier; uncovered demand | Matrix grid; mobile → list per origin | Suggests missing lanes from rejected-for-coverage quote requests |
| 3 | Vehicle classes | أنواع العربيات وسعتها (موتوسيكل لحد تريلا مبردة) / Vehicle classes with kg / m³ / chilled capacity | carrier office, platform | VehicleType: bike, car, van, chilled_van, box_truck_3t, chilled_truck_3t, truck_8t, trailer; count, kg, m3, chilled | — | trucks.* | Load over capacity → blocked 'overweight'; chilled load needs chilled vehicle | logistics.view | — | logistics.carrier.save | Fleet size per class | Std (see §0) | Smallest fitting class suggested at booking |
| 4 | Price card | كارت الأسعار: سعر الخط + الكيلو + الكيلو جرام + المحطات / Price card: lane base + per km + per kg + per drop + minimum | carrier office, supplier, platform | PriceCard {lanes[{from,to,base}], perKm, perKg, perDrop, minimum, vehicleBase{}} in Units | draft → published with the carrier's terms | carriers.volumetricDivisor, carriers.priceCardReviewDays | Chargeable kg = max(actual, m³×1e6/divisor); rounding to whole piasters; never below minimum | logistics.view | — | logistics.carrier.save | Avg price per km per lane | Editable table; preview a sample quote | Flags lanes priced > 25% above the platform median |
| 5 | Surcharges | رسوم إضافية: تبريد، ليل، جمعة، وقود، دور، انتظار / Surcharges: chilled, night, Friday, fuel, floors, waiting | carrier, supplier | SurchargeKey[] in bp or Units on PriceCard | — | carriers.fuelIndexBp, carriers.fuelIndexBp | Night window in Africa/Cairo; Friday surcharge by Cairo weekday; surcharges stack, then minimum | logistics.view | — | — | Surcharge share of freight | Std (see §0) | Explains each line in the quote breakdown |
| 6 | Quote comparison | مقارنة عروض الشركات للشحنة / Compare carrier quotes for a shipment | supplier, owner, manager | Quote {carrierId, total, lines[], vehicle, etaAt, blocked?} | draft shipment only | carriers.maxQuotes, carriers.insureAbove | Ranked by price, on-time %, rating + Partners tier bonus; blocked quotes shown greyed with reason | logistics.view | — | — | Win rate per carrier | Cards with price breakdown; mobile stacked | Recommends best value (price × reliability) |
| 7 | Service levels | مستوى الخدمة: ساعتين، نفس اليوم، تاني يوم، مجدول / Service levels: 2h express, same day, next day, scheduled | supplier | ServiceLevel on shipment + carrier services[] | — | carriers.weightSpeed | Express only where carrier offers it and lead time fits | logistics.view | — | — | Mix by service | Std (see §0) | Downgrades to same-day when express impossible |
| 8 | Insurance & declared value | تأمين على البضاعة حسب القيمة المعلنة / Cargo insurance by declared value | supplier | insureValue, insurance line | — | carriers.insureAbove, carriers.requireInsurance | Auto above threshold; liability capped by terms | logistics.view | — | — | Insured value | Std (see §0) | Suggests insurance for high-value loads |
| 9 | Scorecard & auto-suspend | تقييم أداء الشركة وإيقاف تلقائي / Carrier scorecard and auto-suspend | platform, owner | Scorecard {shipments, onTimePct, damagePct, failPct, disputesLost, grade} | active → suspended (auto) → active (reinstate) | carriers.suspendOnTimePct, carriers.suspendMinShipments | Auto-suspend only after min shipments in window; handed to Partners requestSuspension when registered | platform (suspend/reinstate) | In-app to carrier + WhatsApp template lgx_suspended | logistics.suspend / reinstate (reason, auto) | Grade distribution; suspensions | HoldToConfirm for suspend | Weekly early warning before thresholds hit |
| 10 | Carrier docs expiry | أوراق الشركة وتواريخ انتهائها / Carrier documents and expiry | platform, carrier office | docs[{kind, number, expiresAt}] | valid → expiring → expired | carriers.requireInsurance | Expired licence/insurance → no quotes (via Partners standing) | logistics.view | Reminder N days before | logistics.carrier.save | Docs expiring | Std (see §0) | Reminders cascade 30/7/1 days |

### Settings (15)

| Key | Setting (AR / EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `carriers.volumetricDivisor` | قاسم الوزن الحجمي / Volumetric divisor | number | 5000 | platform |
| `carriers.maxQuotes` | أقصى عدد عروض تظهر / Max quotes shown | number | 6 | org |
| `carriers.weightPrice` | وزن السعر في الترتيب / Ranking weight: price | number | 40 | platform |
| `carriers.weightSpeed` | وزن السرعة في الترتيب / Ranking weight: speed | number | 25 | platform |
| `carriers.weightOnTime` | وزن الالتزام بالمواعيد / Ranking weight: on-time | number | 20 | platform |
| `carriers.weightRating` | وزن التقييم / Ranking weight: rating | number | 15 | platform |
| `carriers.requireInsurance` | التأمين على البضاعة إجباري للشحنات فوق الحد / Insurance required above the threshold | bool | true | platform |
| `carriers.insureAbove` | حد التأمين الإجباري / Mandatory insurance above | money | 200000000000000 EGP | platform |
| `carriers.priceCardReviewDays` | مراجعة كارت الأسعار كل / Review price cards every | number | 90 days | platform |
| `carriers.fuelIndexBp` | مؤشر الوقود على كل الأسعار / Fuel index on all prices | bp | 0% | platform |
| `carriers.suspendOnTimePct` | إيقاف تلقائي لو الالتزام أقل من / Auto-suspend if on-time below | number | 80 % | platform |
| `carriers.suspendDamageBp` | إيقاف تلقائي لو نسبة التلف أعلى من / Auto-suspend if damage rate above | bp | 3% | platform |
| `carriers.suspendMinRating` | إيقاف تلقائي لو التقييم أقل من / Auto-suspend if rating below | number | 3.5 | platform |
| `carriers.suspendMinShipments` | أقل عدد شحنات قبل الحكم / Min shipments before judging | number | 10 | platform |
| `carriers.scoreDays` | فترة كارت الأداء / Scorecard period | number | 30 days | platform |

## 2 · Riders — طيارين للطلبات الصغيرة وتوصيل العملاء

Independent drivers and delivery companies' riders for small B2B drops and restaurant customer orders; phone-first driver app.

### Capabilities (10)

| # | Capability | What it does (AR / EN) | Who | Data / properties | States | Settings | Rules & edge cases | Permissions | Notifications | Audit | Reports / KPIs | UI states | Smart layer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Rider roster | قائمة الطيارين لكل شركة / Riders per carrier | carrier office | CarrierData.drivers[{id,name,phone,plate,memberId,vehicle}] | active / off / suspended (Partners) | riders.batchMax | Suspended riders (Partners driverStanding) cannot be assigned | logistics.view | — | logistics.carrier.save | Active riders | Std (see §0) | Suggests nearest free rider |
| 2 | Driver app job list | تطبيق السواق: مشاويري / Driver app: my jobs | carrier driver (PIN 3400), carrier office | shipments where driver.memberId = me; office sees all its carrier's | assigned → at_pickup → picked_up → in_transit → at_dropoff → delivered | riders.gpsSec | Offline: actions queue locally (repo) and sync | logistics.view | — | each move: logistics.move | Jobs per rider per day | 390px first; big tap targets; dark | Next job auto-opened |
| 3 | Assign rider | تعيين سواق للشحنة / Assign a rider to a shipment | carrier office, supplier (own fleet) | ShipmentData.driver | booked → assigned | riders.batchMax | Blocked when rider suspended (driver_suspended) or over max active jobs | logistics.view | Restaurant: rider + plate | logistics.assign | Assignment latency | Std (see §0) | Auto-assign by distance + load |
| 4 | Live GPS | موقع السواق لايف / Live rider GPS | driver (sends), restaurant, supplier (view) | trail[{lat,lng,at}] capped | while on road | riders.gpsSec, pod.trailDays | Throttled; ETA recomputed; no GPS for N min → alert | logistics.view | ETA change > threshold → WhatsApp to restaurant | — | GPS gaps | Map pins | Smooths ETA by speed |
| 5 | Pickup check | مراجعة الاستلام من المورد / Pickup check at supplier | driver | pickupCheck {qty per item, tempC, waitedMin} | at_pickup → picked_up | pod.chilledReadings | Chilled loads need a temperature; waiting minutes feed waiting charges | logistics.view | Supplier notified on pickup | logistics.pickup | Pickup discrepancies | Std (see §0) | Prefills quantities |
| 6 | Issue report | بلاغ مشكلة من الطريق / Report an on-road issue | driver | issues[{kind,note,at,lat,lng}] | any active state | — | Issue doesn't change state; fail is separate | logistics.view | Supplier + restaurant in-app | logistics.issue | Issues per route | Std (see §0) | Common issue chips |
| 7 | Failed delivery | فشل التسليم بسبب / Fail with reason | driver, office | failReason: closed / refused / no_answer / wrong_address / damaged / other | at_dropoff/in_transit → failed → returning → returned | pod.requirePhoto | Restaurant no-show charged per terms; return leg billed | logistics.view | Restaurant + supplier | logistics.fail | Fail rate by reason | Std (see §0) | Suggests re-delivery slot |
| 8 | Customer-order riders | طيارين لطلبات عملاء المطعم / Riders for restaurant customer orders | restaurant dispatcher | shipment sourceType=customer_order | booked → … → delivered | cust.* | Only customer_delivery / independent carriers | logistics.view | Customer tracking link | logistics.book | Partner-fleet deliveries | Inside delivery AssignDialog | Cheapest in-time partner first |
| 9 | Rider earnings view | أرباح السواق / Rider earnings | driver, carrier office | entries by carrier | — | wallet.* | Rider sees own jobs only | logistics.view | — | — | Earnings per day | Std (see §0) | — |
| 10 | Rider rating | تقييم السواق بعد التسليم / Rider rating after delivery | restaurant | pod rating 1–5 | after delivered | riders.handoverMin | One rating per shipment | logistics.view | — | logistics.rate | Avg rating | Std (see §0) | Low rating → coaching flag |

### Settings (10)

| Key | Setting (AR / EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `riders.maxKg` | أقصى وزن لطلب الطيار / Max weight for a rider order | number | 25 kg | platform |
| `riders.maxValue` | أقصى قيمة بضاعة مع طيار / Max goods value with a rider | money | 50000000000000 EGP | platform |
| `riders.maxKm` | أقصى مسافة للطيار / Max rider distance | number | 15 km | platform |
| `riders.bikeBelowKg` | موتوسيكل بس لو الوزن أقل من / Motorbike only below | number | 10 kg | platform |
| `riders.allowCar` | مسموح بعربية ملاكي / Cars allowed | bool | true | platform |
| `riders.batchMax` | أقصى طلبات مع الطيار في رحلة / Max orders per rider trip | number | 3 | org |
| `riders.handoverMin` | وقت التسليم عند الباب / Hand-over time at the door | number | 5 min | platform |
| `riders.gpsSec` | إرسال الموقع كل / Send GPS every | number | 15 s | platform |
| `riders.requireOtp` | كود التسليم إجباري للطلبات الصغيرة / Delivery code required on small orders | bool | false | org |
| `riders.offerRadiusKm` | عرض الطلب على الطيارين في نطاق / Offer to riders within | number | 5 km | platform |

## 3 · Trucks — نقل وعربيات من المورد أو شركة الشحن

FTL/LTL trucks, reefers and the supplier's own fleet.

### Capabilities (10)

| # | Capability | What it does (AR / EN) | Who | Data / properties | States | Settings | Rules & edge cases | Permissions | Notifications | Audit | Reports / KPIs | UI states | Smart layer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Supplier own fleet | أسطول المورد نفسه / Supplier's own fleet | supplier | carrier row kind=supplier_fleet, ownerSupplierId | active | mode.allowSelf | Not in the public directory; never quoted to others | logistics.view | — | logistics.carrier.save | Self-delivered share | Std (see §0) | Uses own fleet when it fits |
| 2 | Vehicle fit | اختيار العربية المناسبة للحمولة / Vehicle fit for the load | supplier | load {kg, m3, chilledM3} | — | trucks.minKg | Smallest fitting class; chilled share needs chilled | logistics.view | — | — | Fill rate | Std (see §0) | Explains why bigger class |
| 3 | Cold chain | سلسلة التبريد وقراءات الحرارة / Cold chain and temperature readings | driver, restaurant | temps[{at,c,by}] | — | pod.tempEveryMin, pod.chilledReadings | Above max → alert + temperature liability per terms | logistics.view | Warm alert to supplier + restaurant | logistics.temp | Breaks per carrier | SVG chart | Predicts breach from trend |
| 4 | Load / unload time | وقت التحميل والتنزيل / Load/unload time | driver | waits {pickupMin, dropoffMin} | — | trucks.loadMinPerTon | Free minutes then per-minute waiting | logistics.view | — | — | Avg dwell | Std (see §0) | — |
| 5 | Floors & porterage | تطليع للأدوار / Floors / porterage | supplier | dropoff.floor | — | trucks.helperFee | Per floor above ground without lift | logistics.view | — | — | — | Std (see §0) | — |
| 6 | Weight limits | حدود الوزن / Weight limits | system | vehicle kg | — | trucks.minKg | Over → blocked overweight | logistics.view | — | — | — | Std (see §0) | — |
| 7 | Consolidation | تجميع شحنات في عربية واحدة / Consolidation | supplier | consolidate(): loads[] | — | dispatch.* | Dry prefers dry; dry may ride in chilled spare room | logistics.view | — | — | Trucks saved | Std (see §0) | Auto-merge suggestion |
| 8 | Truck by the trip | نقل بالنقلة / Trip-priced trucking | supplier | vehicleBase | — | trucks.dayHire | Trip base + km | logistics.view | — | — | — | Std (see §0) | — |
| 9 | Driver documents | رخص السواقين / Driver licences | carrier office | drivers[].licence | valid/expired | trucks.maxDrivingHours | Expired → Partners standing | logistics.view | Reminder | — | — | Std (see §0) | — |
| 10 | Return of crates | رجوع الصناديق والبالتات / Returnable crates/pallets | driver | returns on shipment | — | trucks.requireLoadPhoto | Count recorded at POD | logistics.view | — | logistics.pod | Crates outstanding | Std (see §0) | — |

### Settings (10)

| Key | Setting (AR / EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `trucks.minKg` | نقل من وزن / Truck from weight | number | 500 kg | platform |
| `trucks.allowSupplierTrucks` | المورد يقدر يستخدم عربياته / Suppliers may use their own trucks | bool | true | platform |
| `trucks.loadMinPerTon` | وقت التحميل لكل طن / Loading time per ton | number | 20 min | platform |
| `trucks.maxDrops` | أقصى نقط تسليم في الرحلة / Max drops per trip | number | 8 | org |
| `trucks.requireLoadPhoto` | صورة التحميل إجبارية / Loading photo required | bool | true | platform |
| `trucks.helperFee` | أجرة العتال / Helper (loader) fee | money | 1500000000000 EGP | platform |
| `trucks.dayHire` | تأجير باليوم متاح / Day hire available | bool | true | platform |
| `trucks.tollsPassThrough` | الكارتة على العميل / Tolls passed through | bool | true | platform |
| `trucks.nightAllowed` | نقل بالليل جوه المدن / Night trucking inside cities | bool | false | platform |
| `trucks.maxDrivingHours` | أقصى ساعات سواقة في اليوم / Max driving hours a day | number | 10 h | platform |

## 4 · The supplier picks the delivery mode — المورد يختار طريقة التوصيل

Per order: self delivery, a partner carrier (quotes), or restaurant pickup.

### Capabilities (10)

| # | Capability | What it does (AR / EN) | Who | Data / properties | States | Settings | Rules & edge cases | Permissions | Notifications | Audit | Reports / KPIs | UI states | Smart layer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Self delivery | توصيل بنفسي / Self delivery | supplier | ShipmentData.mode | draft → booked | mode.* | Needs a fitting own-fleet vehicle + driver | logistics.view | Restaurant: driver/plate | logistics.book | Self share | Std (see §0) | Default when fleet fits |
| 2 | Partner carrier | شركة شحن من شركاء سفرة / Partner carrier | supplier | ShipmentData.mode | draft → booked | mode.* | Quotes from active carriers only | logistics.view | Restaurant: carrier | logistics.book | Carrier share | Std (see §0) | Best-value pick |
| 3 | Restaurant pickup | المطعم يستلم بنفسه / Restaurant pickup | supplier | ShipmentData.mode | draft → booked | mode.* | Only if restaurant allows pickup | logistics.view | Restaurant: ready at | logistics.book | Pickup share | Std (see §0) | — |
| 4 | Who pays freight | مين يدفع الشحن / Who pays freight | supplier | ShipmentData.mode | draft → booked | mode.* | payer supplier\|restaurant\|split | logistics.view | — | logistics.book | Freight by payer | Std (see §0) | — |
| 5 | Cash on delivery | الدفع عند الاستلام / Cash on delivery | supplier | ShipmentData.mode | draft → booked | mode.* | COD only with carriers supporting it | logistics.view | — | logistics.book | COD volume | Std (see §0) | — |
| 6 | Delivery windows | مواعيد التسليم / Delivery windows | supplier | ShipmentData.mode | draft → booked | mode.* | Window from restaurant's receiving hours per branch | logistics.view | — | logistics.book | Window hit rate | Std (see §0) | Proposes earliest feasible |
| 7 | From a marketplace order | شحنة من طلب السوق / From a marketplace order | supplier | ShipmentData.mode | draft → booked | mode.* | createShipmentFromSource idempotent per (source, branch) | logistics.view | — | logistics.book | Auto-created | Std (see §0) | — |
| 8 | Manual shipment | شحنة يدوي / Manual shipment | supplier | ShipmentData.mode | draft → booked | mode.* | Free-form items | logistics.view | — | logistics.book | — | Std (see §0) | — |
| 9 | Supplier accepts terms | موافقة المورد على الشروط / Supplier accepts terms | supplier | ShipmentData.mode | draft → booked | mode.* | Required unless already accepted the version | logistics.view | — | logistics.book | Acceptances | Std (see §0) | — |
| 10 | Change mode before pickup | تغيير الطريقة قبل الاستلام / Change mode before pickup | supplier | ShipmentData.mode | draft → booked | mode.* | Only draft/failed | logistics.view | Restaurant | logistics.book | Mode changes | Std (see §0) | — |

### Settings (10)

| Key | Setting (AR / EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `mode.default` | الطريقة الافتراضية / Default mode | select | carrier | org |
| `mode.allowSelf` | المورد يقدر يوصّل بنفسه / Supplier may deliver itself | bool | true | platform |
| `mode.allowPickup` | المطعم يقدر يستلم بنفسه / Restaurant may pick up | bool | true | platform |
| `mode.pickupDiscountBp` | خصم الاستلام من المورد / Pickup discount | bp | 3% | org |
| `mode.selfNeedsVehicle` | التوصيل الذاتي محتاج بيانات العربية والسواق / Self delivery needs vehicle & driver | bool | true | platform |
| `mode.lockAfterMin` | الطريقة تتقفل بعد الحجز بـ / Mode locks after booking by | number | 30 min | org |
| `mode.restaurantCanAsk` | المطعم يطلب استلام بنفسه / Restaurant can ask to pick up | bool | true | org |
| `mode.pickupHoldHours` | البضاعة تستنى المطعم / Goods held for the restaurant | number | 24 h | org |
| `mode.rateSelfDelivery` | تقييم توصيل المورد يظهر للعملاء / Self-delivery rating shown publicly | bool | true | platform |
| `mode.payer` | مين يدفع الشحن افتراضي / Who pays freight by default | select | supplier | org |

## 5 · Terms, SLAs & penalties — الشروط والأحكام والغرامات

Versioned T&C with SLA tiers, penalty ladders with caps, waivers and force majeure; e-acceptance.

### Capabilities (10)

| # | Capability | What it does (AR / EN) | Who | Data / properties | States | Settings | Rules & edge cases | Permissions | Notifications | Audit | Reports / KPIs | UI states | Smart layer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Versioned terms | نسخ الشروط / Versioned terms | platform, carrier office | terms row: version, status, TermsData | draft → published → retired | terms.requireAcceptance | Shipment keeps the termsId at booking | logistics.view | Parties on new version | logistics.terms.publish  | Versions | Std (see §0) | Diff vs previous |
| 2 | SLA | مواعيد الاستلام والتسليم والسماح / SLA windows and grace | all | sla{pickupGraceMin, deliveryGraceMin, claimWindowHours} | — | terms.* | Africa/Cairo times | logistics.view | — | — | On-time % | Std (see §0) | — |
| 3 | Late ladder | سلم غرامات التأخير / Late penalty ladder | platform | late.tiers[{afterMin, perMin\|pct}] | — | terms.capBp | Per-min band continues past pct tier; cap as % of freight | logistics.view | Penalty notice | logistics.close | Penalties | Example calculator | — |
| 4 | Caps | سقف الغرامات / Penalty caps | platform | late.capBp, damage caps | — | terms.capBp | Capped flag on charge | logistics.view | — | — | Capped share | Std (see §0) | — |
| 5 | Damage & loss | التلف والفقد / Damage and loss liability | all | damage{perKg, valueBp}, loss{} | — | terms.* | min(value share, per-kg) | logistics.view | — | — | Claims | Std (see §0) | — |
| 6 | Temperature liability | مسؤولية الحرارة / Temperature liability | all | temperature{chilledMaxC, frozenMaxC, liabilityBp} | — | terms.* | Breach → share of goods value | logistics.view | — | — | — | Std (see §0) | — |
| 7 | Waivers | إعفاء من غرامة / Waive a charge | platform, restaurant | waivers[] | before settle | terms.waiverUpTo | Reason required; audit | logistics.view | — | logistics.waive | Waived total | Std (see §0) | — |
| 8 | Force majeure | القوة القاهرة / Force majeure claim/decision | carrier claims, platform decides | forceMajeure{status} | claimed → approved/rejected | terms.forceMajeureHours | Approved = no late/temperature penalties | logistics.view | — | logistics.force_majeure | FM rate | Std (see §0) | — |
| 9 | E-acceptance | قبول إلكتروني بتوقيع / E-acceptance with signature | supplier, carrier, restaurant | acceptance: method, signature, textHash (sha256), userAgent | accepted | terms.requireAcceptance | Hash binds the exact text | logistics.view | — | logistics.accept | Missing acceptances | SignaturePad | — |
| 10 | Disputes (record) | الشكاوى / Disputes (record; desk = Partners) | restaurant, carrier, platform | dispute: reason, claim, messages, evidence, decision | open → awaiting_response → under_review → decided → settled | terms.responseHours | Silence accepts after reply window | logistics.view | Other party | logistics.dispute.* | Disputes lost | Std (see §0) | Evidence auto-attached (GPS, temps, POD) |

### Settings (11)

| Key | Setting (AR / EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `terms.requireAcceptance` | الحجز محتاج قبول الشروط / Booking needs accepted terms | bool | true | platform |
| `terms.method` | طريقة القبول / Acceptance method | select | checkbox | platform |
| `terms.reaccept` | نسخة جديدة تحتاج قبول جديد / New version needs re-acceptance | bool | true | platform |
| `terms.graceMin` | مهلة السماح للتأخير / Late grace period | number | 15 min | platform |
| `terms.capBp` | سقف الغرامة من الأجرة / Penalty cap (of freight) | bp | 100% | platform |
| `terms.capAbs` | سقف الغرامة بالمبلغ / Penalty cap (amount) | money | 15000000000000 EGP | platform |
| `terms.claimHours` | مدة تقديم الشكوى / Claim window | number | 24 h | platform |
| `terms.responseHours` | مهلة رد شركة الشحن / Carrier response time | number | 48 h | platform |
| `terms.forceMajeureHours` | أقصى مدة قوة قاهرة / Max force-majeure period | number | 24 h | platform |
| `terms.waiverUpTo` | المتضرر يتنازل لحد / Victim may waive up to | money | 10000000000000 EGP | platform |
| `terms.silenceAccepts` | السكوت = قبول الشكوى / Silence accepts the claim | bool | true | platform |

## 6 · Tracking & proof of delivery — التتبع وإثبات التسليم

Live tracking pages, timeline, POD with OTP, photo, signature, geofence, temperature.

### Capabilities (10)

| # | Capability | What it does (AR / EN) | Who | Data / properties | States | Settings | Rules & edge cases | Permissions | Notifications | Audit | Reports / KPIs | UI states | Smart layer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Tracking page | صفحة التتبع / Tracking page | restaurant, supplier | /logistics/track/:id | live | pod.shareLink | OTP visible to restaurant/platform only | logistics.view | Link via WhatsApp | — | Views | Std (see §0) | — |
| 2 | Timeline | الخط الزمني / Timeline | all parties | events[] | every move | — | Append-only | logistics.view | — | logistics.move | — | Std (see §0) | — |
| 3 | ETA | الوصول المتوقع / ETA | restaurant | eta | on road | pod.etaEveryMin | Recomputed from GPS | logistics.view | ETA slip alert | — | ETA error | Std (see §0) | Speed-aware |
| 4 | Delivery OTP | كود التسليم / Delivery OTP | restaurant tells driver | otp 4 digits | at_dropoff | pod.requireOtp | Wrong OTP 3× → office | logistics.view | — | logistics.pod | — | Std (see §0) | — |
| 5 | Geofence | نطاق العنوان / Geofence | driver | pod.distanceM | at_dropoff | pod.geofenceM | Outside → needs note | logistics.view | — | logistics.pod | Out-of-fence POD | Std (see §0) | — |
| 6 | Photo POD | صورة التسليم / Photo POD | driver | pod.photo (resized) | — | pod.requirePhoto | Resized client-side | logistics.view | — | logistics.pod | — | Std (see §0) | — |
| 7 | Signature | توقيع المستلم / Signature | receiver | pod.signature | — | pod.requireSignature | — | logistics.view | — | logistics.pod | — | Std (see §0) | — |
| 8 | Received quantities | الكميات المستلمة / Received quantities | receiver | items[].receivedQty | — | — | Short value → escrow shortAmount (Partners) | logistics.view | Supplier | logistics.pod | Shorts | Std (see §0) | — |
| 9 | Escrow release on POD | فك الضمان بعد التسليم / Escrow release on POD | system | Partners confirmReceipt | delivered | — | Hook failure never undoes delivery | logistics.view | — | partners ledger | Release time | Std (see §0) | — |
| 10 | Notifications | الإشعارات / Notifications | all | notify.ts templates | on events | pod.notifyOnWay, pod.notifyDelivered | Needs WhatsApp env for real sends | logistics.view | WhatsApp/in-app | — | Sent | Std (see §0) | Quiet hours |

### Settings (11)

| Key | Setting (AR / EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `pod.requireOtp` | كود التسليم إجباري / Delivery code required | bool | true | platform |
| `pod.requirePhoto` | صورة التسليم إجبارية / Delivery photo required | bool | true | platform |
| `pod.requireSignature` | توقيع المستلم إجباري / Receiver signature required | bool | false | org |
| `pod.geofenceM` | التسليم في نطاق / Deliver within | number | 250 m | platform |
| `pod.chilledReadings` | قراءات الحرارة للمبرد / Chilled temperature readings | select | pickup_drop_interval | platform |
| `pod.tempEveryMin` | قراءة حرارة كل / Temperature reading every | number | 30 min | platform |
| `pod.etaEveryMin` | تحديث الوصول المتوقع كل / Recompute ETA every | number | 5 min | platform |
| `pod.notifyOnWay` | بلّغ المطعم لما الشحنة تتحرك / Tell the restaurant when it leaves | bool | true | org |
| `pod.notifyDelivered` | بلّغ المورد بالتسليم / Tell the supplier on delivery | bool | true | org |
| `pod.shareLink` | رابط تتبع للمطعم / Tracking link for the restaurant | bool | true | org |
| `pod.trailDays` | الاحتفاظ بمسار الـGPS / Keep GPS trails for | number | 90 days | platform |

## 7 · Dispatch: batching, routes, backhaul — التجميع والمسارات ورحلة العودة

Multi-drop routing with time windows, consolidation and backhaul matching.

### Capabilities (10)

| # | Capability | What it does (AR / EN) | Who | Data / properties | States | Settings | Rules & edge cases | Permissions | Notifications | Audit | Reports / KPIs | UI states | Smart layer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Plan a day | خطة اليوم / Plan a day | supplier dispatcher, carrier office | route row | planned → running → done | dispatch.* | Time windows respected; late stops flagged | logistics.view | — | logistics.route | Stops/route | Std (see §0) | Nearest-insertion + 2-opt |
| 2 | Multi-drop order | ترتيب المحطات / Multi-drop order | supplier dispatcher, carrier office | stops[] | — | dispatch.serviceMin | Service minutes per stop | logistics.view | — | — | Km saved | Std (see §0) | — |
| 3 | Multi-supplier pickups | استلام من أكتر من مورد / Multi-supplier pickups | supplier dispatcher, carrier office | pickups | — | dispatch.maxSuppliers | Pickup before its drop | logistics.view | — | — | — | Std (see §0) | — |
| 4 | Consolidation | التجميع / Consolidation | supplier dispatcher, carrier office | loads | — | dispatch.* | Dry/chilled separation | logistics.view | — | — | Vehicles saved | Std (see §0) | — |
| 5 | Backhaul offers | عروض رحلة العودة / Backhaul offers | supplier dispatcher, carrier office | backhaul row | open → taken → expired | dispatch.backhaulKm | Window needed; within km of return path | logistics.view | — | logistics.backhaul | Empty km cut | Std (see §0) | Auto-match |
| 6 | Take backhaul | أخذ عرض عودة / Take backhaul | supplier dispatcher, carrier office | backhaul.takenBy | open → taken | dispatch.backhaulDiscountBp | Only by a supplier | logistics.view | — | logistics.backhaul.take | — | Std (see §0) | — |
| 7 | Tier priority | الأولوية حسب مستوى الشريك / Tier priority | supplier dispatcher, carrier office | Partners tier | — | — | gold > approved > probation (TIER_BONUS) | logistics.view | — | — | — | Std (see §0) | — |
| 8 | Saved routes | مسارات محفوظة / Saved routes | supplier dispatcher, carrier office | route rows | — | — | — | logistics.view | — | — | — | Std (see §0) | — |
| 9 | Map view | خريطة المسار / Route map | supplier dispatcher, carrier office | DeliveryMap | — | — | — | logistics.view | — | — | — | Std (see §0) | — |
| 10 | Branch start points | نقطة البداية من الفرع / Branch start points | supplier dispatcher, carrier office | settings.branchPoints | — | branch.* | Per-branch depot | logistics.view | — | — | — | Std (see §0) | — |

### Settings (10)

| Key | Setting (AR / EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `dispatch.batchRadiusKm` | تجميع موردين في نطاق / Batch suppliers within | number | 5 km | platform |
| `dispatch.maxSuppliers` | أقصى موردين في رحلة / Max suppliers per trip | number | 4 | platform |
| `dispatch.slackMin` | سماحية فترة التسليم في التخطيط / Window slack in planning | number | 30 min | platform |
| `dispatch.serviceMin` | وقت كل نقطة / Time per stop | number | 15 min | platform |
| `dispatch.backhaulKm` | رحلة العودة: نطاق البحث / Backhaul search radius | number | 12 km | platform |
| `dispatch.backhaulDiscountBp` | خصم رحلة العودة / Backhaul discount | bp | 25% | platform |
| `dispatch.autoConsolidate` | جمّع الشحنات تلقائي / Consolidate automatically | bool | true | org |
| `dispatch.cutoffHour` | آخر ميعاد لتخطيط بكرة / Planning cut-off for tomorrow | number | 18 hour | org |
| `dispatch.optimise` | التخطيط يهتم بـ / Optimise for | select | time | org |
| `dispatch.fromDepot` | الرحلة تبدأ من مخزن المورد / Trips start at the supplier's depot | bool | true | org |

## 8 · Wallets, settlements, COD — المحافظ والتسويات والتحصيل

Double-sided entries, statements, payouts, COD reconciliation; posted to finance.

### Capabilities (10)

| # | Capability | What it does (AR / EN) | Who | Data / properties | States | Settings | Rules & edge cases | Permissions | Notifications | Audit | Reports / KPIs | UI states | Smart layer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Entries | القيود / Entries | accountant, platform, carrier office | entry rows {type, from, to, amount} | open → in statement → paid | wallet.commissionBp | Platform-only writes (RLS) | logistics.view | — | logistics.entry | Ledger | Std (see §0) | — |
| 2 | Commission | عمولة سفرة / Commission | accountant, platform, carrier office | entry type commission | — | wallet.commissionBp | bp of freight | logistics.view | — | — | Revenue | Std (see §0) | — |
| 3 | Wallet balance | رصيد المحفظة / Wallet balance | accountant, platform, carrier office | derived | — | — | Per party | logistics.view | — | — | Balances | Std (see §0) | — |
| 4 | Statements | كشوف الحساب / Statements | accountant, platform, carrier office | statement row | draft → issued → paid | wallet.payoutCycle | Holds 5% or open claims | logistics.view | Carrier | logistics.statement | Statements | Std (see §0) | — |
| 5 | Payouts | صرف المستحقات / Payouts | accountant, platform, carrier office | payout entry | — | wallet.payoutMin | payable = net − hold | logistics.view | Carrier | logistics.payout | Paid out | Std (see §0) | — |
| 6 | COD collection | تحصيل عند الاستلام / COD collection | accountant, platform, carrier office | cod{amount, collected} | — | wallet.codRemitDays | Overdue after N days | logistics.view | Alert | logistics.cod | COD held | Std (see §0) | — |
| 7 | COD remittance | توريد التحصيل / COD remittance | accountant, platform, carrier office | cod_remit entry | — | — | — | logistics.view | — | logistics.cod.remit | Remitted | Std (see §0) | — |
| 8 | Penalty credits | خصم الغرامات / Penalty credits | accountant, platform, carrier office | penalty entries | — | — | Also into Partners ledger | logistics.view | — | — | Penalties | Std (see §0) | — |
| 9 | Hold for claims | حجز لحين الشكاوى / Hold for claims | accountant, platform, carrier office | hold | — | wallet.claimHoldBp | max(open claims, %) | logistics.view | — | — | Held | Std (see §0) | — |
| 10 | Finance posting | ترحيل للحسابات / Finance posting | accountant, platform, carrier office | journal | — | — | Done: lib/posting.ts journalForEntry + ops.postEntriesToBooks → back-office journals je-lgx-<entryId> (idempotent, balanced) | logistics.view | — | — | — | Std (see §0) | — |

### Settings (10)

| Key | Setting (AR / EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `wallet.commissionBp` | عمولة سُفرة على الحجز / Sufra commission per booking | bp | 8% | platform |
| `wallet.payoutCycle` | دورة التحويل لشركات الشحن / Carrier payout cycle | select | weekly | platform |
| `wallet.payoutMin` | أقل مبلغ للتحويل / Minimum payout | money | 5000000000000 EGP | platform |
| `wallet.codRemitDays` | تسليم التحصيل للمورد خلال / Hand COD to the supplier within | number | 2 days | platform |
| `wallet.codOverdueDays` | تنبيه تحصيل متأخر بعد / COD overdue alert after | number | 3 days | platform |
| `wallet.claimHoldBp` | حجز من المستحقات للشكاوى المفتوحة / Hold back for open claims | bp | 5% | platform |
| `wallet.postToBooks` | قيد الشحن في حسابات المطعم / Post freight to the restaurant's books | bool | true | org |
| `wallet.vatBp` | ضريبة القيمة المضافة على الشحن / VAT on freight | bp | 14% | platform |
| `wallet.withholdingBp` | خصم من المنبع (تقديري) / Withholding tax (estimate) | bp | 1% | platform |
| `wallet.negativeBlocks` | رصيد سالب يوقف الحجز الجديد / Negative balance blocks new bookings | bool | true | platform |

## 9 · Delivery companies for customer orders — شركات التوصيل لطلبات العملاء

Restaurants use Sufra's partner fleet for their own customer orders through the adapter in src/modules/delivery.

### Capabilities (10)

| # | Capability | What it does (AR / EN) | Who | Data / properties | States | Settings | Rules & edge cases | Permissions | Notifications | Audit | Reports / KPIs | UI states | Smart layer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Partner offers in assign dialog | عروض الشركاء في شاشة التعيين / Partner offers in the assign dialog | restaurant dispatcher | DeliveryPartnerBox | booked → … → delivered | cust.* | Only customer_delivery/independent | logistics.view | — | logistics.book | Uptake | Std (see §0) | — |
| 2 | Per-order price | سعر الطلب / Per-order price | restaurant dispatcher | perOrder + extra km × perKm | booked → … → delivered | cust.feeCap | Capped | logistics.view | — | logistics.book | Avg fee | Std (see §0) | — |
| 3 | Rating floor | أقل تقييم / Rating floor | restaurant dispatcher | rating | booked → … → delivered | cust.minRating | Below → hidden | logistics.view | — | logistics.book | — | Std (see §0) | — |
| 4 | Max distance | أقصى مسافة / Max distance | restaurant dispatcher | km | booked → … → delivered | cust.slaMin | — | logistics.view | — | logistics.book | — | Std (see §0) | — |
| 5 | COD support | تحصيل من العميل / COD support | restaurant dispatcher | cod | booked → … → delivered | — | Carrier must support COD | logistics.view | — | logistics.book | — | Std (see §0) | — |
| 6 | Commission | عمولة / Commission | restaurant dispatcher | cust.commissionBp | booked → … → delivered | cust.commissionBp | — | logistics.view | — | logistics.book | — | Std (see §0) | — |
| 7 | No acceptance friction | بدون توقيع لكل طلب / No per-order acceptance | restaurant dispatcher | requireAcceptance false | booked → … → delivered | — | Accepted once at onboarding | logistics.view | — | logistics.book | — | Std (see §0) | — |
| 8 | Customer tracking | تتبع للعميل / Customer tracking | restaurant dispatcher | track link | booked → … → delivered | — | — | logistics.view | WhatsApp link | logistics.book | — | Std (see §0) | — |
| 9 | Suspended partners hidden | الموقوفين مايظهروش / Suspended partners hidden | restaurant dispatcher | Partners standing | booked → … → delivered | — | canQuote false | logistics.view | — | logistics.book | — | Std (see §0) | — |
| 10 | Branch origin | الاستلام من الفرع / Branch origin | restaurant dispatcher | branchId | booked → … → delivered | branch.* | Pickup = branch | logistics.view | — | logistics.book | — | Std (see §0) | Nearest branch |

### Settings (11)

| Key | Setting (AR / EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `cust.enabled` | أسطول شركاء سُفرة لطلبات العملاء / Sufra partner fleet for customer orders | bool | true | org |
| `cust.feeCap` | أقصى أجرة للطلب / Max fee per order | money | 800000000000 EGP | org |
| `cust.maxWaitMin` | أقصى انتظار للطيار في الفرع / Max rider wait at the branch | number | 10 min | org |
| `cust.autoAssign` | اسناد تلقائي لأفضل عرض / Auto-assign the best offer | bool | false | org |
| `cust.fallbackOwn` | لو مفيش شريك ارجع لطيارينك / Fall back to own riders | bool | true | org |
| `cust.slaMin` | زمن التوصيل المتفق عليه / Agreed delivery time | number | 45 min | org |
| `cust.latePerMin` | غرامة تأخير طلب العميل للدقيقة / Customer-order late fee per minute | money | 10000000000 EGP | platform |
| `cust.cash` | فلوس الطلب الكاش / Cash for COD orders | select | rider_collects | org |
| `cust.commissionBp` | عمولة سُفرة على طلب العميل / Sufra commission per customer order | bp | 5% | platform |
| `cust.minRating` | أقل تقييم للشريك / Min partner rating | number | 4.2 | platform |
| `cust.offerSec` | مهلة قبول العرض / Offer timeout | number | 60 s | platform |

## 10 · Branch-aware pickups & drops — الفروع: الاستلام والتسليم

Pickups from and drops to branches; quotes and SLAs per branch.

### Capabilities (10)

| # | Capability | What it does (AR / EN) | Who | Data / properties | States | Settings | Rules & edge cases | Permissions | Notifications | Audit | Reports / KPIs | UI states | Smart layer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Branch drop address | عنوان تسليم الفرع / Branch drop address | owner, manager | dropoff.branchId | — | branch.* | Restaurant members restricted by branch_ids | logistics.view | — | — | Per branch | Std (see §0) | — |
| 2 | Receiving hours | مواعيد الاستلام / Receiving hours | owner, manager | settings.branchPoints | — | branch.receiveFrom | Window must fit | logistics.view | — | — | — | Std (see §0) | — |
| 3 | Per-branch quotes | عروض لكل فرع / Per-branch quotes | owner, manager | quote per dropoff | — | — | Different zone → different lane | logistics.view | — | — | — | Std (see §0) | — |
| 4 | Per-branch SLA | SLA لكل فرع / Per-branch SLA | owner, manager | sla | — | — | — | logistics.view | — | — | On-time per branch | Std (see §0) | — |
| 5 | Branch pickups | استلام من الفرع / Branch pickups | owner, manager | pickup.branchId | — | — | Customer orders | logistics.view | — | — | — | Std (see §0) | — |
| 6 | Branch filter | فلتر الفرع / Branch filter | owner, manager | useBranch | — | — | — | logistics.view | — | — | — | Std (see §0) | — |
| 7 | Inter-branch transfer | تحويل بين الفروع / Inter-branch transfer | owner, manager | sourceType stock_transfer | — | — | Idempotent | logistics.view | — | logistics.book | — | Std (see §0) | — |
| 8 | Branch receiving staff | مستلم الفرع / Branch receiver | owner, manager | pod.receivedBy | — | — | — | logistics.view | — | logistics.pod | — | Std (see §0) | — |
| 9 | Branch KPIs | مؤشرات الفرع / Branch KPIs | owner, manager | derived | — | — | — | logistics.view | — | — | Late by branch | Std (see §0) | — |
| 10 | Branch depot for dispatch | مخزن الفرع للبداية / Branch depot | owner, manager | branchPoints | — | — | — | logistics.view | — | — | — | Std (see §0) | — |

### Settings (10)

| Key | Setting (AR / EN) | Type | Default | Scope |
| --- | --- | --- | --- | --- |
| `branch.dropToBranch` | التسليم على الفرع مش المقر / Deliver to the branch, not head office | bool | true | org |
| `branch.pickupFromBranch` | طلبات العملاء تتاخد من فرعها / Customer orders picked up at their branch | bool | true | org |
| `branch.receiveFrom` | الاستلام من الساعة / Receiving from | time | 07:00 | branch |
| `branch.receiveTo` | الاستلام لحد الساعة / Receiving until | time | 14:00 | branch |
| `branch.quotePerBranch` | الأسعار تتحسب لكل فرع / Quote per branch location | bool | true | org |
| `branch.defaultFor` | الفرع الافتراضي لطلب المورد / Default branch for a supplier order | select | ordering | org |
| `branch.transfers` | نقل بين الفروع بنفس النظام / Inter-branch transfers through logistics | bool | true | org |
| `branch.dockNotes` | تعليمات الاستلام لكل فرع / Receiving instructions per branch | bool | true | branch |
| `branch.receiver` | مين يستلم في الفرع / Who receives at the branch | select | chef | branch |
| `branch.splitOrders` | طلب واحد لأكتر من فرع يتقسم شحنات / One order for several branches splits into shipments | bool | true | org |

## Totals

100 capabilities and 108 settings across 10 headlines.

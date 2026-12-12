# Sufra logistics: research notes for deliveries from suppliers to restaurants (Egypt)

Collected 2026-12-12 to inform `src/modules/logistics`. Public price lists are rare in this market: most carriers
quote merchants privately, so every figure below that the sources did not publish is marked **(assumption)**. The demo
seed uses these assumptions and says so. Revisit the list of carriers before launch, because companies here start, merge
and shut down quickly. R2S is an example: it closed in 2023.

## 1. The carriers

| Carrier | What it is | Relevant to Sufra | Notes / sources |
| --- | --- | --- | --- |
| **Aramex Egypt** | National express and logistics company. Domestic same-day door-to-door delivery with live tracking. Accepts COD, card or bank transfer. | Small parcels, spare parts, packaging, and dry goods sent between cities (Cairo → Alexandria/Delta) | In 2022 it moved more than twice the last-mile volume of the other entrants combined ([PPTI](https://www.parcelandpostaltechnologyinternational.com/analysis/why-the-egyptian-last-mile-is-set-to-boom.html)). Its pickup points cap parcels at 25 kg and do not take COD ([IKEA EG](https://www.ikea.com/eg/en/customer-service/services/delivery/aramex-pickup-points-pub3eec5fc0)). [aramex.com/eg](https://www.aramex.com/eg/en/ship/express-services) |
| **Bosta** | E-commerce last-mile carrier with COD and next-day COD payouts. Plugs into Shopify and WooCommerce. | Small B2B orders: packaging, dry goods and cleaning supplies | Quotes each shipment and publishes no zone table. One merchant review calls its rates the highest in Egypt ([Shopify app](https://apps.shopify.com/bosta-shipping-app), [softwares.com](https://www.softwares.com/software/bosta)) |
| **Mylerz** | Last-mile delivery and fulfilment. Fawry backs its COD collection and it offers instant cash refunds. | Small orders and COD | 21 hubs in 14 cities and about 350 vehicles (2022). Raised more than EGP 100 m in 2026 ([Wamda 2026](https://www.wamda.com/en/2026/07/egypt-mylerz-brings-2-million-scale-logistics-infrastructure), [BusinessWire 2022](https://www.businesswire.com/news/home/20220510005531/en)) |
| **J&T Express Egypt** | International express network, launched in Egypt in June 2022 | National parcels | One sorting centre and 10 distribution centres covering all of Egypt except North Sinai ([PRNewswire](https://prnewswire.com/news-releases/jt-express-launches-network-in-egypt-further-expanding-global-footprint-301570910.html), [Mubasher](https://english.mubasher.info/news/3974726/J-T-Express-launches-network-in-Egypt/)) |
| **Egypt Post (البريد المصري)** | National post office. Its PDC affiliate handles B2C e-commerce; payment-on-delivery since 2020; Wassalha and Yalla apps | Low-cost dry goods sent to provincial cities | Area 1 = Cairo, Alexandria, Giza and Port Said; Area 2 = rest of Egypt. Three delivery attempts, Sunday to Thursday ([UPU 2026 panorama](https://www.upu.int/getmedia/af28d79e-6657-48c6-a494-1fabf47aebc2/2026DigitalPanoramaReportEgyptEgovEfinance_EN-v2.pdf), [PPTI](https://www.parcelandpostaltechnologyinternational.com/?p=31546), [Parcelforce](https://parcelforce.com/node/1036)) |
| **R2S** | Last-mile carrier (2016–2023) with no fleet of its own. It used fleet owners, 11 hubs and the R2S Plus pickup network. | **Closed.** Do not onboard. | ([village.ai](https://village.ai/company/r2s-logistics), [Wamda 2019](https://www.wamda.com/en/2019/12/r2s-raises-figure-investment-pre-series)) |
| **Sprint** | E-commerce logistics: fulfilment, warehousing on demand, middle and last mile, returns, same-day delivery. Covers 26 governorates. | Supplier fulfilment and same-day delivery | 1 m shipments by 2021 ([Zawya](https://www.zawya.com/en/business/sprint-for-e-commerce-logistics-processes-1-mln-shipments-since-2019-egypt-pvvbsrrd), [Shopify](https://apps.shopify.com/sprint-logistics)) |
| **ShipBlu** | Courier and fulfilment for social and e-commerce merchants. Overnight to 3-day delivery across the major cities. | Small orders | Mixed reviews, with delays of up to 4 days reported ([ShipBlu help](https://shipblu.zendesk.com/hc/en-us/articles/16441879767570-What-is-ShipBlu), [reviews](https://apps.shopify.com/shipblu/reviews)) |
| **Turbo** | National courier founded in 2017. More than 70 branches, a merchant dashboard and a courier app. | Small orders and parcels to the provinces | Its own figures ([turbo.info](https://turbo.info/about)) |
| **Trella** | Digital trucking marketplace (2019). Shippers post loads; contract loads are priced instantly and carriers book them; real-time tracking. | **FTL/LTL trucks** for bulk produce, flour, oil and beverages (1.5 t – 7 t+) | 350 shippers and 15k carriers at its Series A ($42 m, Maersk). It claims about 6 % savings. It publishes no prices ([FreightWaves](https://www.freightwaves.com/news/egyptian-trucking-marketplace-brings-efficiency-gains-in-chaotic-market), [KrASIA](https://kr-asia.com/egypts-trella-raises-usd-42-million-in-series-a-round-led-by-maersk-and-raed-ventures)) |

### Cold chain

Market reports name Greater Cairo, Alexandria and the Delta as the main cold-chain markets. The operators they list most
often are Logistica, Custom Storage Company (CSC), ACFIC, Multi Fruit, Agility Egypt, Kuehne + Nagel and DHL; Mordor
Intelligence also lists SulleX and EPx Logistics. The reports disagree on market size by an order of magnitude
(USD 0.5–5.4 bn), so the figure is not reliable. They do agree on the main risk: diesel shortages raise the cost of
refrigerated transport ([Mordor](https://www.mordorintelligence.com/industry-reports/egypt-cold-chain-logistics-market),
[Ken Research](https://www.kenresearch.com/egypt-cold-chain-refrigerated-transport-market)). Neither Bosta nor the
other parcel carriers sell chilled delivery, so meat, dairy and frozen goods need a reefer van or truck. That van can be
the supplier's own or a specialist's.

The temperature bands below are common industry practice **(assumption to confirm with NFSA/HACCP guidance)**:
chilled 0–5 °C, frozen ≤ −18 °C, produce 8–12 °C. Food safety frameworks (HACCP) require monitored and recorded temperatures
along the chain, and IoT loggers give a time-stamped trail
([FedEx cold-chain](https://www.fedex.com/en-vn/business-insights/sme/cold-chain-logistics-best-practices.html)).

## 2. How carriers price (what the engine must express)

| Model | Who uses it | Engine field |
| --- | --- | --- |
| Flat price per zone pair (Cairo→Cairo, Cairo→Alex…) | Parcel carriers (Bosta, Mylerz, J&T, Turbo, Egypt Post areas) | `lane.base` from the zone→zone matrix |
| Per extra kg above the included weight, or volumetric weight (L×W×H/5000) | Parcel and express | `perKg` + `includedKg`, `volumetricDivisor` |
| Per km | Vans and trucks on demand | `perKm` (road km ≈ haversine × 1.35, same factor as delivery/geo.ts) |
| Per trip or per vehicle type (day hire) | Trella-style FTL, the supplier's own fleet | `vehicle.base` + `perKm`, `minCharge` |
| Per extra drop | Multi-drop routes | `perDrop` |
| Surcharges | Chilled/reefer, night, urgent or same-day, waiting time beyond the free minutes, fuel % | `surcharges` (pct or fixed, with conditions) |
| COD fee | Parcel carriers (usually % of collected value with a minimum) **(assumption: 1 % min EGP 10)** | `cod.feePct`, `cod.min`, `cod.remitDays` |
| Insurance / declared value | Optional premium, % of the declared value **(assumption 0.5–1 %)** | `insurance.pct` |

## 3. SLAs, penalties and liability

- **Liability limits by weight.** International road carriage (CMR) caps the carrier at 8.33 SDR per kg gross unless a
  higher value is declared and insured. Air is 22–26 SDR/kg, rail 17, sea 2
  ([Benesch](https://www.beneschlaw.com/resources/cargo-liability-global-comparative-analysis-of-legal-regimes.html),
  [IRU general conditions](https://www.iru.org/system/files/General%20Conditions%20for%20the%20international%20carriage%20of%20goods%20by%20road.pdf),
  [Flexport AWB](https://www.flexport.com/terms-and-conditions/international-air-waybill-terms-and-conditions/)). Egyptian
  domestic contracts usually name their own cap. Sufra models three options: the declared value, a per-kg cap, or
  a % of the value.
- **Delay is capped separately, often at the freight charge** ("limited to the freight for the delayed goods")
  ([DSV](https://www.dsv.com/en/insights/expert-opinions/logistics-contract-negotiation)). Sufra's default caps delay
  penalties at 100 % of the freight.
- **Service credits** for late delivery are netted against the monthly invoice, with performance rebates above target
  ([GetTransport SLA guide](https://gettransport.com/articles/service-level-agreements-international-transport)).
  Sufra deducts penalties from the carrier's statement as credit lines.
- **Notice periods.** Visible damage must be noted at delivery; under CMR, hidden damage must be reported within 7 days.
  Sufra's equivalents: the restaurant marks damage on the proof-of-delivery screen, or opens a claim within
  `claimWindowHours` (default 24 h for perishables).
- **Who is at fault.** Ambiguity between carrier fault, force majeure and consignee negligence causes most disputes
  ([GetTransport](https://gettransport.com/articles/eu-crossborder-freight-contract-terms)). Sufra therefore keeps an
  explicit **responsibility matrix**: carrier, supplier or restaurant for each event (late pickup, late delivery,
  damage in transit, packing fault, temperature excursion, wrong items, no-show at pickup, restaurant closed at delivery,
  waiting time at the restaurant, refusal).

## 4. Cash on delivery

COD is still the default in Egyptian e-commerce: 57 % of transactions were cash in 2022 ([PPTI](https://www.parcelandpostaltechnologyinternational.com/?p=31546)).
Carriers remit COD to the merchant on a cycle, either next day (Bosta) or instantly (Mylerz with Fawry). B2B
supplier→restaurant orders are mostly on account, so Sufra supports COD as an option per shipment. The carrier holds
the cash and the statement nets the COD to remit against the carrier's freight.

## 5. Proof of delivery (POD)

Combine several pieces of evidence: a photo and a signature ([FedEx PPOD/SPOD](https://www.fedex.com/en-us/fdx/blog/cold-chain-logistics-challenges.html)),
an OTP given to the receiving restaurant, the GPS position at hand-over (geofenced against the drop-off address),
and a temperature reading at hand-over for chilled goods. The restaurant may also count items and report shortages.
Each POD stores who, when and where it was captured.

## 6. Ideas that go beyond the owner's spec

1. **The penalties go both ways.** A supplier who is not ready at pickup pays the carrier's waiting time. A restaurant
   that is closed at delivery pays for a failed attempt. A carrier that is late pays a penalty that rises in steps up to
   its cap. All three parties sign the same T&C version.
2. **The platform's T&C is the default.** A carrier's own T&C may only be *more* generous to customers than the
   platform's minimums (higher caps, shorter claim windows), or the platform admin must approve it.
3. **Quotes are ranked by a score**, not by price alone: price, ETA, on-time %, damage rate and rating. Carriers that
   cannot carry chilled goods, or are over capacity, do not appear for chilled loads.
4. **The supplier plans a day's route**: nearest neighbour inside the time windows, with consolidation onto the
   smallest vehicle that fits by kg, m³ and chilled space.
5. **Carriers are suspended automatically** when their 30-day on-time rate or damage rate crosses a threshold. The
   platform admin can reinstate them with a note.
6. **A dispute has a timeline**: opened → carrier responds (48 h) → platform decides → settled. If the carrier does not
   respond in time, the claim is accepted by default.

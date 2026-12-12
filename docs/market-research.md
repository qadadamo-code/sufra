# السوق — B2B supplier marketplace: market research (Dec 2026)

Scope: what Egyptian and global B2B food-supply apps do for restaurants (catalogue, RFQ/tender, bidding, minimums, delivery
slots, credit, ratings, returns/disputes, invoices/receipts, payment terms), and what Sufra OS adopts. Feeds feature-catalogue
§8 "[later] Supplier portal / marketplace ordering" and the website's supplier plans (sufra-web
`src/data/business/supplier-plans.ts`: monthly subscription + commission per delivered sale — kept unchanged).

Note on sources: most public material is the vendors' own marketing or funding press; feature claims below are what they say
they do, not tested. Where a source is missing we say so.

## 1. Egypt

| Player | What it is | Ideas worth taking |
| --- | --- | --- |
| **Cartona (كرتونة)** | Asset-light B2B marketplace linking FMCG suppliers/wholesalers to retailers; ~4,500 suppliers in 17 cities (2024); expanded to hotels, restaurants and cafés; "embedded financing integrated into the ordering cycle" and market insights. | Marketplace not a warehouse (suppliers deliver); offers from many suppliers for the same SKU; credit inside checkout; insights back to suppliers. |
| **MaxAB(-Wasoko)** / **Fatura** | MaxAB: inventory-holding B2B distributor for retailers with short 4–7-day stock loans and (2025) a CBE fintech licence. Fatura (acquired by MaxAB-Wasoko, May 2025): asset-light marketplace of 626+ wholesalers in 16 cities; orders delivered **by the wholesalers' own fleets**. | Short-tenor trade credit with a limit per buyer; supplier-own-fleet vs platform logistics as a per-order delivery mode. |
| **Suplyd** | HoReCa procurement platform: digital ordering, payment and fulfilment; ~2,000 restaurants (2022). | One app for ordering + paying + receiving. |
| **OneOrder** | Restaurant supply aggregator (meat, veg, equipment …), founded by a restaurateur; 700+ SKUs (2024); backed by Delivery Hero Ventures. | Aggregating fragmented small suppliers per category; "one supplier experience" in the UI (one cart, split behind the scenes). |
| **Qio** | One-stop HoReCa supplier app. | Category-first browse. |
| "Supplies/سبلايز", Breadfast for Business, Rabbit, Talabat Mart B2B | No public B2B restaurant feature material found in this search (Dec 2026). Treated as unknown, not copied. | — |

Market size: one report puts Egypt at ~400,000 restaurants, ~140,000 in Cairo, mostly underserved by suppliers (Wamda 2023).

Tax: B2B e-invoicing to the ETA is mandatory for VAT-registered sellers; exempt lines (fresh produce, raw meat, plain milk)
still appear on the e-invoice with an exempt/0 code. Standard VAT 14%. (Avalara, Fonoa, Cygnet — secondary sources.)

## 2. Global

| Player | Relevant features |
| --- | --- |
| **Choco** | Free for restaurants; order from all suppliers in one place (even off-platform suppliers: order converted to email/SMS); **order guides** by category or walk-in order; every order has product IDs, units, a **delivery date and a confirmation**; after delivery **check accuracy and report missing items**; multi-location alerts. Weak spot (review): out-of-stock substitutions fall back to phone/email. |
| **REKKI** | Report a discrepancy (missing, wrong qty, damaged, price error) **against the invoice** → automatic **credit request**; supplier authorises and issues the **credit note** (platform never generates credits by itself); reminders when the supplier is silent; refund follows original payment method; track credit-note status; request missing invoices; full order → invoice → credit-note trail. |
| **BlueCart** | Suppliers draw **delivery areas** (states/cities) and are visible only to buyers inside; buyer picks **delivery date & time**; supplier **minimum order quantity / free-delivery threshold** shown at checkout; **standing (recurring) orders**; first-order free delivery promo. |
| **Sysco Shop** | Modify orders until the **delivery cut-off**; cases and splits of one product as a single line; offline ordering; live truck tracking with ETA window and change notifications; online invoices per delivery; **substitute** an out-of-stock item. |
| **Amazon Business RFQ** | "Request quote for N+" on a product: quantity, **target price**, dates and delivery zip; sellers answer with custom offers in 1–2 business days (may decline); posted **quantity-discount tiers** separate from RFQ (from 2 units). Reported savings ~10–17%. |
| **Alibaba RFQ** | Buyer posts a request, suppliers browse an **RFQ market** and quote, buyer compares and chooses; promotional averages of many quotes within hours; suppliers decide whether to quote (quote quotas/fees exist on some Alibaba products). |

Procurement theory (split-award / reverse auctions): announce whether the award may be split **before** bidding so suppliers
price for it; sealed first-price bids tend to be more aggressive than open descending auctions; splitting costs the buyer
something (each supplier loses scale), so split only when it wins enough; reverse auctions need several real competitors;
"positional" visibility (supplier sees only its rank) is commonly used in open auctions. (Katok et al., *Management Science*
2017; Queensland government reverse-auction guide.)

## 3. Feature list — adopted in Sufra OS السوق

### Must (built)
1. **Catalogue search across suppliers, grouped by product**: Arabic normalisation + synonyms (طماطم = بندورة, فراخ = دجاج،
   لبن = حليب …); each product card lists every supplier offer: price per unit, pack sizes (كرتونة/كيس/كيلو), grade, origin,
   stock, min qty, **ETA to my branch**, distance, rating, certified badge. Filters: category, supplier, delivers today, max
   price, min rating, certified. (Cartona/OneOrder grouping, Choco catalogue.)
2. **Geographic matching**: supplier service zones (governorates/areas list or radius from a depot) ∩ branch location; a
   supplier outside the zone never shows and never sees the RFQ. (BlueCart delivery areas.)
3. **Lead time & cut-off → ETA** per supplier and branch (delivery days, cut-off hour, lead days, slot windows); checkout
   offers the real slots: ASAP, today 4–6 pm (if before cut-off), tomorrow slots, scheduled date. (Sysco cut-off, BlueCart slots.)
4. **Cart split per supplier** with each supplier's **minimum order value / minimum lines** checked before checkout; price
   tiers by quantity. (BlueCart MOQ, Amazon quantity tiers.)
5. **Payment terms**: cash on delivery, **credit with a limit** per restaurant–supplier (open balance + order ≤ limit; terms
   days), online via the existing Sufra payments API. (MaxAB/Cartona embedded credit.)
6. **RFQ ("اطلب عروض أسعار")**: order list with needed-by window, branch, optional budget/target price, quality notes,
   photos; visibility nearby / zone match / all / invited. **Sealed bids until the deadline** (default) or open auction with
   rank-only visibility; bids per line with qty available, brand/grade, delivery time, extras, validity; **partial bids** with
   supplier minimums (min lines, min value). (Amazon/Alibaba RFQ + split-award practice.)
7. **Comparison matrix** lines × suppliers, ranking (cheapest, fastest, best quality/rating, weighted overall with adjustable
   weights), **auto-allocation per line honouring supplier minimums**, award-all-to-one, counter-offer round; award →
   one purchase order per supplier.
8. **Order lifecycle**: sent → confirmed/partially confirmed/rejected → preparing → dispatched → delivered → received (QC) →
   invoiced → paid → closed; partial deliveries; each transition audited. (Choco confirmation, Sysco tracking.)
9. **Receiving with QC → goods receipt (إذن استلام) → supplier invoice** auto-created from what was accepted (VAT per line:
   exempt fresh vs 14%), posted with the existing finance `postPurchase` (stock in + journal) → **payment voucher** via
   `paySupplier` and a supplier **receipt (سند قبض)** number on the order.
10. **Disputes & credit notes**: wrong qty / quality / price / damaged with photos, raised against the invoice; supplier
    accepts (credit note, posted with `postReturn` when goods go back) or rejects; platform desk escalates. (REKKI flow.)
11. **Ratings after each order**: price, speed, quality, packaging, communication → supplier score used in ranking.
12. **Supplier workspace** (`/supplier/*`): onboarding (CR, tax card, categories, zones, delivery days & cut-offs, min order,
    min lines, credit terms, own fleet), catalogue with pack sizes, qty tiers, stock, photos, CSV import, price lists per
    restaurant, RFQ inbox (only matching zone & category), fast bid composer, orders board, invoices & statement, payouts
    (plan subscription + commission per delivered order, exactly the website's plans), performance (on-time %, fill rate,
    rating), promotions (featured offers).
13. **Platform** (`platform_admin`): supplier verification queue, plan/commission settings, disputes desk, market analytics.
14. **Row-level privacy**: a supplier never sees other suppliers' bids or other restaurants' data; RLS in SQL with tests.

### Should (built light / next)
- Standing (recurring) orders from the par-level suggestion (Sufra builds a cart from "حدود الطلب" today; schedule = next).
- Substitution proposal by the supplier at confirmation (supplier can confirm a lower qty per line now; substitutes = next).
- Off-platform supplier ordering via WhatsApp text (exists in the inventory module; not duplicated).
- Embedded financing by a lender (credit limit is supplier-granted only, no lender integration).
- Live driver tracking — owned by the logistics module (consumes `marketOrders` via `marketOrderDeliveryRequest`).

## Sources
- [TechCrunch — Cartona raises $8.1M (2024)](https://techcrunch.com/2024/07/30/egypts-cartona-raises-8-1m-even-as-investors-pull-back-from-b2b-e-commerce-in-africa)
- [PYMNTS — Cartona expands B2B platform across MENA](https://pymnts.com/news/b2b-payments/2024/cartona-raises-8-1-million-to-expand-b2b-platform-across-mena)
- [Zawya — Cartona raises $8.1mln](https://www.zawya.com/en/press-release/companies-news/cartona-egypts-fastest-growing-b2b-platform-raises-81mln-gi8xyft1)
- [Wamda — MaxAB-Wasoko acquires Fatura (2025)](https://www.wamda.com/en/2025/05/maxab-wasoko-acquires-fatura-efg-finance-joins-board)
- [Techpoint — MaxAB-Wasoko acquires Fatura](https://techpoint.africa/news/maxab-wasoko-acquires-fatura/)
- [WeeTracker — MaxAB-Wasoko banking licence](https://weetracker.com/2025/07/18/maxab-wasoko-egypt-banking-license-fintech-pivot/)
- [TechCrunch — Suplyd raises $1.6M](https://techcrunch.com/2022/12/14/egypts-suplyd-raises-1-6-to-digitize-restaurants-supply-chain)
- [Wamda — OneOrder raises $3M seed](https://www.wamda.com/en/2022/12/oneorder-raises-3-million-seed)
- [The National — OneOrder (2024)](https://www.thenationalnews.com/business/economy/2024/06/17/how-egypts-oneorder-aims-to-streamline-restaurant-supply-chain-management)
- [Wamda — B2B marketplaces for Egypt's restaurant industry](https://www.wamda.com/en/2023/06/b2b-marketplaces-looking-support-egypts-restaurant-industry)
- [App Store — Qio](https://apps.apple.com/me/app/qio/id6451255441)
- [Choco for restaurants](https://choco.com/uk/restaurants) · [Choco FAQ](https://choco.com/us/faq)
- [REKKI — how credit notes work](https://rekki.com/article/how-do-credit-notes-work) · [REKKI Insights](https://rekki.com/insights)
- [BlueCart Endless Aisle](https://www.bluecart.com/blog/bluecarts-endless-aisle-restaurants) · [BlueCart B2B](https://www.bluecart.com/b2b-ecommerce) · [Standing orders](https://www.bluecart.com/blog/standing-orders)
- [Sysco Shop (App Store)](https://apps.apple.com/us/app/id1374586010) · [Sysco delivery tracking](https://sysco.com/delivery) · [Sysco Shop mobile](https://sysco.com/shopmobile)
- [Amazon Business — Request for Quote](https://business.amazon.com/en/solutions/bulk-buying/request-for-quote) · [custom quote](https://business.amazon.com/en/blog/amazon-business-custom-quote)
- [Alibaba seller — how to use RFQ](https://seller.alibaba.com/businessblogs/px97m41v-how-to-use-rfq-a-detailed-guide-with-examples) · [Wise — Alibaba RFQ](https://wise.com/us/blog/alibaba-rfq)
- [Katok et al. — Split-award auctions (Management Science)](https://pubsonline.informs.org/doi/fpi/10.1287/mnsc.2017.2932)
- [Queensland Gov — Procurement guide: reverse auctions](https://www.forgov.qld.gov.au/__data/assets/pdf_file/0024/182940/Procurement-guide-reverse-auctions.pdf)
- [Avalara — e-invoicing in Egypt](https://www.avalara.com/vatlive/en/country-guides/africa-and-middle-east/egypt-vat/egyptian-e-invoicing.html) · [Fonoa — Egypt](https://fonoa.com/countries/egypt/e-invoicing-and-digital-reporting)

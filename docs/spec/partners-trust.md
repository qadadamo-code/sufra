# Partners & Trust — الشركاء والثقة (spec)

Owner's words: «مزايا ذكية ... للمورد وشركات الشحن والدليفرية كيف يقدموا عنا، إيش معايير القبول، والسواقين والموردين والمطاعم وغيره».

Team: Partners & Trust. Depth standard: `docs/spec/DEPTH-STANDARD.md`. Agreed owner proposal (in spirit):
supplier tiers **تحت التجربة / معتمد / ذهبي / موقوف**, carrier & driver documents (**بطاقة رقم قومي، رخصة قيادة، رخصة
مركبة، فيش وتشبيه، صورة شخصية، اختبار قصير، فترة تجربة**), restaurant levels **تجريبي / موثّق / شريك / سلسلة** with an
automatic credit limit, disputes **24h / 48h / 72h**, and **escrow until receipt is confirmed**.

## 0. Contract with other teams (stable)

| Export | Where | Consumers |
| --- | --- | --- |
| `PartnerKind`, `PartnerStatus`, `PartnerTier`, `PartnerStandingV1` | `src/data/partnerTypes.ts` | Market, Logistics, Delivery |
| `getStanding(ref)` / `standingByPartnerId(id)` → `PartnerStandingV1` | `src/modules/partners/api.ts` | everyone |
| `canTransact(ref)` → `{ ok, reason }` | api.ts | Market (orders), Logistics (quotes), Delivery (dispatch) |
| `toLogisticsStanding(standing)` → Logistics' `PartnerStanding` | api.ts | Logistics (`logisticsTypes.ts` §partners) |
| `creditLimitFor(restaurantId)` → `{ limit, used, available, level }` | api.ts | Market (credit terms) |
| `escrowFor(orderRef)` / `holdEscrow` / `confirmReceipt` / `releaseEscrow` | api.ts | Market (`MarketOrder.escrow`) |
| `recordPenalty(entry)` (consumes Logistics `latePenalty` / `EntryData`) | api.ts | Logistics |
| `escrowFor` / `confirmReceipt` also take `{ sourceType: "market_order" \| "shipment" \| "delivery", sourceId }`; `holdEscrowFor(src, …)`, `releaseEscrow(src, receipt)`, `txnFor(src)` | api.ts | Logistics, Delivery, Market |
| `requestSuspension(partnerIdOrRef, reason, evidence[], { source, severe })` → `{ outcome: warned \| suspended \| already_suspended \| banned \| not_found, standing }` | api.ts | Logistics, Market |
| `reinstate(partnerIdOrRef, reason, { source })` → `{ outcome: reinstated \| already_active \| banned \| not_found, standing }` | api.ts | Logistics, Market |
| `connectPartners(repo)` — call once before reading standings (loads `partnerDocs`; idempotent) | api.ts | everyone |
| `PartnerStandingV1.limits` (added) = `{ maxOrderValue: Units \| null, maxOpenOrders: number \| null }` while on probation, else null; `probationCaps(kind)`; `checkProbationCaps(ref, { orderValue, openOrders })` → `{ ok, reason: max_order_value \| max_open_orders \| null, limits }` | api.ts (+ `partner_standing()` in SQL) | Market, Logistics |
| `openDisputeFor(src, { openedBy, against, reason, claimed, description, by })` → the dispute on that source's transaction (null before delivery / without a transaction; an open one is returned as is) | api.ts | Market, Logistics |
| `confirmReceipt(src, { method: "grn", grnRef, by })` — the Goods Received Note as the receipt proof (`grnRef` required; stored on the receipt) | api.ts | Market |

`requestSuspension` goes through the warning policy: it is a warning carrying the source and evidence; suspension
follows when active warnings exceed `warningsBeforeSuspend` of the kind, or at once when `severe` **and** evidence is
attached. `reinstate` accepts an open suspension appeal (with the reason) and lifts the suspension; bans are never
lifted through the API. Both write audit lines (`suspension.requested`, `warning.issued`, `status.suspended`,
`status.reinstated`).

`PartnerRef = { kind: PartnerKind; refId: string }` where `refId` is the id the owning team uses (market supplier id,
lgx carrier id, restaurant id). Versioned (`V1`): fields are only ever added.

Lifecycle (status) and tier are two separate axes:

```
status:  draft → submitted → under_review ⇄ info_requested → active | rejected        (withdrawn from any pre-active)
         active → suspended → active | banned          (suspended/banned are statuses, tier is kept for history)
tier (supplier / shipping / delivery / driver):  probation → approved → gold   (demotion one step at a time)
level (restaurant):                               trial → verified → partner → chain
```

Money = Units (1 EGP = 100 000). Percentages in bp where stored. Times ISO, displayed Africa/Cairo.
Every row carries `org_id` (= the partner record's own id for partner-owned rows, or the restaurant id) and
`branch_id` (nullable: partners are org-level; restaurant rows may carry a branch).

Roles: `platform` (Sufra staff, role `platform_admin`, PIN 0000 in the demo), `owner`, `admin`, `manager`,
`accountant` (restaurant side), `supplier`, `carrier` (shipping / delivery company), `driver` (independent), `guest`
(public applicant).

Storage: one table `partner_docs` (kind-tagged rows, like `cc_docs` / `lgx_docs`) + private bucket `partner-docs`
(migration `0161_partners.sql`). The state lives on the shared data layer, collection `partnerDocs`
(LocalAdapter IndexedDB in the demo, SupabaseAdapter + RLS in the cloud); see "Data, security, storage".

---

## H1. Applications — التقديم (public sign-up + in-app)

### Capabilities

**H1.1 Partner-type picker — اختيار نوع الشريك**
- Does: AR «اختار انت مين: مورّد، شركة شحن، شركة دليفري، سوّاق مستقل، مطعم» · EN pick who you are; each card lists criteria and documents before starting.
- Who: guest, platform.
- Data: `kind: PartnerKind`, `source: "web" | "app" | "invite"`, `inviteCode?`, `utm?`.
- States: none (entry). → creates `draft` application.
- Settings: `apply.enabled` per kind.
- Rules: disabled kinds show "التقديم مقفول مؤقتاً"; invite code pre-selects kind.
- Permissions: public.
- Notify: none.
- Audit: `application.created` (source, device).
- KPIs: picker → start conversion per kind (funnel step 0).
- UI: 5 cards (2-col on 360px), criteria accordion, RTL; empty n/a; offline: cached criteria.
- Smart: suggests the kind from the words typed in "ما الذي تقدّمه؟" (e.g. «عربية نصف نقل» → delivery/driver).

**H1.2 Multi-step wizard — معالج متعدد الخطوات**
- Does: AR خطوات: البيانات ← المستندات ← مناطق الخدمة ← الأصناف/المركبات ← البنك ← الشروط ← مراجعة · EN guided steps with per-step validation.
- Who: guest, supplier, carrier, driver, owner (restaurant).
- Data: `PartnerApplication { id, kind, status, step, profile, categories, vehicles, areas, bank, docs, terms, quiz, otp, createdAt, updatedAt, submittedAt, resumeCode }`.
- States: `draft` (editable) → `submitted` (locked) ; `info_requested` reopens only the requested fields.
- Settings: steps per kind from `stepsFor(kind)`; `apply.minVehicles`.
- Rules: next disabled until step valid; back never loses data; phone `01[0125]xxxxxxxx`; tax id 9 digits; national id 14 digits with birth-date/governorate checksum.
- Permissions: applicant (resume code) or platform.
- Notify: none per step; submit → H1.10.
- Audit: `application.step_saved` (step, fields changed — names only, never values of bank/ID).
- KPIs: drop-off per step.
- UI: progress bar with step names, sticky footer buttons on phone, inline errors, keyboard-safe on 360px.
- Smart: estimated "time left" from remaining required fields.

**H1.3 Document upload slots — خانات رفع المستندات**
- Does: AR خانة لكل مستند مطلوب (بطاقة وش وضهر، رخصة قيادة، رخصة مركبة، فيش وتشبيه، صورة، سجل تجاري، بطاقة ضريبية، شهادة صحية…) · EN one slot per required document with expiry date.
- Who: applicant, platform (review).
- Data: `PartnerDocument { slot, fileName, mime, size, path, uploadedAt, expiresAt, issuedAt, status, note }`; path = `partner-docs/<partnerId>/<slot>/<uuid>.<ext>` (private bucket).
- States: `missing → uploaded → accepted | rejected → (re-upload) uploaded`; `accepted → expiring (≤30d) → expired`.
- Settings: `apply.maxFileMb` (8), `apply.allowedMime`, required slots per kind, `docs.criminalRecordMaxAgeDays` (90).
- Rules: فيش وتشبيه older than 90 days is refused; expiry in the past refused; images compressed client-side; one file per slot (replace keeps history).
- Permissions: upload = applicant; view = applicant + platform via signed URL (5 min TTL), never public.
- Notify: rejected doc → WhatsApp/SMS «المستند محتاج يتعاد».
- Audit: `doc.uploaded`, `doc.accepted`, `doc.rejected` (reason), `doc.viewed` (who).
- KPIs: % applications with all docs; average re-uploads.
- UI: drop zone + camera capture on phones, thumbnail, size/progress, error per slot, "needs owner setup: SUPABASE_SERVICE_ROLE_KEY" when cloud signing is unavailable (local demo keeps a data-less stub).
- Smart: blur/darkness heuristic warns "الصورة مش واضحة" before upload.

**H1.4 Service areas on a map — مناطق الخدمة على الخريطة**
- Does: AR اختار المحافظات/الأحياء أو ارسم دائرة حوالين نقطة · EN pick governorates/districts or a radius around a base point.
- Who: supplier, carrier, driver, restaurant (branches).
- Data: `ServiceArea { governorate, district?, center?: LatLng, radiusKm? }[]`, `base: LatLng`.
- States: n/a (part of draft).
- Settings: `apply.serviceAreaMode` (both), `apply.maxServiceRadiusKm` (40; drivers 15).
- Rules: at least one area; radius capped; base must be inside Egypt bbox (lat 22–31.7, lng 24.7–36.9).
- Permissions: applicant.
- Notify: none.
- Audit: in step save.
- KPIs: coverage heat (admin), gaps where demand > partners.
- UI: Leaflet map + governorate chips; fallback list when map tiles fail (offline).
- Smart: suggests areas with the biggest partner shortage ("منطقة محتاجة سوّاقين").

**H1.5 Categories & vehicles — الأصناف والمركبات**
- Does: AR المورّد يختار أصنافه، شركات الشحن والسوّاقين يضيفوا المركبات (نوع، لوحة، حمولة، مبرّد) · EN catalogue categories for suppliers; fleet list for carriers/drivers.
- Who: supplier, carrier, driver.
- Data: `categories: string[]`; `Vehicle { type: "motorbike"|"car"|"van"|"pickup"|"truck"|"chilled_van"|"bicycle", plate, capacityKg, chilled, licenceExpiresAt }`.
- States: n/a.
- Settings: `apply.minVehicles` (shipping 2, delivery 3, driver 1), allowed vehicle types per kind.
- Rules: Egyptian plate format (letters + digits) loose check; duplicate plate across partners → risk flag.
- Permissions: applicant.
- Notify: none.
- Audit: step save.
- KPIs: fleet capacity per governorate (admin).
- UI: repeatable rows, chips.
- Smart: chilled vehicle suggested when supplier categories include meat/dairy/frozen.

**H1.6 Bank details (masked) — بيانات البنك (مخفية)**
- Does: AR رقم الحساب/IBAN أو محفظة/InstaPay يتعرض مخفي بعد الحفظ · EN payout account stored and always shown masked.
- Who: applicant, platform (finance).
- Data: `bank { method: "bank"|"wallet"|"instapay", bankName, holder, accountLast4, accountHash, iban? (EG + 27 digits, stored server-side only) }`.
- States: `unverified → verified (penny test / bank letter) → changed (re-verify)`.
- Settings: `apply.bankRequired` (restaurants false), `apply.walletAllowed` (true).
- Rules: holder name must match legal/ID name (fuzzy); hash (SHA-256 of normalised number) used for duplicate detection; full number never returned to the client after save.
- Permissions: applicant edits; platform sees last 4 only.
- Notify: bank changed → WhatsApp to the partner's phone (anti-takeover).
- Audit: `bank.changed` (last4 before/after).
- KPIs: % verified.
- UI: masked field `•••• 1234`, "تغيير" button.
- Smart: same hash on two partners → fraud flag (H6.4).

**H1.7 Terms e-acceptance — قبول الشروط إلكترونياً**
- Does: AR قبول الشروط بنسخة وتاريخ ووقت والجهاز · EN versioned e-acceptance with timestamp.
- Who: applicant.
- Data: `terms { version, acceptedAt, method: "checkbox+otp", device, name }`.
- States: `not_accepted → accepted(version)`; new platform version → `re_accept_required`.
- Settings: `apply.termsVersion` (2026-12-01).
- Rules: submit blocked without the current version; the text shown is the version's text; re-accept within 14 days of a new version or status gets a warning.
- Permissions: applicant.
- Notify: new terms version → in-app + WhatsApp.
- Audit: `terms.accepted` (version, at, device).
- KPIs: % on latest version.
- UI: scroll box + checkbox + typed full name.
- Smart: shows a 3-line plain summary of changes vs previous version.

**H1.8 Save & resume — حفظ واستكمال**
- Does: AR كل خطوة بتتحفظ، وتقدر تكمل بكود استكمال أو برقم الموبايل · EN autosave and resume by code/phone.
- Who: applicant.
- Data: `resumeCode` (8 chars, no ambiguous letters), `updatedAt`.
- States: `draft` (alive) → `expired` after `apply.draftTtlDays`.
- Settings: `apply.draftTtlDays` (30), `apply.nudgeAfterHours` (24).
- Rules: autosave debounced 800 ms; offline saves locally and syncs later; two tabs → last write wins per field.
- Permissions: resume code holder **and** the mobile on the application, proven by an SMS code. Local demo: code +
  mobile + the demo code (`DEMO_OTP`). Cloud: Supabase phone OTP, then `/api/partners` action `resume` checks the code,
  the confirmed phone (last 10 digits) against `profile.phone`, the status (draft / info_requested) and
  `apply.draftTtlDays`; rate limited per client (5, then 1/min) and per code (5, then 1 / 10 min); any mismatch → the
  same 404. Without `SMS_PROVIDER_KEY` the card says "needs owner setup" and the draft stays on its device.
  A `/join/<kind>?resume=CODE` link opens the resume card with the code filled in.
- Notify: nudge (Smart) after 24h idle.
- Audit: `application.resumed`.
- KPIs: resumed drafts %, completion after nudge.
- UI: "اتحفظ ✓" indicator, resume screen.
- Smart: nudges (S.4).

**H1.9 Phone OTP — تأكيد الموبايل**
- Does: AR كود على الموبايل قبل الإرسال · EN phone ownership check.
- Who: applicant.
- Data: `otp { phone, verifiedAt, attempts }`.
- States: `unverified → code_sent → verified | locked (5 tries)`.
- Settings: `apply.requireOtp` (true).
- Rules: resend after 60 s; demo code `000000` when SMS is not configured ("needs owner setup: SMS_PROVIDER / WHATSAPP_TOKEN").
- Permissions: applicant.
- Notify: SMS/WhatsApp code.
- Audit: `otp.verified`.
- KPIs: OTP success rate.
- UI: 6-box OTP input.
- Smart: auto-reads code (WebOTP) where supported.

**H1.10 Submit & receipt — الإرسال والإيصال**
- Does: AR إرسال الطلب ورقم متابعة وموعد الرد المتوقع · EN submit, get a tracking number and expected answer time.
- Who: applicant.
- Data: `code` (P-000123), `submittedAt`, `slaDueAt`.
- States: `draft → submitted` (auto checks run) → `under_review`.
- Settings: `review.slaHours`.
- Rules: all required steps valid; auto checks run synchronously; duplicates may block per `review.duplicateAction`.
- Permissions: applicant.
- Notify: WhatsApp/SMS receipt with code + status link.
- Audit: `application.submitted`.
- KPIs: submissions/day per kind.
- UI: success screen with status link.
- Smart: if auto-approve applies, the answer is instant (S.2).

**H1.11 Driver quiz — الاختبار القصير**
- Does: AR 8 أسئلة عن السلامة والتعامل مع الأكل والعميل · EN short safety/food-handling quiz.
- Who: driver (and delivery-company riders).
- Data: `quiz { answers: number[], score, passed, at, attempts }`.
- States: `not_taken → passed | failed (retry after 24h, max 3)`.
- Settings: `apply.quizPassPct` (80).
- Rules: questions shuffled; time limit 10 min.
- Permissions: applicant.
- Notify: none.
- Audit: `quiz.taken` (score).
- KPIs: pass rate.
- UI: one question per screen on phone.
- Smart: weak topics added to the welcome guide.

**H1.12 Public landing on sufra-web — صفحة «اشتغل مع سُفرة»**
- Does: AR صفحة عامة بمعايير القبول والمستندات والمستويات والمزايا لكل نوع · EN public criteria & benefits page linking to the wizard.
- Who: guest.
- Data: static copy + criteria from `checklist.ts` (mirrored).
- States: n/a.
- Settings: n/a (reads kinds enabled).
- Rules: links to `/app/join/<kind>`.
- Permissions: public.
- Notify: none.
- Audit: none.
- KPIs: landing → start.
- UI: sufra-web BizPage chrome, RTL, 360px.
- Smart: FAQ answers the top questions per kind.

### Settings (H1)

| Name | Type | Default | Scope |
| --- | --- | --- | --- |
| apply.enabled | boolean | true | platform × kind |
| apply.draftTtlDays | number | 30 | platform |
| apply.requiredDocs | DocSlot[] | per kind (checklist.ts) | platform × kind |
| apply.maxFileMb | number | 8 | platform |
| apply.allowedMime | string[] | jpeg, png, webp, pdf | platform |
| apply.serviceAreaMode | "governorates" \| "radius" \| "both" | both | platform × kind |
| apply.maxServiceRadiusKm | number | 40 (driver 15) | platform × kind |
| apply.termsVersion | string | 2026-12-01 | platform |
| apply.requireOtp | boolean | true | platform × kind |
| apply.bankRequired | boolean | true (restaurant false) | platform × kind |
| apply.walletAllowed | boolean | true | platform × kind |
| apply.minVehicles | number | shipping 2 · delivery 3 · driver 1 · others 0 | platform × kind |
| apply.quizPassPct | number | 80 | platform × kind |
| apply.nudgeAfterHours | number | 24 | platform |
| docs.criminalRecordMaxAgeDays | number | 90 | platform |

---

## H2. Verification & acceptance — التحقق والقبول

**H2.1 Checklist per partner type — قائمة تحقق لكل نوع**
- Does: AR قائمة بنود لازم المراجع يعلّم عليها (مستندات، مكالمة، زيارة للمورّد…) · EN reviewer checklist per kind.
- Who: platform.
- Data: `ChecklistItem { id, label, required, auto?: CheckId }`; `review.ticks: Record<id, { by, at }>`.
- States: item `open → ticked`.
- Settings: checklist per kind (`checklistFor(kind)`).
- Rules: approve disabled until required items ticked or auto-passed.
- Permissions: `platform.admin`.
- Notify: none.
- Audit: `review.ticked`.
- KPIs: time per item.
- UI: grouped list with auto items pre-ticked.
- Smart: reviewer hints ("نفس البنك متسجّل لشريك تاني").

**H2.2 Automatic checks — الفحوص التلقائية**
- Does: AR OTP، صيغة الرقم الضريبي، الرقم القومي، التكرار، منطقية الموقع، اكتمال المستندات وصلاحيتها، البنك · EN automated checks on submit.
- Who: system; platform sees results.
- Data: `AutoCheck { id: "otp"|"tax_format"|"national_id"|"duplicate_phone"|"duplicate_tax"|"duplicate_bank"|"duplicate_plate"|"geo_sanity"|"docs_complete"|"doc_validity"|"bank_format"|"quiz", result: "pass"|"warn"|"fail", detail }`.
- States: `pending → pass|warn|fail`, re-run on any change.
- Settings: `review.duplicateAction`, `review.geoMaxKmFromGovernorate`.
- Rules: national id: 14 digits, century digit 2/3, valid birth date, governorate code in the official list; geo: base point within N km of the chosen governorate's centre.
- Permissions: system.
- Notify: fail → applicant sees what to fix.
- Audit: `checks.ran`.
- KPIs: fail rate per check.
- UI: green/amber/red rows.
- Smart: feeds risk score.

**H2.3 Duplicate detection — كشف التكرار**
- Does: AR نفس الموبايل/الرقم الضريبي/الرقم القومي/الحساب البنكي/اللوحة على أكتر من شريك · EN cross-partner duplicate matching.
- Who: system, platform.
- Data: normalised keys + hashes; `matches: { field, partnerId }[]`.
- States: n/a.
- Settings: `review.duplicateAction` (flag | block, default flag).
- Rules: a rejected/banned match counts double in risk; same person may hold driver + restaurant (allowed, flagged info).
- Permissions: platform.
- Notify: none.
- Audit: in checks.
- KPIs: duplicates caught.
- UI: linked partner chips.
- Smart: collusion graph input (H6.5).

**H2.4 Manual review queue with SLA — طابور المراجعة**
- Does: AR طابور الطلبات بمؤقت SLA، الأقدم/الأخطر أولاً، توزيع على المراجعين · EN SLA-timed queue with assignment.
- Who: platform.
- Data: `review { assignee, openedAt, slaDueAt, priority }`.
- States: `unassigned → assigned → decided`; SLA `ok → due_soon (<25%) → overdue`.
- Settings: `review.slaHours` (48; driver 24), `admin.autoAssign` (round_robin).
- Rules: SLA paused while `info_requested`; sorted by overdue, risk desc, age.
- Permissions: `platform.admin`.
- Notify: overdue → platform alert.
- Audit: `review.assigned`.
- KPIs: median time to decision, % within SLA.
- UI: table on desktop, cards on phone, filter by kind/state.
- Smart: priority = SLA pressure × risk.

**H2.5 Request-more-info loop — طلب بيانات إضافية**
- Does: AR المراجع يطلب مستند/تصحيح والمتقدّم يرد، بحد أقصى جولات · EN info request round-trips.
- Who: platform → applicant.
- Data: `InfoRequest { at, by, items: string[], message, answeredAt? }`.
- States: `under_review → info_requested → under_review` (answered) | `withdrawn` (TTL passed).
- Settings: `review.infoRequestTtlDays` (7), `review.maxInfoRounds` (3).
- Rules: only listed fields unlock; after max rounds the case must be decided.
- Permissions: platform requests; applicant answers.
- Notify: WhatsApp/SMS with link; reminder at day 3 and 6.
- Audit: `review.info_requested`, `review.info_answered`.
- KPIs: rounds per approval.
- UI: banner in wizard listing what's needed.
- Smart: suggested message per failed check.

**H2.6 Approve / reject with reasons — قبول ورفض بأسباب**
- Does: AR قرار بأسباب من قائمة + ملاحظة، والرفض بفترة انتظار قبل التقديم تاني · EN decision with coded reasons.
- Who: platform.
- Data: `decision { outcome, reasons: ReasonCode[], note, by, at, secondBy? }`.
- States: `under_review → active (tier = probation / level = trial) | rejected`.
- Settings: `review.rejectCooldownDays` (30), `review.fourEyesAboveRisk` (60), `review.minScoreToApprove` (60).
- Rules: risk ≥ fourEyes → two different reviewers; score < min → needs a written note.
- Permissions: `platform.admin`.
- Notify: approval/rejection WhatsApp + email with reasons.
- Audit: `review.decided` (before/after status).
- KPIs: approval rate per kind, reasons histogram.
- UI: decision dialog.
- Smart: suggested outcome from score & risk.

**H2.7 Acceptance scoring rubric — درجة القبول**
- Does: AR درجة من 100 من المستندات والفحوص والخبرة والتغطية والاختبار · EN weighted acceptance score.
- Who: system, platform.
- Data: `ScoreBreakdown { total, parts: { key, weight, got }[] }`.
- States: recomputed on any change.
- Settings: `review.rubricWeights` per kind.
- Rules: weights normalised to 100; a failed hard check caps the score at 40.
- Permissions: platform sees; applicant sees only "مكتمل X%".
- Notify: none.
- Audit: none (derived).
- KPIs: score distribution vs later tier.
- UI: bar breakdown.
- Smart: calibration report (score vs 90-day performance).

**H2.8 Auto-approve low risk — قبول تلقائي**
- Does: AR لو الدرجة عالية والمخاطرة قليلة والإعداد مفعّل، الطلب يتقبل فوراً تحت التجربة · EN instant approval when enabled.
- Who: system.
- Data: `decision.by = "auto"`.
- States: `submitted → active(probation)`.
- Settings: `review.autoApprove` (false), `review.autoApproveMinScore` (80), `review.autoApproveMaxRisk` (25).
- Rules: never for restaurants asking credit > trial, never when any check fails or duplicates exist.
- Permissions: system; platform can revert within 7 days.
- Notify: welcome message.
- Audit: `review.auto_approved`.
- KPIs: auto-approved share, their 30-day incident rate.
- UI: "اتقبل تلقائي" badge.
- Smart: S.2.

**H2.9 Document review — مراجعة المستندات**
- Does: AR فتح المستند برابط مؤقت وقبوله أو رفضه بسبب · EN per-document accept/reject.
- Who: platform.
- Data: doc status, note.
- States: `uploaded → accepted | rejected`.
- Settings: signed URL TTL 300 s.
- Rules: viewing logs an audit; rejection reopens that slot.
- Permissions: `platform.admin`.
- Notify: rejection → applicant.
- Audit: `doc.viewed`, `doc.accepted/rejected`.
- KPIs: rejection reasons.
- UI: side sheet viewer.
- Smart: expiry date read from the filename/date hint.

**H2.10 Reviewer notes & history — ملاحظات وسجل**
- Does: AR سجل كامل لكل طلب (مين عمل إيه وإمتى) · EN case timeline.
- Who: platform.
- Data: `events: { at, by, action, data }[]`.
- States: append-only.
- Settings: `admin.auditRetentionDays` (730).
- Rules: never edited.
- Permissions: platform.
- Notify: none.
- Audit: is the audit.
- KPIs: n/a.
- UI: vertical timeline.
- Smart: n/a.

**H2.11 Restaurant verification — توثيق المطعم**
- Does: AR المطعم بيبدأ تجريبي، ويبقى موثّق بعد السجل التجاري والبطاقة الضريبية وأول طلبات مدفوعة · EN restaurant KYB to "verified".
- Who: owner, platform.
- Data: restaurant docs (commercial registry, tax card, health licence).
- States: `trial → verified` on docs accepted + 3 paid orders.
- Settings: `tiers.restaurant.verifiedAfterOrders` (3).
- Rules: credit only from verified.
- Permissions: owner uploads; platform reviews.
- Notify: level change.
- Audit: `level.changed`.
- KPIs: verified share.
- UI: in /trust.
- Smart: credit preview "لو اتوثقت هيبقى حدك X".

### Settings (H2)

| Name | Type | Default | Scope |
| --- | --- | --- | --- |
| review.slaHours | number | 48 (driver 24) | platform × kind |
| review.autoApprove | boolean | false | platform × kind |
| review.autoApproveMinScore | number | 80 | platform × kind |
| review.autoApproveMaxRisk | number | 25 | platform × kind |
| review.minScoreToApprove | number | 60 | platform × kind |
| review.fourEyesAboveRisk | number | 60 | platform |
| review.infoRequestTtlDays | number | 7 | platform |
| review.maxInfoRounds | number | 3 | platform |
| review.duplicateAction | "flag" \| "block" | flag | platform |
| review.geoMaxKmFromGovernorate | number | 60 | platform |
| review.rejectCooldownDays | number | 30 | platform × kind |
| review.rubricWeights | Record<part, number> | per kind (scoring.ts) | platform × kind |
| admin.autoAssign | "off" \| "round_robin" | round_robin | platform |

---

## H3. Tiers & lifecycle — المستويات ودورة الحياة

**H3.1 Tier ladder — سلّم المستويات**
- Does: AR تحت التجربة ← معتمد ← ذهبي (وللمطاعم تجريبي ← موثّق ← شريك ← سلسلة) · EN tier ladder per kind.
- Who: system, platform, partner (sees).
- Data: `tier`, `tierSince`, `tierHistory: TierEvent[]`.
- States: see §0.
- Settings: `tiers.*`.
- Rules: one step per evaluation; gold needs ≥ 3 months.
- Permissions: platform can override with reason.
- Notify: promotion/demotion message.
- Audit: `tier.changed` (before/after, cause).
- KPIs: tier distribution.
- UI: tier badge (Arabic names).
- Smart: S.9 tier forecast.

**H3.2 KPI engine — مؤشرات الأداء**
- Does: AR نسبة الالتزام بالمواعيد، الإلغاء، الشكاوى لكل 100، التقييم، الالتزام بالدفع (للمطاعم) · EN rolling KPI window.
- Who: system.
- Data: `PartnerKpis { jobs, onTimePct, cancelPct, complaintsPer100, rating, ratingCount, paymentPunctualityPct, disputesLostPct, windowDays }`.
- States: recomputed nightly / on event.
- Settings: `tiers.reviewWindowDays` (30).
- Rules: < 5 jobs → "مش كفاية بيانات", no demotion.
- Permissions: partner sees own; platform all.
- Notify: none.
- Audit: none (derived).
- KPIs: is the KPI.
- UI: KPI tiles with thresholds.
- Smart: trend arrows.

**H3.3 Promotion — الترقية**
- Does: AR ترقية تلقائية لما المؤشرات تعدّي حد المستوى التالي · EN auto promotion.
- Who: system.
- Data: `TierEvent { from, to, cause: "kpi"|"manual"|"probation_end", at }`.
- States: probation → approved after `probationDays` + `probationMinJobs` + approved thresholds; approved → gold on gold thresholds.
- Settings: `tiers.probationDays`, `tiers.probationMinJobs`, `tiers.approvedMin`, `tiers.goldMin`.
- Rules: no promotion while suspended or with an open warning.
- Permissions: system.
- Notify: congratulation.
- Audit: yes.
- KPIs: promotions/month.
- UI: progress bars to next tier.
- Smart: "باقيلك 6 مشاوير وتبقى معتمد".

**H3.4 Demotion with grace — النزول بمهلة**
- Does: AR لو المؤشرات نزلت تحت الحد لمدة المهلة، المستوى ينزل درجة · EN demotion after grace.
- Who: system.
- Data: `belowSince?`.
- States: approved → probation, gold → approved.
- Settings: `tiers.demoteGraceDays` (14).
- Rules: grace restarts when back above.
- Permissions: system.
- Notify: heads-up at grace start, then on demotion.
- Audit: yes.
- KPIs: demotions.
- UI: amber banner with days left.
- Smart: tells which KPI to fix.

**H3.5 Warnings — الإنذارات**
- Does: AR إنذارات قبل الإيقاف (أول وتاني) بسبب واضح · EN warnings before suspension.
- Who: system, platform.
- Data: `Warning { id, at, reason, kpi?, expiresAt, acknowledgedAt? }`.
- States: `active → acknowledged → expired (90d)`.
- Settings: `tiers.warningsBeforeSuspend` (2), `tiers.warningTtlDays` (90).
- Rules: severe violations (fraud, food safety) skip warnings.
- Permissions: platform issues; partner acknowledges.
- Notify: WhatsApp + in-app.
- Audit: `warning.issued`.
- KPIs: warnings/partner.
- UI: list in portal.
- Smart: auto-warning when KPI crosses a critical threshold.

**H3.6 Suspension — الإيقاف**
- Does: AR إيقاف مؤقت (موقوف) بمدة وسبب، ميقدرش يستقبل شغل جديد · EN timed suspension; consumers see `canTransact=false`.
- Who: system, platform.
- Data: `Suspension { at, until, reason, by }`.
- States: `active → suspended → active (until passed / lifted) | banned`.
- Settings: `tiers.suspendDays` (7).
- Rules: open jobs continue; new jobs blocked; escrow payouts for disputes frozen.
- Permissions: platform; system after warnings.
- Notify: WhatsApp + email.
- Audit: `status.suspended`.
- KPIs: suspended count.
- UI: red banner with until-date and appeal button.
- Smart: n/a.

**H3.7 Ban — الحظر**
- Does: AR حظر نهائي بعد عدد إيقافات أو مخالفة جسيمة · EN permanent ban.
- Who: platform (system proposes).
- Data: `bannedAt, reason`.
- States: `suspended → banned`.
- Settings: `tiers.banAfterSuspensions` (3 in 365 days).
- Rules: ban needs a platform user (never automatic), four-eyes.
- Permissions: `platform.admin`.
- Notify: email.
- Audit: yes.
- KPIs: bans.
- UI: confirm with typed reason.
- Smart: duplicates of banned partners flagged at apply.

**H3.8 Appeal flow — التظلّم**
- Does: AR الشريك يتظلّم من إيقاف/نزول/رفض خلال مدة، والمنصة ترد خلال SLA · EN appeals with SLA.
- Who: partner → platform.
- Data: `Appeal { id, target: "suspension"|"demotion"|"rejection"|"warning"|"dispute", message, evidence, at, status, decidedAt, decision }`.
- States: `open → accepted | rejected`.
- Settings: `tiers.appealWindowDays` (7), `tiers.appealSlaHours` (72).
- Rules: one appeal per target.
- Permissions: partner opens; platform decides.
- Notify: decision message.
- Audit: yes.
- KPIs: appeal success rate.
- UI: form in portal; queue in admin.
- Smart: n/a.

**H3.9 Document expiry & re-verification — انتهاء المستندات**
- Does: AR تذكير قبل انتهاء الرخص/الفيش بـ30/14/3 يوم، وبعد الانتهاء إنذار ثم إيقاف · EN expiry reminders and enforcement.
- Who: system, partner.
- Data: doc `expiresAt`.
- States: `valid → expiring → expired → (grace) → suspended`.
- Settings: `tiers.docExpiryReminderDays` ([30,14,3]), `tiers.expiredDocGraceDays` (7), `tiers.expiredDocAction` (suspend).
- Rules: re-upload resets to `uploaded` → review.
- Permissions: system.
- Notify: WhatsApp/SMS at each reminder.
- Audit: `doc.expired`.
- KPIs: expiring this month.
- UI: list in portal + admin.
- Smart: batch reminders in quiet hours window.

**H3.10 Restaurant levels — مستويات المطاعم**
- Does: AR تجريبي ← موثّق ← شريك (3 شهور + دفع منتظم 95%) ← سلسلة (3 فروع+) · EN restaurant level rules.
- Who: system, owner.
- Data: level, branches, months active, punctuality.
- States: as §0; demotes partner → verified on punctuality < 85% for grace.
- Settings: `tiers.restaurant.*`.
- Rules: credit limit follows level (H4.8).
- Permissions: owner sees.
- Notify: level change.
- Audit: yes.
- KPIs: level distribution.
- UI: /trust.
- Smart: next-level checklist.

**H3.11 Manual override — تعديل يدوي**
- Does: AR المنصة تقدر تغيّر المستوى أو الحالة بسبب مكتوب · EN override with reason.
- Who: platform.
- Data: TierEvent cause manual.
- States: any → any allowed by `canTransition`.
- Settings: `admin.policyChangeNeedsTwo` (applies to bans).
- Rules: reason ≥ 10 chars.
- Permissions: `platform.admin`.
- Notify: partner.
- Audit: yes.
- KPIs: overrides count.
- UI: dialog.
- Smart: n/a.

### Settings (H3)

| Name | Type | Default | Scope |
| --- | --- | --- | --- |
| tiers.probationDays | number | 30 (driver 14) | platform × kind |
| tiers.probationMinJobs | number | 10 | platform × kind |
| tiers.probationCaps | { maxOrderValue, maxOpenOrders } | supplier 25 000 EGP / 5 · shipping 100 000 / 10 · delivery co 20 000 / 15 · driver 5 000 / 2 · restaurant none | platform × kind |
| tiers.approvedMin | Thresholds | onTime 90, cancel ≤ 5, rating ≥ 4.2, complaints ≤ 3/100 | platform × kind |
| tiers.goldMin | Thresholds | onTime 97, cancel ≤ 2, rating ≥ 4.7, complaints ≤ 1/100, jobs ≥ 100, months ≥ 3 | platform × kind |
| tiers.reviewWindowDays | number | 30 | platform |
| tiers.demoteGraceDays | number | 14 | platform |
| tiers.warningsBeforeSuspend | number | 2 | platform × kind |
| tiers.warningTtlDays | number | 90 | platform |
| tiers.suspendDays | number | 7 | platform × kind |
| tiers.banAfterSuspensions | number | 3 | platform |
| tiers.appealWindowDays | number | 7 | platform |
| tiers.appealSlaHours | number | 72 | platform |
| tiers.docExpiryReminderDays | number[] | [30, 14, 3] | platform |
| tiers.expiredDocGraceDays | number | 7 | platform |
| tiers.expiredDocAction | "warn" \| "suspend" | suspend | platform × kind |
| tiers.restaurant.verifiedAfterOrders | number | 3 | platform |
| tiers.restaurant.partnerAfterMonths | number | 3 | platform |
| tiers.restaurant.partnerMinPunctuality | number | 95 | platform |
| tiers.restaurant.chainMinBranches | number | 3 | platform |

---

## H4. Trust — الثقة (ratings, receipt, disputes, ledger, escrow, credit)

**H4.1 Two-way ratings after real transactions — تقييم متبادل بعد معاملة حقيقية**
- Does: AR التقييم مسموح بس بعد معاملة مكتملة واستلام مؤكد، الطرفين يقيّموا بعض · EN verified two-way ratings.
- Who: restaurant ↔ supplier, restaurant ↔ carrier/driver, supplier ↔ carrier.
- Data: `Rating { id, txnId, from: PartnerRef, to: PartnerRef, stars 1..5, tags[], comment, at, revealedAt }`.
- States: `hidden (blind) → revealed` (both rated or window ended).
- Settings: `trust.ratingWindowDays` (7), `trust.blindRatings` (true), `trust.minRatingsToShow` (5).
- Rules: one per side per transaction; no rating for cancelled txns; can't rate self; edits within 24 h only.
- Permissions: parties of the txn.
- Notify: "قيّم المورد" push after receipt.
- Audit: `rating.created`.
- KPIs: average, count, distribution; Bayesian average shown (prior 4.5 × 5).
- UI: stars + quick tags.
- Smart: manipulation detection (H6.4).

**H4.2 Proof of receipt — إثبات الاستلام**
- Does: AR الاستلام بكود OTP أو QR أو توقيع أو صورة مع الموقع والوقت · EN proof-of-receipt model.
- Who: restaurant (receiver), carrier/driver.
- Data: `Receipt { method: "otp"|"qr"|"signature"|"photo", at, by, geo?, photo?, shortItems? }`.
- States: txn `delivered → received` (confirmed) | `auto_received` (silent after N hours) | `disputed`.
- Settings: `trust.receiptMethods` (otp + photo; suppliers also grn = Market's Goods Received Note, number kept in `receipt.grnRef`), `trust.autoConfirmReceiptHours` (24).
- Rules: receipt with short items → partial release + auto dispute.
- Permissions: receiver confirms; driver captures.
- Notify: supplier gets "اتسلّم".
- Audit: `txn.received`.
- KPIs: auto-confirm share.
- UI: confirm sheet.
- Smart: geo mismatch > 300 m flagged.

**H4.3 Escrow / hold–release state machine — الضمان حتى الاستلام**
- Does: AR فلوس الطلب محجوزة عند سُفرة لحد تأكيد الاستلام، بعدها تتحول للمورد · EN escrow until receipt.
- Who: system, restaurant, supplier, platform.
- Data: `Escrow { id, txnId, amount, held, released, refunded, state, events[] }`.
- States: `pending_funding → held → release_scheduled → released`; `held → frozen (dispute) → released | refunded | split`; `pending_funding → cancelled`; `held → refunded` (cancel before dispatch).
- Settings: `trust.escrow.enabled` (true for supplier orders), `trust.escrow.releaseDelayHours` (probation 24, approved 0, gold 0).
- Rules: release ≤ held; refund + release = held; partial release on short receipt; frozen while dispute open.
- Permissions: system; platform may force release/refund with reason.
- Notify: supplier on release.
- Audit: every transition.
- KPIs: money held, avg hold time.
- UI: escrow timeline chip.
- Smart: release forecast date in supplier portal.

**H4.4 Disputes with timeline — النزاعات بمواعيد**
- Does: AR فتح نزاع خلال 48 ساعة من الاستلام، الطرف التاني يرد خلال 24 ساعة، تصعيد للمنصة بعد 48، قرار خلال 72 · EN SLA-bound disputes.
- Who: restaurant, supplier, carrier, driver, platform.
- Data: `Dispute { id, code, txnId, openedBy, against, reason, claimed, status, deadlines { respondBy, escalateAt, decideBy }, timeline[], evidence[] }`.
- States: `open → responded → resolved (agreed)`; `open → escalated (no reply 24h / disagreement after 48h) → decided`; `decided → appealed → final`.
- Settings: `trust.dispute.openWindowHours` (48), `respondHours` (24), `escalateHours` (48), `decideHours` (72).
- Rules: escrow frozen for the claimed amount; claim ≤ txn value; one open dispute per txn.
- Permissions: parties; platform arbitrates.
- Notify: each deadline.
- Audit: each step.
- KPIs: disputes per 100 txns, % decided in 72 h.
- UI: timeline with deadlines countdown.
- Smart: suggested settlement from similar cases.

**H4.5 Evidence — الأدلة**
- Does: AR صور، فيديو، فواتير، رسائل؛ كل دليل بتاريخه ومين رفعه · EN evidence locker.
- Who: parties, platform.
- Data: `Evidence { id, by, kind: "photo"|"document"|"note"|"gps", path?, note, at }` (private bucket).
- States: append-only.
- Settings: `apply.maxFileMb`.
- Rules: after decision, read-only.
- Permissions: parties + platform.
- Notify: other party on new evidence.
- Audit: yes.
- KPIs: n/a.
- UI: grid.
- Smart: n/a.

**H4.6 Platform arbitration — تحكيم المنصة**
- Does: AR المنصة تحكم: لصالح المشتكي/المشكو/تقسيم، مع تعويض أو غرامة · EN arbitration decision.
- Who: platform.
- Data: `decision { outcome: "claimant"|"respondent"|"split", award, penalty, note, by, at }`.
- States: `escalated → decided`.
- Settings: `trust.compensationCapBp` (10000 = 100% of txn).
- Rules: award ≤ claimed ≤ txn; split → award = claimed × splitPct; writes ledger + escrow transitions atomically.
- Permissions: `platform.admin`.
- Notify: both parties.
- Audit: yes.
- KPIs: outcomes mix; disputesLost feeds KPIs.
- UI: decision dialog.
- Smart: n/a.

**H4.7 Compensation & penalty ledger — دفتر التعويضات والغرامات**
- Does: AR كل تعويض أو غرامة أو إعفاء في دفتر واحد لكل شريك (ومنه غرامات التأخير من اللوجستيات) · EN unified ledger.
- Who: system, platform, partner (own).
- Data: `LedgerEntry { id, party, type: "compensation"|"penalty"|"waiver"|"bonus"|"escrow_hold"|"escrow_release"|"escrow_refund"|"adjustment", amount, ref, source: "dispute"|"logistics"|"kpi"|"manual"|"escrow", at, note }`.
- States: `posted → reversed` (by a reversing entry).
- Settings: `trust.penaltySource` (logistics_terms).
- Rules: logistics late penalty via `latePenalty()` of `modules/logistics/lib/terms.ts` (capped there); idempotent by `ref`.
- Permissions: platform; partner reads own.
- Notify: penalty posted.
- Audit: yes.
- KPIs: penalties/compensations per period.
- UI: table with running balance.
- Smart: n/a.

**H4.8 Restaurant credit limit from history — حد الائتمان التلقائي**
- Does: AR حد آجل محسوب من المستوى ومتوسط المشتريات والالتزام بالدفع والنزاعات · EN computed credit limit.
- Who: system, owner, accountant, supplier (sees available only).
- Data: inputs `{ level, monthsActive, avgMonthlyPurchases, punctualityPct, latePayments90d, bounced, disputesLost90d }`; output `{ limit, base, factors[] }`.
- States: recomputed daily; `frozen` when overdue > 30 days.
- Settings: `trust.credit.enabled` (true), `trust.credit.maxByLevel` (trial 0 · verified 20 000 · partner 100 000 · chain 500 000 EGP), `trust.credit.monthsFactor` (0.5 × avg monthly purchases), `trust.credit.termsDays` (verified 14 · partner 30 · chain 45).
- Rules: limit = min(cap, avgMonthly × 0.5 × punctuality factor × tenure factor) − penalties; rounded down to 500 EGP; any bounce → 0 for 60 days.
- Permissions: owner/accountant see; platform overrides.
- Notify: limit change.
- Audit: `credit.changed`.
- KPIs: exposure, utilisation.
- UI: gauge in /trust.
- Smart: "ادفع الفاتورة المتأخرة وحدك يزيد X".

**H4.9 Payment punctuality — الالتزام بالدفع**
- Does: AR نسبة الفواتير المدفوعة في ميعادها للمطعم · EN restaurant payment KPI.
- Who: system.
- Data: invoices due/paid dates.
- States: derived.
- Settings: grace 2 days.
- Rules: only credit invoices.
- Permissions: owner + platform.
- Notify: overdue reminders.
- Audit: none.
- KPIs: punctuality %.
- UI: tile.
- Smart: predicted late payers.

**H4.10 Trust badge & public profile — شارة الثقة**
- Does: AR شارة المستوى والتقييم وعدد المعاملات تظهر للطرف التاني · EN trust badge shown to counterparts.
- Who: all parties.
- Data: from standing + rating aggregate.
- States: n/a.
- Settings: `trust.minRatingsToShow`.
- Rules: hide rating under min count ("جديد").
- Permissions: public within platform.
- Notify: none.
- Audit: none.
- KPIs: n/a.
- UI: badge component.
- Smart: n/a.

### Settings (H4)

| Name | Type | Default | Scope |
| --- | --- | --- | --- |
| trust.ratingWindowDays | number | 7 | platform |
| trust.blindRatings | boolean | true | platform |
| trust.minRatingsToShow | number | 5 | platform |
| trust.receiptMethods | ReceiptMethod[] (otp, qr, signature, photo, grn) | otp, photo (+ grn for suppliers) | platform × kind |
| trust.autoConfirmReceiptHours | number | 24 | platform |
| trust.dispute.openWindowHours | number | 48 | platform |
| trust.dispute.respondHours | number | 24 | platform |
| trust.dispute.escalateHours | number | 48 | platform |
| trust.dispute.decideHours | number | 72 | platform |
| trust.escrow.enabled | boolean | true (supplier) | platform × kind |
| trust.escrow.releaseDelayHours | Record<tier, number> | probation 24, approved 0, gold 0 | platform × kind |
| trust.compensationCapBp | number | 10000 | platform |
| trust.credit.enabled | boolean | true | platform |
| trust.credit.maxByLevel | Record<level, EGP> | 0 / 20 000 / 100 000 / 500 000 | platform |
| trust.credit.termsDays | Record<level, number> | 0 / 14 / 30 / 45 | platform |
| trust.penaltySource | "logistics_terms" \| "manual" | logistics_terms | platform |

---

## H5. Partner portals — بوابات الشركاء

**H5.1 Portal sign-in — دخول البوابة**
- Does: AR دخول برقم الموبايل وكود · EN phone + code sign-in (demo code shown).
- Who: supplier, carrier, driver; restaurant uses the app (/trust).
- Data: session `{ partnerId, at }` (device-local).
- States: `signed_out → code_sent → signed_in`.
- Settings: `portal.loginMethod` (otp), `portal.sessionDays` (30).
- Rules: 5 wrong codes → 15 min lock.
- Permissions: the partner.
- Notify: code.
- Audit: `portal.signed_in`.
- KPIs: WAU.
- UI: phone screen.
- Smart: n/a.

**H5.2 Status card — بطاقة الحالة**
- Does: AR الحالة والمستوى وسبب الإيقاف لو موجود · EN status at a glance.
- Who: partner.
- Data: standing.
- States: per §0.
- Settings: none.
- Rules: suspended shows until + appeal.
- Permissions: partner.
- Notify: none.
- Audit: none.
- KPIs: n/a.
- UI: hero card.
- Smart: n/a.

**H5.3 Tier progress — التقدّم للمستوى التالي**
- Does: AR شريط تقدّم لكل شرط للمستوى التالي · EN per-criterion progress.
- Who: partner.
- Data: `tierProgress()` output.
- Settings: `portal.showTierProgress` (true).
- States/Rules: gold shows "حافظ على مستواك".
- Permissions: partner. Notify: none. Audit: none. KPIs: n/a.
- UI: bars with numbers.
- Smart: next action ranking.

**H5.4 KPIs — مؤشراتي**
- Does: AR الالتزام، الإلغاء، الشكاوى، التقييم مقابل الحدود · EN own KPIs vs thresholds.
- Who: partner.
- Data: PartnerKpis.
- Settings: `portal.showKpis`, `portal.showRankPercentile` (true).
- States: n/a. Rules: < 5 jobs → not enough data.
- Permissions: partner. Notify: none. Audit: none.
- KPIs: percentile among same kind.
- UI: tiles with threshold markers.
- Smart: trend.

**H5.5 Documents — مستنداتي**
- Does: AR المستندات وحالتها وتواريخ انتهائها وإعادة الرفع · EN docs with expiry & re-upload.
- Who: partner.
- Data: documents.
- Settings: `portal.docUploadSelfService` (true).
- States: per H1.3. Rules: re-upload → review.
- Permissions: partner. Notify: expiry reminders. Audit: doc events.
- KPIs: n/a. UI: list with badges. Smart: earliest expiry first.

**H5.6 Payouts — المستحقات**
- Does: AR الفلوس المحجوزة والمفرج عنها والجاية بتاريخها · EN held / released / scheduled payouts.
- Who: supplier, carrier, driver.
- Data: escrow + ledger.
- Settings: `portal.payoutSchedule` (supplier weekly, driver daily), `portal.payoutMinAmount` (200 EGP).
- States: escrow states. Rules: penalties net off.
- Permissions: partner. Notify: payout sent. Audit: ledger.
- KPIs: next payout. UI: list + total. Smart: release forecast.

**H5.7 Disputes — نزاعاتي**
- Does: AR النزاعات المفتوحة ومواعيد الرد وإضافة رد/دليل · EN disputes inbox with deadlines.
- Who: partner.
- Data: disputes.
- Settings: trust.dispute.*.
- States: H4.4. Rules: reply before respondBy.
- Permissions: partner. Notify: deadlines. Audit: yes.
- KPIs: open count. UI: cards with countdown. Smart: suggested reply.

**H5.8 What to do next — المطلوب منك**
- Does: AR قائمة مرتبة بالمطلوب: ارفع رخصة، رد على نزاع، اعترف بإنذار… · EN prioritized next actions.
- Who: partner.
- Data: `nextActions(partner)` → `{ id, priority, label, to }[]`.
- Settings: `portal.nextActionsMax` (5).
- States: n/a. Rules: deadlines first.
- Permissions: partner. Notify: digest. Audit: none.
- KPIs: completion. UI: checklist. Smart: ordering.

**H5.9 Warnings & appeals — الإنذارات والتظلمات**
- Does: AR الاعتراف بالإنذار وتقديم تظلّم · EN acknowledge / appeal.
- Who: partner.
- Data: warnings, appeals.
- Settings: tiers.appealWindowDays.
- States: H3.5/H3.8. Rules: within window.
- Permissions: partner. Notify: decision. Audit: yes.
- KPIs: n/a. UI: list + form. Smart: n/a.

**H5.10 Ratings received — تقييماتي**
- Does: AR التقييمات اللي اتكشفت وتوزيعها · EN revealed ratings.
- Who: partner.
- Data: ratings.
- Settings: trust.blindRatings.
- States: revealed only. Rules: hidden ones counted not shown.
- Permissions: partner. Notify: new rating. Audit: none.
- KPIs: average. UI: distribution bars. Smart: top complaint tag.

**H5.11 Restaurant trust page (in-app /trust) — صفحة الثقة للمطعم**
- Does: AR مستوى المطعم وحده الائتماني والنزاعات والتقييمات اللي اداها للموردين · EN restaurant's own trust home.
- Who: owner, admin, manager, accountant.
- Data: restaurant partner record.
- Settings: same.
- States: levels. Rules: credit visible to owner/accountant.
- Permissions: `settings.view`.
- Notify: level/credit changes. Audit: views not logged.
- KPIs: punctuality, credit utilisation. UI: tiles. Smart: next level checklist.

### Settings (H5)

| Name | Type | Default | Scope |
| --- | --- | --- | --- |
| portal.loginMethod | "otp" \| "password" | otp | platform |
| portal.sessionDays | number | 30 | platform |
| portal.showTierProgress | boolean | true | platform × kind |
| portal.showKpis | KpiKey[] | onTime, cancel, complaints, rating | platform × kind |
| portal.showRankPercentile | boolean | true | platform |
| portal.payoutSchedule | "daily" \| "weekly" \| "biweekly" | supplier weekly · driver daily · others weekly | platform × kind |
| portal.payoutMinAmount | EGP | 200 | platform |
| portal.docUploadSelfService | boolean | true | platform |
| portal.nextActionsMax | number | 5 | platform |
| portal.whatsappNotify | boolean | true | partner |
| portal.lang | "ar" \| "en" | ar | user |

---

## H6. Platform admin control room — غرفة التحكم

**H6.1 Funnel — قمع القبول**
- Does: AR متقدّم ← اتحقق ← نشط لكل نوع ومعدّل التحويل · EN applied → verified → active funnel.
- Who: platform.
- Data: `funnel(apps, partners, range)` → steps with counts & conversion.
- Settings: `admin.funnelRangeDays` (30).
- States: n/a. Rules: by submittedAt in range.
- Permissions: `platform.admin`. Notify: none. Audit: none.
- KPIs: conversion per step/kind. UI: bars + per-kind table. Smart: biggest drop highlighted.

**H6.2 Queue health — صحة الطابور**
- Does: AR عدد المستني، المتأخر عن SLA، متوسط وقت القرار، حمل كل مراجع · EN queue health.
- Who: platform.
- Data: `queueHealth(apps, now)`.
- Settings: `admin.queueAlertOverdue` (5).
- States: n/a. Rules: SLA paused in info_requested.
- Permissions: platform. Notify: alert when overdue ≥ threshold. Audit: none.
- KPIs: overdue, p50 hours. UI: tiles. Smart: forecast clearing time.

**H6.3 Partners directory — دليل الشركاء**
- Does: AR كل الشركاء بالحالة والمستوى والمؤشرات والمخاطرة وإجراءات سريعة · EN directory with actions.
- Who: platform.
- Data: partners.
- Settings: none.
- States: per §0. Rules: actions validated by `canTransition`.
- Permissions: platform. Notify: on action. Audit: yes.
- KPIs: counts. UI: filterable table/cards. Smart: churn column.

**H6.4 Fraud signals — إشارات الاحتيال**
- Does: AR حسابات بنكية مكررة، تلاعب بالتقييمات (تبادل 5 نجوم، تقييمات كتير من طرف واحد)، تواطؤ · EN fraud flags.
- Who: platform.
- Data: `RiskFlag { id, kind: "duplicate_bank"|"duplicate_phone"|"duplicate_id"|"rating_reciprocal"|"rating_burst"|"collusion"|"geo_mismatch"|"new_high_volume", partnerIds[], severity, detail, at, status: "open"|"dismissed"|"actioned" }`.
- Settings: `admin.riskAlertMin` (70), `admin.ratingReciprocalMin` (3 in 14 d), `admin.ratingBurstMin` (5 from one rater in 7 d), `admin.dupBankAction` (flag).
- States: `open → dismissed | actioned`.
- Rules: deterministic rules (risk.ts).
- Permissions: platform. Notify: high severity → alert. Audit: dismiss/action.
- KPIs: open flags. UI: list with linked partners. Smart: is the smart part.

**H6.5 Collusion patterns — أنماط التواطؤ**
- Does: AR مطعم ومورّد بيتعاملوا مع بعض بس، بنفس الجهاز/البنك، تقييمات عالية ونزاعات صفر · EN collusion detection.
- Who: platform.
- Data: pair stats.
- Settings: `admin.collusionMinShare` (0.6), `admin.collusionMinTxns` (10).
- States: as flags. Rules: share of the supplier's volume with one buyer ≥ share AND (shared bank/phone OR reciprocal 5★).
- Permissions: platform. Notify: alert. Audit: yes.
- KPIs: n/a. UI: pair card. Smart: yes.

**H6.6 Policy settings per partner type — سياسات كل نوع**
- Does: AR تعديل كل الإعدادات (SLA، حدود المستويات، الضمان، الائتمان، القبول التلقائي) لكل نوع · EN per-kind policy editor.
- Who: platform.
- Data: `PartnerPolicy` per kind + platform-wide.
- Settings: all of H1–H5, S.
- States: `draft → published (version)`.
- Rules: validation (0 ≤ pct ≤ 100, thresholds ordered approved < gold).
- Permissions: platform. Notify: none. Audit: `policy.changed` (before/after).
- KPIs: n/a. UI: grouped form per kind. Smart: impact preview (how many partners change tier).

**H6.7 Disputes desk — مكتب النزاعات**
- Does: AR كل النزاعات المصعّدة بمواعيد القرار والتحكيم · EN arbitration desk.
- Who: platform.
- Data: disputes.
- Settings: trust.dispute.*.
- States: H4.4. Rules: oldest decideBy first.
- Permissions: platform. Notify: deadline alerts. Audit: yes.
- KPIs: % decided in 72 h. UI: list + decision dialog. Smart: suggested outcome.

**H6.8 Appeals queue — طابور التظلمات**
- Does: AR التظلمات المفتوحة والرد عليها · EN appeals queue.
- Who: platform. Data: appeals. Settings: tiers.appealSlaHours. States: H3.8. Rules: SLA.
- Permissions: platform. Notify: decision. Audit: yes. KPIs: success rate. UI: list. Smart: n/a.

**H6.9 Expiring documents — مستندات قربت تنتهي**
- Does: AR كل المستندات اللي هتنتهي خلال 30 يوم أو انتهت · EN expiry board.
- Who: platform. Data: docs. Settings: tiers.docExpiryReminderDays. States: H3.9. Rules: sorted by date.
- Permissions: platform. Notify: reminders. Audit: none. KPIs: count. UI: list. Smart: batch remind.

**H6.10 Ledger & escrow overview — نظرة على الضمان والدفتر**
- Does: AR الفلوس المحجوزة، المفرج عنها، التعويضات والغرامات · EN money overview.
- Who: platform. Data: escrows + ledger. Settings: trust.escrow.*. States: H4.3.
- Rules: totals reconcile (held = released + refunded + still held).
- Permissions: platform. Notify: none. Audit: none. KPIs: money held. UI: tiles + table. Smart: n/a.

**H6.11 Audit log — سجل التدقيق**
- Does: AR كل حدث (مين، إيه، قبل/بعد، الجهاز) · EN append-only audit.
- Who: platform. Data: `AuditEntry { at, actor, action, entity, before, after, device }`.
- Settings: admin.auditRetentionDays. States: append-only. Rules: PII masked.
- Permissions: platform. Notify: none. Audit: itself. KPIs: n/a. UI: filterable list. Smart: n/a.

### Settings (H6)

| Name | Type | Default | Scope |
| --- | --- | --- | --- |
| admin.funnelRangeDays | number | 30 | user |
| admin.queueAlertOverdue | number | 5 | platform |
| admin.riskAlertMin | number | 70 | platform |
| admin.dupBankAction | "flag" \| "block" | flag | platform |
| admin.ratingReciprocalMin | number | 3 (in 14 days) | platform |
| admin.ratingBurstMin | number | 5 (one rater, 7 days) | platform |
| admin.collusionMinShare | number (0–1) | 0.6 | platform |
| admin.collusionMinTxns | number | 10 | platform |
| admin.exportPii | boolean | false | platform |
| admin.auditRetentionDays | number | 730 | platform |
| admin.policyChangeNeedsTwo | boolean | true | platform |
| admin.autoAssign | "off" \| "round_robin" | round_robin | platform |

---

## S. Smart layer — الطبقة الذكية

**S.1 Applicant risk score — درجة مخاطرة المتقدّم** — 0–100 from failed/warn checks, duplicates (banned matches ×2), geo mismatch, disposable signals (phone recently used by a rejected applicant), missing bank verification, new-account volume. Who: system/platform. Data: `RiskResult { score, level: low|medium|high, reasons[] }`. Settings: `smart.riskModel` (rules_v1). Audit: stored with the case. UI: badge + reasons. Rules: deterministic, explainable.

**S.2 Auto-approve low risk — قبول تلقائي** — see H2.8 (`review.autoApprove`, default off; when on: score ≥ 80 and risk ≤ 25).

**S.3 Churn prediction — توقّع ترك الشريك** — `churnRisk(partner, now)` 0–100 from days since last job, job trend (last 14 d vs previous 14 d), rating drop, unpaid/held payouts, open disputes, recent warnings/demotion. Settings: `smart.churnHorizonDays` (30), `smart.churnAlertMin` (60). UI: column in directory + "معرّض يسيبنا" list. Notify: account-manager task.

**S.4 Onboarding nudges — تذكيرات استكمال التقديم** — `nudgesFor(app, now)` picks the next missing step and a message; respects `smart.nudges.enabled` (true), `smart.nudges.channels` (whatsapp, sms, push), `smart.nudges.maxPerWeek` (3), `smart.quietHours` (22:00–09:00 Africa/Cairo). Audit: `nudge.sent`.

**S.5 Next-tier coach — مدرّب المستوى** — `tierProgress()` + the single KPI with the biggest gap → message in portal. Setting `smart.suggestTier` (true).

**S.6 Reviewer hints — تلميحات للمراجع** — top three reasons from checks/risk shown in the queue. Setting `smart.reviewerHints` (true).

**S.7 Rating manipulation detector** — H6.4 rules.

**S.8 Collusion detector** — H6.5 rules.

**S.9 Credit what-if** — H4.8 factors show what raises the limit.

**S.10 Dispute settlement suggestion** — median outcome of decided disputes with the same reason → suggested split %.

**S.11 Shortage map** — governorates where active partners per kind < demand proxy → highlighted in the picker and the landing.

### Settings (S)

| Name | Type | Default | Scope |
| --- | --- | --- | --- |
| smart.riskModel | "rules_v1" | rules_v1 | platform |
| smart.autoApprove | alias of review.autoApprove | false | platform × kind |
| smart.churnHorizonDays | number | 30 | platform |
| smart.churnAlertMin | number | 60 | platform |
| smart.nudges.enabled | boolean | true | platform |
| smart.nudges.channels | ("whatsapp" \| "sms" \| "push")[] | whatsapp, sms, push | platform |
| smart.nudges.maxPerWeek | number | 3 | platform |
| smart.quietHours | { from, to } | 22:00–09:00 | platform |
| smart.suggestTier | boolean | true | platform |
| smart.reviewerHints | boolean | true | platform |
| smart.settlementSuggest | boolean | true | platform |

---

## Data, security, storage

- Table `public.partner_docs (id, org_id, branch_id, kind, partner_kind, code, name, status, ref_id, data jsonb, created_by, created_at, updated_at)`;
  kinds: `application | partner | review | dispute | escrow | ledger | rating | flag | appeal | policy | audit | txn | meta`.
- RLS: platform admins (`is_platform_admin()`) all; a restaurant member reads rows where `org_id` = their restaurant;
  partners (`partner_users`, linked by `partner_claim()` after an SMS sign-in) read their own `org_id` and the shared
  rows listing them in `data.parties`. Anonymous never reads. Public applications are
  written only through `/api/partners` (service role) or the security-definer RPC `partner_submit_application()`
  (EXECUTE revoked from anon; granted to authenticated) with `set search_path = ''`.
- Storage bucket `partner-docs` is **private**; objects at `<org_id>/<slot>/<uuid>.<ext>`; the browser never gets a
  public URL — `/api/partners?action=sign-upload|sign-download` returns a signed URL (upload 10 min, download 5 min)
  after checking the caller (platform JWT, or the application's resume code for its own upload).
- Env: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (signing, applications), optional `PARTNERS_BUCKET`
  (default `partner-docs`). Missing → the endpoint answers 501 `needs owner setup: SUPABASE_SERVICE_ROLE_KEY` and the
  app keeps documents as local stubs.

### On the shared data layer (collection `partnerDocs`)

- One row per entity (`src/modules/partners/rows.ts`): application, partner, txn, escrow, dispute, ledger, rating,
  flag, audit, plus one `policy` and one `meta` (code counter) row. `org_id`: partner → its id (a restaurant partner →
  the restaurant id); application → its id; txn → buyer; escrow → payer; dispute → claimant; ledger → the party;
  rating → the rater; flag / audit / policy / meta → nil uuid (platform). Shared rows carry `data.parties` (org ids).
- Every action commits one immutable state; the difference is written as row inserts / updates (`diffRows`). Audit and
  ledger rows are append-only (never deleted by the app; the database refuses it).
- First run: the local demo writes the generic Egyptian seed; in the cloud a platform admin's first open writes the
  default policy only — never demo partners. A partner that may not seed sees an empty state.
- Platform admins write rows directly (RLS). Partners and restaurant members write **only** through
  `partner_portal_commit(rows)` (security definer, `search_path = ''`, EXECUTE revoked from anon), which re-checks
  every field: partner (own) — acknowledge warnings, add open appeals, re-upload documents (status `uploaded`); txn
  (side) — receipt once, → disputed, a new txn as buyer; dispute (side) — new as claimant on a txn it is a side of,
  append timeline / evidence, open → responded / escalated, responded → resolved only with the last offer as the
  settlement, decided → appealed; rating — once per txn and rater, hidden; meta — counter forward ≤ 50; audit —
  appended, marked `via: portal` with the user id. Escrow and ledger are never written by a partner: the platform's
  daily run applies receipts (`onReceipt`), freezes buyer claims and settles agreed disputes from those rows.
- Partners read the policy without `admin` / `smart` through `partner_policy()`.

### Partner portal sign-in

- Demo (LocalAdapter): mobile + the partner's demo access code (01001234510 / 123456). Never offered in the cloud.
- Cloud with `SMS_PROVIDER_KEY` set (GET /api/partners → `phoneOtp: true`; the SMS provider itself is configured in
  Supabase Auth → Phone): Supabase Auth `signInWithOtp({ phone: +20… })` → `verifyOtp` → `partner_claim()` links the
  confirmed phone (last 10 digits) to the non-banned, non-restaurant partners with the same mobile (`partner_users`,
  audited) → RLS scopes every read to that partner's own rows and the shared rows it is a side of.
- Cloud without it: no sign-in, the page says `needs owner setup: SMS_PROVIDER_KEY`.

### Dispute counterparty

- `partner_dispute_counterparty(dispute_id)` (definer, sides only, else 42501; anon cannot execute) returns only
  `{ name, kind, tier }` of the other side — the partner row's name, or the restaurant's name when the other side is a
  restaurant without a partner row, or `{ name: null, kind }` when unknown. The portal shows it instead of the ref id
  (from local state when the row is visible, e.g. demo / admin).

### The daily run on a schedule

- `/api/partners-daily` (Node; `sufra-os/src/modules/partners/cron.ts`, bundled to `api/_dist/partnersdaily.cjs`) on
  Vercel Schedules `partners-daily`: `17 1 * * *` UTC = 03:17 Cairo (04:17 in Egyptian summer time).
- `Authorization: Bearer <CRON_SECRET>` compared in constant time; unset → 501 `needs owner setup: CRON_SECRET`.
- Without `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`: dry run on the demo seed, nothing read or written. `?dry=1`:
  read + compute, no writes, no claim.
- Idempotent per Cairo day: inserts a claim row (kind `audit`, id `seedId("partners:daily:<day>")`, insert-if-absent);
  an existing claim → `skipped`. Reads partner_docs (not audit / review / appeal), runs `runDaily("cron")` — the same
  rules as the Control Room button — and upserts only the changed rows (removes never touch audit / ledger). A failed
  run deletes its claim so a retry runs.

### Dispute evidence

- Same private bucket, path `<dispute_id>/evidence/<uuid>.<ext>`. `/api/partners` `sign-evidence` checks: a signed-in
  side of the dispute (partner_users or restaurant membership of `org_id` / `data.parties`) or a platform admin; the
  dispute is not closed; jpg / jpeg / png / webp / pdf with the matching MIME type; 1 B – 8 MB. The upload signing and
  every view (`sign-download`, sides only for evidence) are written to the audit trail. The local demo keeps a stub.
- UI: `EvidenceBox` on the partner portal, the restaurant /trust page and the platform dispute desk.

## Owner decisions defaulted

| Decision | Options | Default |
| --- | --- | --- |
| Auto-approve | off / on per kind | off |
| Duplicate handling | flag / block | flag |
| Blind ratings | on / off | on |
| Escrow for supplier orders | on / off | on |
| Expired document | warn / suspend | suspend after 7 days grace |
| Restaurant credit caps | per level | 0 / 20k / 100k / 500k EGP |
| Dispute clock | 24/48/72 h | 24/48/72 h |

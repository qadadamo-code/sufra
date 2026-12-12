# Voice & Conversations — المنيو المقروء والمسموع، الدردشة الصوتية، واتساب

Owner's words: «المنيو المقروء والمسموع، ويكون في دردشة صوتية، واتساب».
Team: Voice & Conversations. Follows `docs/spec/DEPTH-STANDARD.md`.

Code map

| Layer | Path |
| --- | --- |
| Types | `sufra-os/src/data/voiceTypes.ts` (settings, notes, voice sessions, analytics shapes) |
| Pure logic + tests | `sufra-os/src/modules/voice/lib/*.ts` (`*.test.ts` next to each) |
| UI (staff) | `sufra-os/src/modules/voice/*` → routes `/voice/*` (module id `voice`), `/messages/board`, `/messages/analytics`, `/messages/automations` |
| UI (guest, public) | `/r/:restaurantSlug/voice`, `/r/:restaurantSlug/t/:tableCode/voice` (layout `guest`) + `SpeakButton` mounted in the guest menu |
| Server | `api/voice-tts.ts`, `api/voice-stt.ts` → `api/_lib/voice-server.ts` → bundle `api/_dist/voice.cjs` |
| DB | `sufra-os/supabase/migrations/0112_voice_conversations.sql`, test `sufra-os/supabase/tests/voice_test.sql` |
| Smart waiter | consumed, not rewritten: `modules/guest/waiter/protocol.ts` (`WaiterRequest`/`WaiterReply`), `fallback.ts#localAnswer`, `POST /api/ai-waiter` |

Common rules for every capability below (not repeated per row):

* **Scope** — every row carries `restaurant_id` (org) and, where it happens in a place, `branch_id`. Time zone Africa/Cairo.
* **UI states** — empty (illustrated `EmptyState` + one action), loading (`Skeleton`), error (inline message + retry), offline (local
  adapter keeps working; server TTS/STT fall back to the browser engine), success (toast), phone 360px (single column, sticky
  action bar), tablet (two panes), desktop (three panes / board), RTL first with mirrored icons, English second.
* **Keyless default** — every feature works with zero keys: browser `speechSynthesis` / `SpeechRecognition`, local intent
  parser, click-to-chat WhatsApp, local demo data. A missing key shows **“needs owner setup: ENV_NAME”** and never an error.
* **Privacy** — no audio is stored unless `voice.chat.storeAudio` / `voice.notes.keepAudio` is on; transcripts are text,
  retention-limited, and never leave the restaurant’s tenant.

---

## Headline 1 — Readable & audible menu (المنيو المقروء والمسموع)

### Capabilities

| # | Capability (AR / EN) | Who | Data / properties | States | Rules & edge cases | Permission | Notifications | Audit | Reports / KPIs | Smart layer |
|---|---|---|---|---|---|---|---|---|---|---|
| 1.1 | زرار «اسمع» لكل صنف / Speak button on every item | guest, waiter, cashier | `item.id, name{ar,en}, description, price, tags`; utterance built by `speakableItem()` | idle → speaking → done / stopped | one utterance at a time (new tap cancels the old); unavailable item says «خلصان النهارده» | public (guest page); `waiter.use` in staff menu | — | — | plays per item (local counter) | reads the dialect phrase for price («بـ ١٢٠ جنيه» / «بـ ١٢٠ ريال») |
| 1.2 | زرار «اسمع القسم» / Speak a whole category | guest | `category.id, name`, its available items | idle → queue(n) → done | long lists chunked (`chunkForSpeech`, ≤ 220 chars/chunk); stop button always visible | public | — | — | category plays | skips sold-out items, tells how many there are |
| 1.3 | أفضل صوت عربي تلقائي / Best Arabic voice auto-selection | everyone | `SpeechSynthesisVoice[]` → `pickVoice(voices, dialect, pref)` score | voices loading → picked / none | `voiceschanged` may fire late; Safari/iOS has few voices → fallback chain ar-EG → ar-SA → ar → default | — | — | — | — | scores locale match, local service, gender wish, known good names (Google, Microsoft Salma/Shakir/Hamed, Maged, Tarik) |
| 1.4 | لهجة لكل مطعم / Dialect per restaurant (EG, Levant, Gulf, MSA, EN) | owner, admin | `voice.dialect`, per-branch override `voice.dialectByBranch[branchId]` | set → applied to menu, waiter, alerts | default **Egyptian**; English uses `en-US` voices; dialect changes wording (`DIALECTS` phrasebook) and BCP-47 tag | `settings.edit` | — | `voice.settings` before/after | — | suggests the dialect from the restaurant country (EG → eg, SA → gulf) |
| 1.5 | سرعة وصوت ونبرة / Speed, voice and pitch | owner (default), guest (device) | `rate 0.5–2`, `pitch 0.5–2`, `voicePreference`, `preferredVoiceName`; guest override in localStorage | — | clamped; guest override never written to the server | `settings.edit` for defaults | — | settings change audited | — | “slower” spoken command lowers rate by 0.15 |
| 1.6 | صوت السيرفر الاختياري (ElevenLabs) / Optional server TTS | owner | env `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `voice.ttsProvider`, `voice.serverVoiceId` | browser ↔ server; server → fallback browser on 4xx/5xx/timeout | 501 + `needs owner setup: ELEVENLABS_API_KEY` when missing; text ≤ 600 chars; rate-limited per restaurant | `settings.edit` to switch | — | provider switch audited | server plays, cache hit rate | warms the cache for the top-10 items at night (button “جهّز الأصوات”) |
| 1.7 | كاش الصوت لكل صنف+لغة+لهجة / Audio cache per item+lang+dialect | system | key `ttsCacheKey(itemId, lang, dialect, voice, textHash)`; server memory LRU (200) + optional Supabase Storage bucket `tts-cache` | miss → generating → hit | text hash in key so a renamed item regenerates; TTL `voice.cacheDays` (30) | — | — | — | hits / misses | browser keeps object URLs for the session |
| 1.8 | وضع سهولة الوصول / Accessibility mode | guest, staff | device prefs `{largeText, highContrast, autoReadOnFocus, reduceMotion}` (localStorage `sufra.a11y`) | off ↔ on | honours `prefers-contrast`, `prefers-reduced-motion`; never hides prices | public | — | — | % sessions with a11y on (local) | turns on automatically when the guest uses the screen reader shortcut (Alt+Shift+A) |
| 1.9 | خط كبير وتباين عالي / Large text and high contrast | guest | CSS scale 1.0–1.6, contrast palette tokens | — | 360 px still single column without horizontal scroll | public | — | — | — | — |
| 1.10 | قراءة تلقائية عند التركيز / Auto-read on focus | guest (low vision) | `autoReadOnFocus` | — | debounced 350 ms; reads name + price only, full card on Enter | public | — | — | — | — |
| 1.11 | أوصاف لقارئ الشاشة / Screen-reader labels | guest, staff | `aria-label` built by `ariaForItem()` (name, price, allergens, availability) | — | every icon button has a label in both languages | public | — | — | — | — |
| 1.12 | قراءة الطلب كله قبل التأكيد / Read the whole order back before confirming | guest, waiter, WhatsApp customer | cart lines → `orderReadback(lines, menu, dialect)` | review → read → confirm / edit | must finish (or be skipped by tap) before the confirm button lights when `readbackBeforeConfirm` | public / `orders.create` | — | order confirm keeps `readback: true` in audit data | % orders read back | totals said in words («المجموع تلتمية وعشرين جنيه») |
| 1.13 | قراءة الحساسية والمكونات / Allergen read-out | guest | `dietOf(item)` from waiter dietary module | — | “may contain” wording; never claims “free of” unless tagged | public | — | — | — | — |

### Settings (Settings.voice — `VoiceSettings`)

| Setting | Type | Default | Scope |
| --- | --- | --- | --- |
| `menu.enabled` | bool | true | org |
| `dialect` | `eg \| lev \| gulf \| msa \| en` | `eg` | org (+ `dialectByBranch` branch) |
| `ttsProvider` | `browser \| server` | `browser` | org |
| `serverVoiceId` | string | "" (env `ELEVENLABS_VOICE_ID`) | org |
| `rate` | number 0.5–2 | 1 | org (+ device) |
| `pitch` | number 0.5–2 | 1 | org (+ device) |
| `voicePreference` | `auto \| female \| male` | auto | org (+ device) |
| `menu.readPrices` | bool | true | org |
| `menu.readDescriptions` | bool | true | org |
| `menu.readAllergens` | bool | true | org |
| `menu.readbackBeforeConfirm` | bool | true | org |
| `cacheDays` | int | 30 | platform/org |
| `a11y.defaultOn` | bool | false | org (+ device) |
| `a11y.textScale` | number 1–1.6 | 1.25 | device |
| `a11y.highContrast` | bool | false | device |
| `a11y.autoReadOnFocus` | bool | false | device |

---

## Headline 2 — Voice chat with the smart waiter (دردشة صوتية مع الجرسون الذكي)

### Capabilities

| # | Capability | Who | Data / properties | States | Rules & edge cases | Permission | Notifications | Audit | Reports / KPIs | Smart layer |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.1 | اضغط واتكلم / Push-to-talk | guest, waiter | `VoiceTurn{ id, role, text, intent, at }` | idle → listening → thinking → speaking → idle (`dialog.ts` reducer) | release ends the turn; > `maxListenSec` auto-stops | public | — | — | turns per session | — |
| 2.2 | كلام من غير إيد / Hands-free mode | guest (accessibility), waiter | `mode = hands_free`, `silenceTimeoutMs` | continuous listen → utterance end on silence → reply → listen again | mic auto-pauses while speaking unless barge-in; stops after 2 min idle | public | — | — | hands-free share | optional wake word («يا سفرة») |
| 2.3 | تحويل الكلام لنص في المتصفح / Browser speech-to-text | everyone | `SpeechRecognition` lang from dialect (`ar-EG`, `ar-JO`, `ar-SA`, `ar-SA`, `en-US`) | unsupported → text box | Firefox has none → typed input with the same pipeline | public | — | — | engine used | interim results shown live |
| 2.4 | تحويل كلام اختياري من السيرفر / Optional server STT | owner | env `ELEVENLABS_API_KEY` (Scribe) or `OPENAI_API_KEY` (whisper); `voice.sttProvider` | browser ↔ server | audio ≤ 25 s / 2 MB, never stored; 501 → browser | `settings.edit` | — | provider switch audited | server STT minutes | — |
| 2.5 | فهم الطلب / Intent handling (add item) | guest | `parseVoiceIntent(text, menu)` → `{kind:"add", itemId, qty, optionIds, note}` | parsed → confirm card → added / cancelled | quantities in words (اتنين، تلاتة، two), Arabic-Indic digits, “كمان واحد” = +1 on last item | public | — | cart add audited by guest flow | intent mix | fuzzy match on normalised Arabic (alef/yaa/taa marbuta), plural forms |
| 2.6 | أسئلة المكونات والحساسية / Ingredients & allergens questions | guest | intent `ask_ingredients`, `ask_allergens` → answer from `description` + `dietOf` | — | unknown → “هسأل الشيف” + optional call waiter | public | — | — | top questions | — |
| 2.7 | سؤال السعر / Ask the price | guest | intent `ask_price` | — | sizes: reads the base price + “ويبدأ من” | public | — | — | — | — |
| 2.8 | حجز ترابيزة بالصوت / Book a table by voice | guest (online page) | intent `book_table{ party, when }` → reservation request (pending) | requested → pending → confirmed by host | needs phone; time parsed from «الساعة ٩ بالليل», «بكرة ٨», “tomorrow 8pm”; past times rolled to next day | public; host confirms with `reservations.manage` | WhatsApp booking confirm (H4) | reservation insert audited | bookings by voice | suggests the next free slot when full |
| 2.9 | نادي الجرسون / اطلب الحساب / Call waiter, request bill | guest at table | intents `call_waiter`, `request_bill`, `water`, `napkins` → existing `callWaiter` | proposed → confirmed → sent | table only; rate-limited by guest service | public | staff push via service calls | service call row | calls by voice | — |
| 2.10 | رد بالصوت / Spoken replies | guest | reply text trimmed to `spokenReplyMaxChars`; emojis stripped (`speechText`) | speaking → done | markdown/emoji removed before TTS | public | — | — | — | replies in the restaurant dialect |
| 2.11 | المقاطعة / Barge-in | guest | `bargeIn` flag; `dialog` event `USER_SPEECH_DURING_REPLY` | speaking → listening (TTS cancelled) | only when `bargeIn`; echo guard: ignore results within 300 ms of TTS start | public | — | — | barge-ins per session | “استنى/stop/خلاص” stops speech even without barge-in |
| 2.12 | تأكيد أي تغيير في الطلب / Confirmations for order changes | guest | `pendingConfirm` in dialog state | proposed → (yes / tap) → applied; (no / timeout 20 s) → dropped | add/remove/bill always confirmed; `confirmBy = tap_only` disables voice yes | public | — | — | confirm rate | yes/no words in every dialect («أيوه، اه، تمام، ماشي، يلا، نعم، yes»; «لا، لأ، مش عايز، cancel») |
| 2.13 | الخصوصية / Privacy | guest | `storeAudio=false`, `storeTranscripts`, `transcriptRetentionDays` | — | banner “مش بنسجل صوتك”; audio blobs revoked after use | public | — | consent change audited | — | — |
| 2.14 | مرجع الجرسون الذكي / Uses the smart waiter brain | guest | sends `WaiterRequest` to `/api/ai-waiter`; 501/offline → `localAnswer()` | ai → local fallback | suggestions validated by `validateSuggestions` (Guest team) | public | — | — | ai vs local share | — |

### Settings (Settings.voice.chat)

| Setting | Type | Default | Scope |
| --- | --- | --- | --- |
| `chat.enabled` | bool | true | org |
| `chat.mode` | `push_to_talk \| hands_free` | `push_to_talk` | org (+ device) |
| `sttProvider` | `browser \| server` | `browser` | org |
| `chat.bargeIn` | bool | true | org |
| `chat.confirmBy` | `voice_or_tap \| tap_only` | `voice_or_tap` | org |
| `chat.storeAudio` | bool | **false** | org |
| `chat.storeTranscripts` | bool | true | org |
| `chat.transcriptRetentionDays` | int | 30 | org |
| `chat.silenceTimeoutMs` | int | 1500 | org |
| `chat.maxListenSec` | int | 15 | org |
| `chat.wakeWord` | string | "" | org |
| `chat.allowBooking` | bool | true | org |
| `chat.allowBillRequest` | bool | true | org |
| `chat.spokenReplyMaxChars` | int | 240 | org |

---

## Headline 3 — Staff voice (صوت الموظفين)

### Capabilities

| # | Capability | Who | Data / properties | States | Rules & edge cases | Permission | Notifications | Audit | Reports / KPIs | Smart layer |
|---|---|---|---|---|---|---|---|---|---|---|
| 3.1 | إملاء طلب على التابلت / Waiter dictates an order | waiter, cashier | `parseDictation(text, menu)` → `{ table, guests, lines[{itemId, qty, modifierIds, notes}], unknown[] }` | dictating → parsed → review → sent to POS (open ticket) / discarded | never sends without review; unknown words listed for a tap fix | `waiter.use` or `pos.use` | kitchen gets the ticket through POS | `voice.dictation` (text, lines) | dictated orders, edit rate | splits on «و/وكمان/and/,» |
| 3.2 | التعرف على الإضافات / Modifier parsing | waiter | modifiers by name per item’s groups; «من غير بصل», «زيادة شطة», “no onion”, “extra cheese”, sizes (صغير/وسط/كبير) | — | modifiers outside the item’s groups become notes | `waiter.use` | — | — | — | “حار/سبايسي” maps to a spicy option when the item has one |
| 3.3 | رقم الترابيزة وعدد الأفراد / Table & guests | waiter | «ترابيزة ٥», «طاولة 12», “table 7”, «لـ ٤ أفراد» | — | table must exist in branch; else asks | `waiter.use` | — | — | — | — |
| 3.4 | تأكيد قبل الإرسال / Confirmation step | waiter | review sheet with qty steppers | review → confirm | read-back with TTS (H1.12) | `waiter.use` | — | — | — | — |
| 3.5 | تنبيه المطبخ بالصوت للتأخير / Kitchen voice alerts for late tickets | chef, kitchen | `kitchenAlerts(orders, items, now, cfg)` → `{kind:"late", orderId, number, minutes}` | quiet → alert → repeated every `repeatMin` → cleared when ready | uses `settings.kitchen.redMin` when set; dedupe by order + bucket | `kitchen.view` | spoken + chime; optional push | alert acknowledged audited | late alerts / day | phrase: «طلب رقم ١٢ متأخر ١٨ دقيقة» |
| 3.6 | تنبيه الزحمة / Rush alert | chef, manager | tickets in last 10 min ≥ `rushThreshold` | calm → rush → calm | hysteresis (rush ends at threshold − 2) | `kitchen.view` | spoken | — | rush minutes | suggests calling a second line cook |
| 3.7 | ساعات هادية / Quiet hours & volume | chef | `quietFrom/quietTo`, `volume` | — | crossing midnight supported | `settings.edit` | — | — | — | — |
| 3.8 | ملاحظات صوتية للمدير على المهام / Manager voice notes on tasks | manager, owner | `voiceNotes{ branchId, taskId, taskTitle, transcript, durationSec, audioPath|null, authorId, status }` | recording → transcribed → open → done | audio kept only if `notes.keepAudio`; max `notes.maxSec` | `staff.manage` to write (owner, admin, manager — matches RLS), every role of the branch reads | in-app badge for the assignee | create/done audited | open notes, time to done | auto-links a task when its name is said |
| 3.9 | تشغيل الملاحظة بالصوت / Play a note aloud | staff | transcript → TTS | — | — | `hr.self` | — | — | — | — |
| 3.10 | سجل الجلسات / Staff voice session log | manager | `voiceSessions{ surface, mode, turns, intents, ordersPlaced, durationSec, transcript? }` | — | transcript only when `storeTranscripts` | `reports.view` | — | — | sessions, dictation accuracy | — |
| 3.11 | كلمات مختصرة / Custom shortcuts vocabulary | manager | `staff.aliases[{ say, itemId }]` (e.g. «كشري سبيشل» → item) | — | aliases win over fuzzy match | `menu.edit` | — | alias edit audited | — | learns from corrections (“you fixed X to Y twice → add alias?”) |

### Settings (Settings.voice.staff)

| Setting | Type | Default | Scope |
| --- | --- | --- | --- |
| `staff.dictationEnabled` | bool | true | org |
| `staff.dictationRequireReview` | bool | true (cannot be off for send) | org |
| `staff.dictationSendToKitchen` | bool | false (opens ticket only) | org |
| `staff.kitchenAlerts` | bool | true | branch |
| `staff.lateMin` | int | 15 | branch |
| `staff.rushThreshold` | int | 8 | branch |
| `staff.repeatMin` | int | 5 | branch |
| `staff.quietFrom` / `staff.quietTo` | `HH:MM` | "" | branch |
| `staff.alertVolume` | 0–1 | 1 | device |
| `staff.alertChime` | bool | true | device |
| `staff.notesEnabled` | bool | true | org |
| `staff.notesKeepAudio` | bool | false | org |
| `staff.notesMaxSec` | int | 60 | org |
| `staff.aliases` | list | [] | org |

---

## Headline 4 — WhatsApp (واتساب)

Existing base kept: `/messages` inbox, templates, consent, log, `/settings/messaging`, `api/whatsapp-send.ts`,
`api/whatsapp-webhook.ts`, `src/lib/notify/*`. We add a multi-branch board, notes, SLA, routing, orders/bookings into POS,
automations, supplier notifications and number strategy.

### Capabilities

| # | Capability | Who | Data / properties | States | Rules & edge cases | Permission | Notifications | Audit | Reports / KPIs | Smart layer |
|---|---|---|---|---|---|---|---|---|---|---|
| 4.1 | صندوق موحد لكل الفروع / Unified inbox across branches | owner, admin, manager, cashier | `conversations.branchId` (new, nullable = central), filters branch/tag/assignee/SLA | open → pending → closed | cashier sees own branch + unassigned central; owner sees all | `messages.use` | badge | — | open by branch | — |
| 4.2 | التوزيع على الموظفين / Assignment & routing | manager | `assignedTo`, `routing = round_robin \| least_busy \| manual` (`pickAssignee`) | unassigned → assigned → reassigned | only on-shift staff with `messages.use`; never more than `maxOpenPerAgent` | `messages.use` (assign others: manager) | in-app to assignee | assign audited | load per agent | least busy by open count |
| 4.3 | التاجز / Tags | staff | `conversations.tags[]`, `autoTagsFor(text)` | — | ≤ 8 tags, lowercase slug | `messages.use` | — | tag change audited | volume by tag | auto: order, booking, complaint, delivery, price, menu, supplier |
| 4.4 | ردود سريعة / Quick replies | staff | `conversations.quickReplies[{ id, title, body, lang }]` with `{name}` variables | — | 1024 chars | `messages.use` (edit: manager) | — | — | usage | suggested reply ranked by intent |
| 4.5 | قوالب / Templates | manager | existing `CATALOG` + Meta status | draft → submitted → approved/rejected | outside 24 h window only templates | `messages.use` | — | — | — | — |
| 4.6 | مؤقت SLA / SLA timers | staff, manager | `slaState(conv, now, cfg)` → `{ firstDueAt, state: ok/warn/breach }`, `firstResponseAt`, `resolvedAt` | ok → warn (80 %) → breach | business hours only (Africa/Cairo) when set | `messages.use` | breach → manager push | breach audited | SLA hit rate | sorts the board by due time |
| 4.7 | ملاحظات داخلية / Internal notes | staff | `conversationNotes{ conversationId, body, authorId, mentions[], pinned }` | — | never sent to the customer; visually yellow | `messages.use` | @mention → in-app | note insert audited | — | — |
| 4.8 | طلب بالواتساب يدخل الكاشير / WhatsApp order into POS | cashier | `parseWaOrder(text, menu)` → lines + mode (delivery/takeaway) + address | parsed → draft ticket → sent to kitchen | ticket opened through `pos/ops.openTicket` (source `online`, `externalRef = WA-…`), so it is like any order (KDS, receipt, finance) | `pos.use` + `messages.use` | order status automations | `wa.order` audited | chat→order conversion | asks for missing address/phone |
| 4.9 | حجز بالواتساب / Booking via WhatsApp | host, cashier | `parseWaBooking(text)` → `{ party, startsAt, name }` → `reservations` row (source `online`, tag) | pending → confirmed | past time → next day; party 1–40 | `reservations.manage` | booking confirm template | reservation insert audited | bookings by WhatsApp | — |
| 4.10 | رسايل أوتوماتيك / Automated messages | system | `automationsFor(event, cfg)` for `booking_confirmed`, `order_ready`, `driver_on_way`, `review_ask` | queued → sent / skipped(reason) | needs opt-in (except service replies inside 24 h); quiet hours; dedupe per order+event | `settings.edit` to configure | WhatsApp | each send in message log | sent / skipped by reason | review ask only for orders ≥ `reviewMinTotal` and not complained |
| 4.11 | إشعارات الموردين والسوق / Supplier & market notifications | purchasing | `supplierMessage(po, supplier)` (PO sent, delivery reminder, payment done) | queued → sent | supplier must have `whatsapp`; never marketing | `purchasing.manage` | WhatsApp (utility) | send audited | — | — |
| 4.12 | الاشتراك وإلغاؤه / Opt-in & opt-out | customer | existing `messagingConsents` + keywords `STOP/إلغاء/وقف/START/اشترك` (`consentKeyword`) | opted_in ↔ opted_out | opt-out final for marketing; service replies allowed in window | public | confirmation message | consent history | opt-out rate | — |
| 4.13 | رقم سفرة المركزي أو رقم المطعم أو الاتنين / Number strategy | owner | `numberMode = central \| own \| both` (default **both**), `routeSender(event, cfg, env)` | — | central = env `WHATSAPP_*`; own = tenant WABA (Vault); both = own for service, central fallback + marketplace messages | `settings.edit` | — | change audited | sends by number | — |
| 4.14 | وضع التجربة / Demo mode & setup states | owner | `waReadiness(env status)` → list of `needs owner setup: WHATSAPP_TOKEN …` | demo → configured | demo works fully with seeded conversations + simulate inbound | `settings.view` | — | — | — | — |

### Settings (Settings.conversations — `ConversationSettings`)

| Setting | Type | Default | Scope |
| --- | --- | --- | --- |
| `numberMode` | `central \| own \| both` | `both` | org |
| `routing` | `round_robin \| least_busy \| manual` | `least_busy` | org/branch |
| `maxOpenPerAgent` | int | 12 | org |
| `sla.firstResponseMin` | int | 5 | org/branch |
| `sla.resolutionMin` | int | 60 | org/branch |
| `sla.warnPct` | int | 80 | org |
| `sla.businessHoursOnly` | bool | true | org |
| `sla.hours` | `{from,to}` | 10:00–02:00 | branch |
| `autoTags` | bool | true | org |
| `quickReplies` | list | 6 Egyptian defaults | org |
| `waOrders.enabled` | bool | true | org |
| `waOrders.sendToKitchen` | bool | false (cashier confirms) | org |
| `waBookings.enabled` | bool | true | org |
| `automations.bookingConfirm` | bool | true | org |
| `automations.orderReady` | bool | true | org |
| `automations.driverOnWay` | bool | true | org |
| `automations.reviewAsk` | bool | true | org |
| `automations.reviewDelayMin` | int | 60 | org |
| `automations.reviewMinTotal` | money | 0 | org |
| `automations.supplierNotify` | bool | true | org |
| `optOutKeywords` | list | STOP, إلغاء, وقف, الغاء, unsubscribe | platform |

---

## Headline 5 — Conversation analytics (تحليلات المحادثات)

### Capabilities

| # | Capability | Who | Data / properties | States | Rules & edge cases | Permission | Notifications | Audit | Reports / KPIs | Smart layer |
|---|---|---|---|---|---|---|---|---|---|---|
| 5.1 | زمن أول رد / First response time | manager, owner | from first inbound to first human/out reply per conversation (`responseTimes`) | — | automated replies excluded when `excludeAutomated`; business hours only | `reports.view` | — | — | median, p90, by staff | — |
| 5.2 | زمن الرد العام / Average reply time | manager | every inbound → next out | — | ignores gaps > 24 h (new session) | `reports.view` | — | — | avg reply | — |
| 5.3 | التحويل من محادثة لطلب / Chat → order conversion | owner | conversations with an order by same customer/phone within `conversionWindowHours`, or `message.orderId` | — | one order counted once | `reports.view` | — | — | conversion %, revenue from chat | — |
| 5.4 | أكتر الأسئلة / Top questions | manager | intent clustering (`classifyQuestion`) → price, menu, hours, location, delivery time, booking, complaint, allergy, payment, offers | — | Arabic normalisation, English too | `reports.view` | — | — | top 10 | suggests a quick reply for each top question |
| 5.5 | المزاج / Sentiment | manager | lexicon sentiment (`sentimentOf`) Arabic dialects + English + emojis, negation («مش حلو») | positive / neutral / negative | per message & per conversation (last 3 inbound weighted) | `reports.view` | negative → manager in-app when `alertOnNegative` | — | % negative, trend | flags conversations to call back |
| 5.6 | مقارنة الفروع / Branch comparison | owner | group by `branchId` | — | central number = «المركزي» | `reports.view` | — | — | per branch table | — |
| 5.7 | أداء الموظفين / Staff performance | manager | per assignee: handled, first response, SLA hits | — | needs ≥ 3 conversations to rank | `reports.view` | — | — | leaderboard | — |
| 5.8 | حجم بالساعة / Volume by hour | manager | inbound per hour of day (Cairo) | — | — | `reports.view` | — | — | heat strip | staffing hint for busy hours |
| 5.9 | SLA / SLA compliance | manager | ok / breach counts | — | — | `reports.view` | — | — | hit % | — |
| 5.10 | تحليلات الصوت / Voice analytics | owner | `voiceSessions` intents, orders via voice, dictation edits | — | — | `reports.view` | — | — | sessions, voice orders | — |
| 5.11 | تصدير / Export CSV | owner, accountant | — | — | UTF-8 BOM for Excel Arabic | `reports.view` | — | export audited | — | — |
| 5.12 | فترة التقرير / Period picker | manager | today / 7d / 30d | — | Cairo day boundaries | `reports.view` | — | — | — | — |

### Settings (Settings.conversations.analytics)

| Setting | Type | Default | Scope |
| --- | --- | --- | --- |
| `analytics.period` | `today \| 7d \| 30d` | `7d` | user |
| `analytics.responseTargetSec` | int | 300 | org |
| `analytics.conversionWindowHours` | int | 24 | org |
| `analytics.sentimentEnabled` | bool | true | org |
| `analytics.topQuestions` | int | 10 | org |
| `analytics.excludeAutomated` | bool | true | org |
| `analytics.branchCompare` | bool | true | org |
| `analytics.alertOnNegative` | bool | true | org |
| `analytics.businessHoursOnly` | bool | true | org |
| `analytics.minForRanking` | int | 3 | org |
| `analytics.export` | bool | true | org |

---

## Data model (0112_voice_conversations.sql)

* `settings.voice jsonb`, `settings.conversations jsonb` (nullable; defaults in code).
* `conversations` + `branch_id uuid null`, `priority text default 'normal'`, `first_response_at timestamptz`, `resolved_at timestamptz`, `sentiment text`.
* `conversation_notes(id, restaurant_id, conversation_id → conversations, body ≤ 2000, author_id, mentions uuid[], pinned bool, created_at, updated_at)`.
* `voice_notes(id, restaurant_id, branch_id, task_id text, task_title, transcript ≤ 4000, duration_sec 0–600, audio_path null, author_id, lang, status open|done, done_by, done_at)`.
* `voice_sessions(id, restaurant_id, branch_id, surface guest|waiter|kitchen|manager, mode, turns, intents jsonb, orders_placed, duration_sec, transcript jsonb null, audio_stored bool default false check (audio_stored = false or …))`.
* RLS: inbox notes read/write by the `messages.use` roles (owner, admin, manager, cashier), delete manager+; voice notes read by every member of that branch (empty `branch_ids` = all branches), written by manager+, marked done by staff of that branch; sessions inserted by any member, read by owner/admin/manager/chef/accountant; `audio_stored` is forced false. Helper `voice_can(restaurant, branch, roles[])` is `security definer`, `set search_path = ''`, EXECUTE revoked from public and anon. Test: `PGUSER=postgres supabase/tests/voice_run.sh`.

## Environment (owner setup)

| Env | Needed for | Without it |
| --- | --- | --- |
| `ELEVENLABS_API_KEY` (+ `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL`) | server TTS (1.6) and server STT (2.4, Scribe) | browser voices / browser recognition |
| `OPENAI_API_KEY` | alternative server STT (`VOICE_STT_PROVIDER=openai`) | browser recognition |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` | central Sufra number (4.13) | click-to-chat + demo inbox |
| per-tenant WABA in Vault (`messaging_wa_credentials`) | restaurant’s own number | central number when mode = both |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | TTS storage cache, auth on voice endpoints | memory cache, `SUFRA_API_KEY` header |
| `ANTHROPIC_API_KEY` | smart waiter AI answers (Guest team) | local menu answers |

## Build status (what ships in this pass)

| Surface | File | Notes |
| --- | --- | --- |
| Pure logic + 85 tests | `src/modules/voice/lib/*` (numbers, menuMatch, dialects, tts, dictation, intents, respond, dialog, kitchenAlerts, waInbox, waOrders, waAutomations, analytics, settings) | `npx vitest run src/modules/voice` |
| Speech engines | `ui/speech.ts` (Speaker: one utterance per page, server TTS → browser fallback on 501/timeout; Listener: Web Speech API or MediaRecorder → `/api/voice-stt`, nothing kept), `ui/prefs.ts` (device prefs `sufra.voice`, `sufra.a11y`) | |
| Speak buttons in the guest menu | `guest/GuestSpeak.tsx` mounted additively in `guest/ui/Menu.tsx` (category), `guest/ui/ItemSheet.tsx` (item), and as the smart waiter's `speakSlot` (mic → voice page) on `TablePage` / `OnlinePage` | |
| Public voice page | `guest/VoiceGuestPage.tsx` (+ `VoiceWaiter.tsx`, `AudibleMenu.tsx`) | Alt+Shift+A toggles accessibility mode |
| Staff | `VoiceHub.tsx` (`/voice`, `/voice/dictation`, `/voice/kitchen`, `/voice/notes`), `staff/VoiceSettingsPage.tsx` (`/settings/voice`) | |
| WhatsApp | `whatsapp/BoardPage.tsx`, `AnalyticsPage.tsx`, `AutomationsPage.tsx` as tabs of `/messages` | sends only through `MessagingService` |
| Server | `api/voice-tts.ts`, `api/voice-stt.ts` → `api/_dist/voice.cjs` | |
| DB | `supabase/migrations/0112_voice_conversations.sql`, `supabase/tests/voice_test.sql` + `voice_run.sh` | |

### Second pass — the earlier gaps, closed

| Gap | Now | Where |
| --- | --- | --- |
| Guest pages used currency defaults | `guest_voice_settings(slug, table)`: SECURITY DEFINER, `search_path ''`, an explicit allow-list (dialect with the table's branch override, rate, pitch, voice preference, TTS provider + voice id, menu reading, accessibility defaults, chat basics). Staff settings never leave the database. Not configured / error / demo copy → currency defaults (`publicVoiceFrom`). Cached once per slug+table per page load. | `0113_voice_ops.sql`, `lib/settings.ts`, `ui/guestVoice.ts`, `GuestSpeak.tsx`, `VoiceGuestPage.tsx` |
| Guest sessions not logged | `guest_voice_log(...)`: counts and intents only (keys `^[a-z_]{1,24}$`, ≤20, values clamped), no audio, transcript text only when the new setting `chat.guestTranscripts` (default **off**) is on. Rate limits: 20/table/hour and 300/restaurant/hour in SQL, plus 3 per 10 min per device. Anon EXECUTE registered with the security team's `rpc_exposure` list. | `0113`, `0166_voice_rpc_exposure.sql`, `lib/guestLog.ts` |
| «Keep audio» stored text only | Private bucket `voice-notes` (`<restaurant_id>/<uuid>.<ext>`, audio types, 2 MB). Members read, managers write and delete. Playback through 10-minute signed URLs. The trigger `voice_notes_audio_guard` drops the path when `staff.notesKeepAudio` is off, when it is outside the restaurant's folder, or when a non-manager sets it, and stamps `audio_expires_at` from the new setting `staff.notesAudioRetentionDays` (1–90, default 14). Auto-delete runs in the schedule: `voice_expired_audio` → Storage API delete → `voice_clear_audio`, all service-role only. The demo copy purges in the page. | `0113`, `lib/noteAudio.ts`, `ui/noteAudio.ts`, `staff/VoiceNotesPage.tsx` |
| Automations sent only on tap | Vercel Schedules `voice-automations` (every 15 min, path target `/api/voice-cron` with `CRON_SECRET`). Events come from `collectEvents` (shared with the page) and pass through `decide`. Each event first claims a row in `wa_automation_runs` (unique restaurant+kind+event+mode) and only then sends, so it is sent once even when runs overlap. Without WhatsApp keys, or with `?dry=1`, the run is a dry run: it logs what it would send (masked phone) as mode `dry`. Texts use the restaurant's time zone. Up to 50 sends per restaurant per run. The same run also clears transcripts past `chat.transcriptRetentionDays`. The last 30 runs are shown on `/messages/automations`. | `api/_lib/voice-jobs.ts`, `api/voice-cron.ts`, `lib/autoCore.ts`, `whatsapp/ScheduleCard.tsx`, root `vercel.json` |
| TTS cache warm-up missing | `/api/voice-warm` (manager JWT): the staff app sends the exact lines guests hear, for the default dialect and every branch dialect. The server skips items whose text hash matches `voice_tts_manifest`, generates up to 25 per call into the private `tts-cache` bucket under the same key live requests use, and removes items that are gone. It runs 20 s after a menu item is saved (`ItemEditor`, additive) and from the «جهّز دلوقتي» button in voice settings. | `lib/warmPlan.ts`, `ui/warm.ts`, `staff/VoiceSettingsPage.tsx` |

New settings: `chat.guestTranscripts` (H2), `staff.notesAudioRetentionDays` (H3). The «keep note audio» switch is now on
the settings page.

Owner setup added: `CRON_SECRET` (≥16 random chars) for the schedule.

Still open:
- The schedule uses a `path` target with `CRON_SECRET`, because `@vercel/schedules` is not installed. Next step: move to a private `function` target with `handleSchedule` and keep the schedule name.
- Automated texts are free-form. Outside Meta's 24-hour window they need approved templates, and the run records those sends as `failed` with Meta's error.
- The nightly schedule does not pre-warm TTS: the spoken lines are built in the app.

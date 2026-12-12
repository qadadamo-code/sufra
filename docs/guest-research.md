# Guest experience — research notes (what best-in-class does, and what Sufra took)

Scope: the QR table, booking, online ordering, AI waiter, and marketplace search. The full spec is in
`docs/spec/guest.md`.

## Sources

1. **Toast — AI in restaurants** (blog, pos.toasttab.com/blog). Covers AI menu assistants, upsell prompts and
   staff-controlled recommendations.
   https://pos.toasttab.com/blog/on-the-line/ai-in-restaurants and https://pos.toasttab.com/blog/on-the-line/ai-improving-restaurant-customer-service
2. **Toast — reservation policies** (deposits, no-show and cancellation windows).
   https://pos.toasttab.com/blog/on-the-line/reservation-policies
3. **QSR Magazine — AI ordering in 2026.** Covers conversational ordering, guardrails, and confirming before charging.
   https://www.qsrmagazine.com/story/how-ai-is-changing-quick-service-restaurant-ordering-in-2026/
4. **LiveChatAI — AI chatbots for restaurants.** Use cases include allergens, recommendations, reservations and
   escalation to staff. https://livechatai.com/blog/restaurant-chatbot
5. **sunday — digital bill & pay at table.** Covers split by item, equal or custom split, tip presets, and review
   prompts after paying. https://sundayapp.com/digital-bill/ and https://sundayapp.com/en-gb/pay-at-table/
6. **elmenus (App Store listing).** The Egyptian reference for Arabic menu search, dish photos, reorder and
   delivery. https://apps.apple.com/eg/app/elmenus/id1023911063
7. **Resy — maximize your revenue.** Covers deposits on peak slots, waitlist ("Notify"), and the share of
   covers booked online. https://resy.com/resyos/restaurant-solutions/maximize-your-revenue/
8. **OpenTable — restaurant resources.** Covers reminders, the effect of confirmation on no-shows, and
   occasion tags. https://restaurant.opentable.com/resources/

## What the leaders do → what Sufra does

| Pattern | Seen in | Sufra |
| --- | --- | --- |
| Pay at table: split by item, equal, or custom; tip presets; rating after payment | sunday, Toast | Existing Bill flow, plus `qr.splitModes`, `tipPresetsPct`, `feedbackAfterPay` and `lowRatingAlert` settings |
| Group / table ordering: every phone adds to one cart | sunday, Toast Mobile Order & Pay | `group.ts` (merge where the latest revision wins, rounds, cap, prune) + `GroupCart.tsx`, using a 4-digit table code and the Supabase Realtime broadcast with a BroadcastChannel fallback |
| Dietary and allergen filters, labelled as estimates | elmenus, LiveChatAI | `waiter/dietary.ts` (explicit tags win) + chips in the menu and the item sheet, marked "تقريبي" (estimate) |
| Reorder favourites | elmenus, Toast | `favourites.ts` + "اطلب تاني" (order again) strip |
| AI assistant grounded in the live menu, with upsell controlled by staff | Toast, QSR | The model can only call `search_menu` and `get_item`; promoted and excluded items, upsell level, and max per reply are settings |
| Never take an action without confirmation | QSR, LiveChatAI | The model only proposes; the guest taps Add or Confirm on each card. Proposals are re-validated on the client |
| Graceful offline / no-AI mode | — | `localAnswer()` gives rule-based Egyptian-Arabic answers when there is no key (501), when the service is busy (503), or on a network error |
| Deposits only where they pay off (peak, large parties), refundable until a cut-off | Resy, Toast | `depositFor()` uses Cairo time, with modes `off`, `large_parties`, `peak` and `always`, plus refund hours and a policy-agreement checkbox |
| Waitlist / notify-me when full | Resy | `booking_waitlist` + `guest_waitlist_join` RPC (rate-limited) |
| Reminders and confirmations cut no-shows | OpenTable | WhatsApp click-to-chat confirmation, an .ics file with an alarm, and `reminderTimes()` exposed for the Voice team |
| Occasion tags | OpenTable | 7 occasions mapped to floor tags |
| Arabic search that tolerates dialect and typos, and parses intent | elmenus | `arabic.ts` synonyms + `intent.ts` turn "كافيه فيه واي فاي مفتوح دلوقتي" (a café with wifi, open now) into filters. When the literal text matches nothing, the understood filters are used |
| Honest data | — | The "Verified only" filter uses real OSM tags only. The places that are not partners get "احجز بالتليفون" (book by phone) with their real phone number, never a fake online booking |

## Decisions specific to Egypt

- **Language:** Egyptian Arabic first; English second.
- **Money:** prices are shown in ج.م (EGP) with Western digits in amounts, which matches elmenus and receipts.
- **WhatsApp:** it is the primary confirmation channel. Click-to-chat (`wa.me`) works today with no API. Automated
  sending is left to the Voice & Conversations team.
- **Peak time:** peak is Thursday and Friday evenings (the weekend). This is the `peakDays` default.
- **Deposits:** booking deposits are taken through a payment link sent by staff, not a card form, because that is
  how Egyptian restaurants operate today and it avoids storing card details.

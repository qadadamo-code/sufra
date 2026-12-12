# Sufra — security operations guide

How Sufra is protected and how to keep it that way. Findings and proofs: `docs/security-audit.md`.
Control catalogue (spec): `docs/spec/security.md`.

## 1. Owner actions (cannot be done from code)

| # | Where | What | Why |
| --- | --- | --- | --- |
| 1 | Supabase → Authentication → Policies | **Enable leaked-password protection** (HaveIBeenPwned) | flagged by the advisors; blocks known-breached passwords |
| 2 | Supabase → Authentication → Multi-factor | **Enable TOTP MFA** (and optionally WebAuthn) | the app's Settings → Security → "Two-step sign-in" uses it; `mfa_ok()` enforces aal2 on owner-level writes |
| 3 | Supabase → Authentication → Sessions | Time-box sessions (e.g. 30 days) and inactivity timeout (e.g. 7 days) for owner logins | server-side session expiry; the app also locks idle email sessions (`idleLockMin`) |
| 4 | Supabase → Authentication → Rate limits | Keep sign-in / OTP / token refresh limits at defaults or lower | password brute force is Supabase's side |
| 5 | Sufra app → Settings → Security | Turn on **Require two-step sign-in**; consider **New devices: need approval** | owner-level changes need aal2; unknown tablets can't use PINs |
| 6 | Vercel → Firewall | Rate-limit rules: `/api/ai-waiter` 30/min/IP, `/api/menu-read` + `/api/ai-read` 10/min/IP, `/api/pay-intent` 20/min/IP, `/api/push-relay` 60/min/IP, `/api/*` 300/min/IP; enable Attack Challenge Mode during incidents | in-function limiters are per instance |
| 7 | Vercel → Project → Environment Variables | Mark every server variable below as **Sensitive**; never prefix a secret with `VITE_` | `VITE_*` is compiled into public JS |
| 8 | After each deploy | `supabase/apply.sh` (re-runs `sufra_security.lockdown()` + `attach_chain()`), then Supabase **Advisors → Security** must be clean | new functions from any team are closed to anon by default |
| 9 | Weekly | Settings → Security → **Verify the log**; copy `audit_chain_head(restaurant)` hash to an off-site note | anchors the tamper-evident chain outside the database |
| 10 | Supabase → Database → Backups | Enable PITR (point-in-time recovery) on the production project | restore after an incident (see §8) |

## 2. Environment variables

**Public (compiled into the browser — never secrets):** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
`VITE_GOOGLE_MAPS_KEY` (restrict by HTTP referrer in Google Cloud), `VITE_GOOGLE_MAP_ID`, `VITE_API_BASE`,
`VITE_HAS_API`, `VITE_FULL`, `VITE_WAITLIST_SMS_PROVIDER`.

**Server-only (Vercel functions; Sensitive):**
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUFRA_API_KEY`, `CRON_SECRET`,
`ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`, `ELEVENLABS_MODEL`,
`ELEVENLABS_VOICE_ID`, `AI_READ_PER_MINUTE`, `AI_WAITER_PER_MINUTE`, `PAY_PROVIDER`, `PAY_PUBLIC_BASE_URL`,
`PAY_ALLOWED_ORIGINS`, `PAYMOB_*`, `KASHIER_MERCHANT_ID`, `KASHIER_API_KEY`, `KASHIER_SECRET_KEY`, `KASHIER_MODE`,
`MOYASAR_SECRET_KEY`, `MOYASAR_WEBHOOK_SECRET`, `MOYASAR_PUBLISHABLE_KEY`, `WHATSAPP_PROVIDER`, `WHATSAPP_TOKEN`,
`WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_GRAPH_VERSION`,
`WHATSAPP_DEFAULT_RESTAURANT_ID`, `D360_API_KEY`, `RESEND_API_KEY`, `SUPPORT_EMAIL_FROM`, `SUPPORT_EMAIL_TO`,
`SUPPORT_WEBHOOK_URL`, `SUPPORT_WEBHOOK_SECRET`, `PTT_PROVIDER`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`,
`LIVEKIT_API_SECRET`, `AGORA_APP_ID`, `AGORA_APP_CERTIFICATE`, `ZELLO_API_KEY`, `ZELLO_NETWORK`, `VOICE_STT_PROVIDER`,
`ZATCA_ENV`, `PARTNERS_BUCKET`, `RATE_LIMIT_BACKEND` (`supabase` = shared counter in the database through
`rpc/rate_hit`, service key only; anything else / unset = per-instance), `AI_WAITER_GLOBAL_PER_MINUTE` (default 20 per
IP across instances), `ADS_EVENT_GLOBAL_PER_MINUTE` (default 120 per IP). The shared limiter falls back to the
per-instance one when the database is slow (800 ms) or down. PIN endpoints are limited globally in the database
itself (`pin_gate`).

Rule for every feature: a missing key must not crash it — the endpoint answers `501 …_not_configured` (as the AI,
payments, WhatsApp and ZATCA endpoints already do) and the screen shows "needs owner setup: <ENV_NAME>". Rotate any key that was ever pasted into chat, a ticket or a commit. The repo and
its full git history were scanned on 2026-12-12: no live secrets (see audit "Checked and clean").

## 3. Database rules (every team)

1. Every new table: `alter table … enable row level security` + policies by `restaurant_id` (and `branch_id` where
   the table is per branch). `supabase/tests/security_test.sql` §1 fails on any table without RLS.
2. Every `security definer` function: `set search_path = ''` (or `public, extensions`), role check inside
   (`has_role` / `is_member`), and **no anon EXECUTE**. `sufra_security.lockdown()` revokes PUBLIC and anon from
   every definer function not in `sufra_security.rpc_exposure`.
3. To expose a function to signed-out guests, add one row in a migration:
   `insert into sufra_security.rpc_exposure (fn, anon, staff, note) values ('guest_xyz', true, true, 'why') on conflict (fn) do update set anon = excluded.anon;`
   Then justify it in review: input validated, rate-limited, returns only public fields.
4. Money/people/settings tables: add the table to `sufra_security.audited` (0121) so changes are hash-chained.
5. Secrets in rows (`*_hash`, tokens): never selectable by clients; `log_change` strips known secret keys — name new
   secret columns `*_hash` / `secret*` / `token*` so they are stripped too.

## 4. Authentication model

- **Owner / admin / manager**: email + password (Supabase Auth); optional/required TOTP (Settings → Security). Owner
  writes to people, settings and the restaurant row need an aal2 session when the account has TOTP.
- **Staff on shared devices**: PIN (bcrypt cost 10, server-side). Lockout: per device 10 misses/24 h, per login
  10/24 h, per restaurant 30/h, per person 5 misses since their last success, per IP 40/24 h; exponential back-off
  30 s → 1 h. Owner/manager can clear locks (Settings → Security).
- **New phone**: `link_device` (mobile + PIN), per phone 5 misses/24 h, per IP 10/24 h, global breaker 200/10 min.
- **Devices**: every browser has a random `x-sufra-device` id; Settings → Security lists devices; "need approval"
  makes unknown devices wait; "block" stops PIN use on a device immediately.
- **Acting person (0170)**: the device login is not the actor. A PIN (or a password typed in the last 10 minutes)
  returns a short-lived random actor token, bound to the login + device + person (hash stored, `maxSessionHours`,
  next PIN ends the previous one). The app sends it as `x-sufra-actor`; voids, comps/discount increases, prices below
  the menu floor, refunds and cash movements are refused on the server (`actor_required`, `step_up_required`,
  `price_override`, `actor_mismatch`) unless that person's role — with the owner-edited matrix applied — allows it.
- **Step-up**: otherwise a manager types their PIN on this device; the grant is bound to the person who asked and to
  this device (`step_up_grants.for_actor`), valid `stepUpTtlMin`. Remote approvals are bound to the requester. The
  manager's signed-in account alone no longer counts.
- **Offline**: writes queued offline replay with the token they were made with; anything the server cannot verify is
  held in Settings → Security → "Waiting for your review" (owner/admin apply or reject), never applied silently.
- **Sessions**: Settings → Security → "Signed-in sessions" lists every login with device, IP and last activity; sign
  out one session, a person everywhere, or a device. Devices check every 2 minutes and sign out when revoked.
- **Idle lock**: PIN sessions pause after `autoLockMinutes`; email sessions lock after `idleLockMin` (default 120).
- **Sign-out** clears the PIN session, the biometric PIN cache, the service worker's token copy and API caches.
- **Fingerprint sign-in**: only with WebAuthn PRF (the key never leaves the authenticator).

## 5. Headers

Defined in `vercel.json` (later rules override earlier ones for the same header):

| Path | Headers |
| --- | --- |
| all | `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin`, `X-Permitted-Cross-Domain-Policies: none` |
| `/` (site) | CSP: `default-src 'self'`; scripts `'self'` + one SHA-256 hash; styles self + Google Fonts; connect self + `*.supabase.co` + map tiles/geocoder; frames Google Maps only; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`; `frame-ancestors 'none'`; `upgrade-insecure-requests`. `Permissions-Policy`: camera off, mic/geolocation self, payment/usb/serial/hid/midi/topics off. `X-Frame-Options: DENY` |
| `/app` | CSP as above plus `cdn.jsdelivr.net` (OCR/ffmpeg workers), currency API, OSM tiles, the local print bridge `http://localhost:17777`; `worker-src 'self' blob:`; camera/mic/geolocation self (scanner, radio, delivery) |
| `/api/*` | `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'`, `X-Frame-Options: DENY` |

Changing the CSP: (1) add only the exact origin; (2) after editing an inline `<script>` in an `index.html`, rebuild
and recompute its hash: `node -e "const s=require('fs').readFileSync('dist/index.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1];console.log(require('crypto').createHash('sha256').update(s).digest('base64'))"`;
(3) a custom Supabase domain must be added to `connect-src` (https + wss).

## 6. API rules

Every endpoint: authenticate (Supabase JWT or constant-time API key), authorise (membership + role, read with the
caller's JWT so RLS applies), validate input (types, lengths, UUIDs), cap the body (`readJsonLimited`), time out
outbound calls (`withTimeout`), rate-limit (`RateLimiter` + Vercel Firewall), answer with `secureJson` (no-store,
nosniff), never echo secrets or stack traces. Server-side fetches of user URLs go through `assertPublicHost`.
Webhooks: verify the signature on the raw body first, then the amount and currency. Helpers: `api/_lib/security.ts`.

## 7. LLM features

AI readers and the guest waiter: send the model only the data the task needs (menu and the guest's own order — never
staff records, phone numbers or payment data); menu/customer text is wrapped as data ("not instructions"), tools are read-only, per-IP and per-restaurant limits
(`AI_READ_PER_MINUTE`, `AI_WAITER_PER_MINUTE`), outputs are validated before use, model output never decides
permissions or money.

## 8. Incident playbook (short)

1. **Contain**: Settings → Security → sign out the session / person / device and block the device(s); Supabase → Auth
   → ban the user; rotate the
   affected key in Vercel; Vercel Attack Challenge Mode for floods.
2. **Assess**: Settings → Security → Verify the log; read `audit_chain` for the window (actor, device, before/after);
   `pin_attempts` for sign-in patterns; Vercel runtime logs for `/api/*`.
3. **Recover**: History & restore (single change or restore-to-time for one restaurant); PITR for the whole database.
4. **Report**: record what happened, the keys rotated, customers affected (Egypt PDPL 151/2020: notify the data
   protection centre within 72 h of a personal-data breach), and the follow-up fix.

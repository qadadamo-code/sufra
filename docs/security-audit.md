# Sufra security audit — 2026-12-12

Scope: `sufra-os` (POS / back office, Vite + React, Supabase), `sufra-web` (public site), `api/` (Vercel functions),
`vercel.json`, all SQL migrations up to `0150_loyalty_growth.sql`, git history. Method: source-to-sink tracing,
every fix backed by a test (`supabase/tests/security_test.sql`, `src/auth/*.test.ts`,
`src/modules/payments/server.test.ts`). Companion docs: `docs/SECURITY.md` (how to run it safely),
`docs/spec/security.md` (the control catalogue).

Severity follows: CRITICAL = unauthenticated takeover / full DB; HIGH = authenticated user crosses a trust boundary
(another restaurant, another person, money); MEDIUM = real path with preconditions; LOW = defence in depth.
Status: **Fixed** (code + test), **Mitigated** (detective control / partial), **Open** (owner action or follow-up).

## Attack surface map

| Surface | Who can reach it | Enforced by |
| --- | --- | --- |
| Supabase REST/RPC (`/rest/v1`) | anyone with the public anon key; signed-in users | RLS on every table, definer RPCs with role checks |
| Guest RPCs (`guest_*`, `public_sponsored*`, `link_device`, print agent) | anonymous | `sufra_security.rpc_exposure` allowlist (0120) |
| Shared POS devices | one Supabase login per device; the **acting person is chosen by PIN on the client** | PIN RPCs, step-up grants, device registry, audit chain |
| `api/ai-read`, `api/menu-read`, `api/ai-waiter` | signed-in staff / guests (waiter) | JWT + membership check, rate limits, SSRF guard |
| `api/pay-*` + webhooks | staff (intent/refund), providers (webhook) | JWT, HMAC signatures, amount check, CAS |
| `api/zatca-*` | staff + Vercel Cron | JWT / `CRON_SECRET` (constant-time) |
| `api/push-relay` | signed-in users | JWT, rate limit, timeouts, body cap |
| Static site `/`, app `/app` | everyone | CSP + security headers (`vercel.json`) |

## Findings (most severe first)

### [HIGH] F1 — PIN hashes leaked to managers through the change journal — **Fixed**
- Location: `sufra-os/supabase/migrations/0017_history.sql:37` (`log_change` copied whole rows), readable via
  `change_log_select`. Fix: `0120_security_core.sql:709` strips `pin_hash`, `secret_hash`, `token_hash`, `password`,
  `encrypted_password`, `api_key`, `secret`; secret-only updates are journaled as `{_secret_changed: true}`;
  existing rows scrubbed in the same migration.
- Exploit: any manager read `change_log.before.pin_hash` of the owner → offline brute force of a 4-digit bcrypt PIN
  takes seconds → signs in as the owner on any paired device.
- Proof: `security_test.sql` §6 (`no pin_hash in change_log`).

### [HIGH] F2 — Remote approvals could be forged — **Fixed**
- Location: `0083_staff_requests.sql:41` (`staff_requests_update` let any member update any request).
- Exploit: a cashier inserted a request, then updated it to `status = approved, data.approvedBy = <manager id>`;
  the client treated it as a manager approval for a refund/void/discount.
- Fix: trigger `staff_requests_step_up` (`0120:391`): requester is forced to `auth.uid()`, approvals start `pending`,
  only an active owner/admin/manager who is **not** the requester and passes `step_up_ok` can approve; the approval
  issues a one-off step-up grant to the requester. Proof: §5.

### [HIGH] F3 — Forged "approved by manager" on discounts — **Fixed**
- Location: `checks.discount_approved_by` had no server check.
- Fix: `checks_step_up` trigger (`0120:355`) requires the approver to be the caller's own membership or to hold an
  unexpired, unused step-up grant issued by `verify_approver_pin` / a remote approval. Proof: §5.

### [HIGH] F4 — Cross-restaurant account takeover — **Fixed**
- Location: `memberships` insert/update policies let an owner/admin set `user_id` to any login;
  `set_member_password` / `set_member_email` (`0050_pin_only_login.sql:38`) then reset that login.
- Exploit: owner of restaurant A attaches the login of a manager who also works at B, resets the password, signs in
  as that person at B.
- Fix: `memberships_user_id_guard` (`0120:688`, client writes can only set `user_id` to null or self);
  `account_shared` refusal (`0120:537,557`). Proof: §7, §7b.

### [HIGH] F5 — Undo/restore bypassed RLS on people, settings and money — **Fixed**
- Location: `0017_history.sql:84` (`_revert_change` is definer; managers could undo writes on tables they can't write).
- Fix: `sufra_security.guard_revert` (`0120:747`) injected into `_revert_change`: sensitive tables need owner/admin
  with `mfa_ok`. Proof: §6 (manager undo of memberships refused).

### [HIGH] F6 — Shared-device model: the acting person is a client-side choice — **Mitigated (residual)**
- A POS device signs in once as a Supabase account (often a manager's). Who is "acting" after a PIN is chosen on the
  client, so RLS sees the device account's role, not the cashier's.
- Mitigations shipped: PIN RPCs are server-side and throttled; every approval that matters (discount, remote approval,
  card refund) needs a server-verified step-up grant; device registry with optional owner approval/block; the
  hash-chained audit log (`0121`) records `actor_membership` + `device_id` for money/people/settings tables; fraud
  signals (`src/auth/fraudSignals.ts`) score void/discount anomalies.
- Remaining: voids, comps, price overrides and cash movements are still authorised on the device (see
  `src/auth/enforcementMatrix.ts` residual rows). Recommended next step: hidden per-device `pin-…@devices.sufra.local`
  accounts with the **lowest** role on the device and server-minted short-lived actor JWTs.

### [MEDIUM] F7 — PIN brute force and lockout laundering — **Fixed**
- Before: one counter per member, reset by any success; `verify_any_pin` (PIN-only sign-in) let a device guess
  PINs across all staff; `change_my_pin` was an unthrottled oracle for another person's PIN.
- Fix: `sufra_security.pin_gate` (`0120:136`): per device (10/24h), per login (10/24h), per restaurant (30/h), per
  person (5 misses since their last success), per phone (link), per IP; exponential back-off 30 s → 1 h; DETAIL carries
  the wait. `change_my_pin` requires being that person or a recent verified sign-in as them (`pin_verify_first`).
  Weak PINs refused (`pin_weak`). Proof: §2, §3, §6.

### [MEDIUM] F8 — `link_device` global lock = one attacker locks every restaurant — **Fixed**
- Before: a single global `device_guard` counter; now per phone and per IP with a global circuit-breaker at 200
  misses / 10 min (`0120:568`). Proof: §4.

### [MEDIUM] F9 — Card refunds: spoofed approver and double-refund race — **Fixed**
- `api/_lib/pay-handlers.ts:380` — `approvedBy` other than the caller requires `step_up_check` with the caller's JWT
  (403 `step_up_required`). `:386` — compare-and-set on `payment_intents.refunded` (409 `refund_in_progress`), released
  on failure. Proof: `src/modules/payments/server.test.ts` "payments — security".

### [MEDIUM] F10 — Payment webhooks trusted the status, not the amount — **Fixed**
- `api/_lib/pay-handlers.ts:306` — a signed "succeeded" for less than `amount + tip` or another currency is stored as
  `failed` with `amount_mismatch` / `currency_mismatch`. Proof: server.test.ts "underpaid signed webhook".

### [MEDIUM] F11 — SSRF in the menu/invoice reader — **Fixed**
- `api/_lib/ai-core.ts:181` fetched any URL a staff member pasted; a public name resolving to `169.254.169.254` or
  `10.x` passed the string check. Fix: every hop resolved and checked with `assertPublicHost`
  (`api/_lib/security.ts:163`; IPv4/IPv6 private, CGNAT, link-local, metadata, NAT64/6to4/mapped); body streamed with
  a 20 MB cap. Residual: DNS-rebinding window between lookup and connect (LOW; Vercel egress has no VPC).
  Proof: `src/auth/apiSecurity.test.ts`.

### [MEDIUM] F12 — Definer functions open to anonymous callers; mutable search_path — **Fixed**
- Supabase advisors: 63 anon-executable definer functions, 29 without `search_path`. `sufra_security.lockdown()`
  (`0120:824`) revokes PUBLIC/anon on every definer function except the allowlist (`sufra_security.rpc_exposure`),
  pins `search_path`, and is re-run by `supabase/apply.sh` after every deploy. Test §1 fails on any unexpected anon
  function, any PUBLIC grant, any missing search_path, any table without RLS.

### [MEDIUM] F13 — No CSP / security headers — **Fixed**
- `vercel.json`: strict CSP per surface (site, `/app`, `/api`), HSTS preload, nosniff, Referrer-Policy, COOP,
  Permissions-Policy, frame-ancestors 'none'. Inline scripts allowed by SHA-256 only. See `docs/SECURITY.md#headers`.

### [MEDIUM] F14 — Biometric PIN store readable without the fingerprint — **Fixed**
- `src/auth/biometric.ts`: the IndexedDB fallback kept an AES key the page itself could use, so any XSS or devtools
  user on a shared POS could decrypt saved PINs (including a manager's). Now PRF-only; old records and keys are
  deleted on first read; devices without WebAuthn PRF are not offered fingerprint sign-in.

### [LOW] F15 — Service worker kept the sign-in token after sign-out; cached error pages as the shell — **Fixed**
- `public/sw.js`: `sb-auth-clear` message deletes the `sw-auth` cache; `signOut` (`src/auth/session.tsx`) calls
  `clearAuthCaches()`; only `200 basic` navigations replace the cached shell.

### [LOW] F16 — Non-constant-time cron secret compare — **Fixed** (`api/_lib/zatca-server.ts:309`, `safeEqual`).

### [LOW] F17 — `api/push-relay` without rate limit / timeouts / body cap — **Fixed** (`api/push-relay.ts:10`).

### [LOW] F18 — Public growth-ads RPC exposes bids and targeting — **Open (owner of 0150)**
- `0150_loyalty_growth.sql:300` `lg_public_sponsored` returns `bid_model`, `bid` and `targeting` of every live
  campaign to anonymous callers: competitors read each other's bids (bid-shading / collusion aid). Vetted into the
  allowlist so the feature keeps working; recommended change: return only `ad_id, slug, placement, creative`.

### [LOW] F19 — `react-router-dom@6.30.6` advisories — **Open**
- npm audit (prod deps): open redirect via backslash/tab in `<Link>`/`redirect()`, ReDoS in `matchPath`, SSR
  hydration injection. Reachability: the app never navigates to a URL taken from the query string or user input
  (grep of `navigate(`/`params.get`), and does not use SSR → not exploitable today. Fix needs v7 (major); schedule it.
  `sufra-web`: 0 vulnerabilities.

### [LOW] F20 — Void / comp / price-override / cash movements authorised on the device — **Mitigated**
- No server check of *who* pressed void (see F6). All such writes are in the audit chain (watched columns) and feed
  the cashier anomaly score. Listed as residual rows in `src/auth/enforcementMatrix.ts`.

### [LOW] F21 — `audit_log` rows are client-written — **Mitigated**
- `audit_log` insert is open to every staff role (by design, the app writes its own breadcrumbs). It is not evidence;
  the tamper-evident record is `audit_chain` (0121), written only by triggers, append-only, verifiable.

## Checked and clean

- Secrets in code and git history: scanned every commit (JWT, Supabase secret/publishable, AWS, OpenAI, Anthropic,
  Google, Stripe, GitHub, Slack, private keys, Postgres URLs, generic key=value). Two hits, both benign: a PEM label in
  a comment (`src/lib/zatca/crypto.ts:69`) and ZATCA's published sandbox sample (`src/lib/zatca/fixtures.ts:55`).
  `.env` files are git-ignored; only `.env.example` files are tracked. No `VITE_*` variable carries a server secret.
- XSS: React escapes by default; the only two `dangerouslySetInnerHTML` uses render a locally generated QR SVG
  (`src/modules/cc/host/HostPage.tsx:523`) and a constant stylesheet (`src/fx/LiquidNavbar.tsx:540`); the print
  helpers escape every value with `esc()` (`src/modules/cc/finance/ui.tsx:160`). CSP blocks inline script anyway.
- Webhook signatures: Paymob/Kashier HMACs, Moyasar `secret_token` and WhatsApp `X-Hub-Signature-256` are verified
  in constant time before parsing (`api/_lib/pay-core.ts:135,164,179`, `api/_lib/wa-server.ts:274`).
- CORS: payment endpoints use `PAY_ALLOWED_ORIGINS`; other APIs are same-origin.
- LLM surfaces (`api/_lib/ai-waiter.ts`, readers): read-only tools, per-IP/per-restaurant limits, menu text framed as
  data, no secrets in prompts.
- RLS: every table in `public` has RLS enabled (asserted by §1 on every run, including tables added by other teams).

## Coverage and limits

- Could not test live Supabase Auth (leaked-password protection, MFA factor enforcement, session timebox) — owner
  settings, see `docs/SECURITY.md#owner-actions`.
- Browser CSP was verified against the built HTML hashes; re-verify after changing any inline `<script>`.
- Edge rate limiters are per instance; production needs Vercel Firewall rules (listed in SECURITY.md).

## Do this first

1. Owner: enable leaked-password protection + TOTP MFA in Supabase Auth; set `mfaRequired` in Settings → Security.
2. Deploy 0120/0121 with `supabase/apply.sh` (re-runs `lockdown()` and `attach_chain()`), then run the advisors again.
3. Plan the per-device least-privilege login (F6) — it closes the largest residual class.

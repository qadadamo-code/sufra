# Security — الأمان (spec)

Owner's words: «أكثر نظام وواجهة آمنة». Depth standard: `docs/spec/DEPTH-STANDARD.md`.
Findings and proofs: `docs/security-audit.md`. Operations: `docs/SECURITY.md`.

**Status legend:** **B** = built and tested (file in brackets) · **P** = partial (what's missing is named) ·
**O** = owner setup (a Supabase / Vercel switch, no code) · **N** = next (designed here, not built yet).

**How to read the tables.** Each headline lists its capabilities. Every capability row fills the template:
- **Who** uses it.
- **Data / properties**: every row carries `restaurant_id` (org) and `branch_id` where per branch.
- **States** and who moves them.
- **Rules & edge cases.**
- **Permission** that gates it.
- **Notifications.**
- **Audit**: CH = the hash-chained `audit_chain` (0121); AL = the app's `audit_log`; PA = `pin_attempts`.
- **Reports / KPIs.**
- **UI states**: every screen covers empty, loading, error, offline, 360 px, RTL. Only the extras are listed.
- **Smart layer.**

Settings tables give name, type, default, scope and status.

Shared data added by this work:
- **0120:**
  - `pin_attempts` (kind, ok, restaurant_id, membership_id, uid, device_id, ip, phone_key, at)
  - `security_devices` (restaurant_id, device_id, status, label, first/last_seen, last_member_id, last_uid, last_ip, user_agent, decided_by/at)
  - `step_up_grants` (restaurant_id, approver_id, for_uid, device_id, via, request_id, uses, max_uses, expires_at)
  - `settings.security` (jsonb)
  - `sufra_security.rpc_exposure` (fn, anon, staff, note)
- **0121:** `audit_chain` (restaurant_id, seq, at, table_name, row_id, op, actor_uid, actor_membership, device_id, summary, prev_hash, hash).

---

## H1. Authentication — الدخول (PIN, password, MFA TOTP, passkeys, device registration, session log, remote sign-out)

| # | Capability (AR / EN) | Who | Data | States | Rules & edge cases | Perm | Notify | Audit | Reports | UI | Smart | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1.1 | دخول بالرقم السري / PIN sign-in | all staff | `memberships.pin_hash` (bcrypt 10) | locked → signed-in → resting → locked | server-side verify only; PIN never stored in clear; offline keeps an existing PIN session | `pos.use` etc. by role | — | PA row each try | sign-ins/24h | PIN pad, wait countdown from server | PIN-only identifies the person (`verify_any_pin`) | **B** (0120 `verify_staff_pin`/`verify_any_pin`) |
| 1.2 | قفل بعد المحاولات / brute-force lockout | system | PA | open → locked (backoff) → open | device 10/24h, login 10/24h, restaurant 30/h, person 5 since last success, IP 40/24h; backoff 30 s ×2 → 1 h; DETAIL = seconds | — | owner sees misses in Security | PA | misses/24h | "استنى N ثانية" | doubling backoff; per-person lock so others keep working | **B** (`pin_gate`, §2–3 tests) |
| 1.3 | فك القفل / clear lockouts | owner, admin, manager | PA | locked → open | deletes last 24h misses of that restaurant only | security RPC role check | — | AL | — | button in Security | — | **B** (`security_clear_pin_locks`) |
| 1.4 | رقم سري قوي / PIN strength | all | — | — | refuses 0000, 1234, repeats, sequences (`pin_weak`) | — | — | — | users without PIN | inline error | suggests a random PIN | **B** (`set_staff_pin`, `change_my_pin`) |
| 1.5 | تغيير رقمي السري / change my PIN | all | — | — | old PIN + throttled; another person's PIN can't be probed (`pin_verify_first`) | self | — | CH memberships `pin_hash_changed` | — | dialog | — | **B** |
| 1.6 | دخول بالإيميل / password sign-in | owner, admin, manager, accountant | Supabase Auth | signed-out → aal1 → aal2 | min length 8; leaked-password check | — | — | Supabase auth logs | — | sign-in page | — | **B** + **O** (leaked-password protection) |
| 1.7 | الدخول بخطوتين / TOTP MFA | owner, admin, platform_admin | `auth.mfa_factors` | off → enrolling → on; session aal1 → aal2 | enrol via QR + manual secret; owner-level writes need aal2 when a factor exists or `mfaRequired` | restrictive RLS `mfa_ok()` | toast | CH settings/memberships | — | QR, OTP input, "code needed" badge | asks for the code only when an owner action needs it | **B** (`MfaCard`, `mfa_ok`, §8 test) + **O** (enable TOTP in Supabase) |
| 1.8 | مفاتيح المرور / passkeys + fingerprint unlock | all | WebAuthn PRF record (local) | off → offered → on | PRF only (key stays in the authenticator); no IndexedDB key fallback; old records wiped | self | offer after a PIN sign-in | — | — | "turn on fingerprint" offer | offered only on capable devices | **B** (`biometric.ts`); Supabase passkey login **N** |
| 1.9 | تسجيل الجهاز / device registration | system | `security_devices` | new → active / pending → active / blocked | random 128-bit id per browser in `x-sufra-device`; registers after boot; never blocks the screen | — | owner sees pending | CH `security_devices` | devices by status | — | — | **B** (`security_device_register`, `session.tsx`) |
| 1.10 | موافقة الأجهزة / device approval & block | owner, admin | `security_devices.status` | pending → active ⇄ blocked | with approval on, unknown devices can't use PINs (`device_pending`); blocked device gets no roster | owner/admin + aal2 | PIN screen explains | CH | — | Approve / Block buttons | — | **B** (Security page, §9 test) |
| 1.11 | ربط موبايل جديد / link a phone | staff | PA (`phone_key`) | — | per phone 5/24h, per IP 10/24h, global breaker 200/10 min; 24-byte one-time password | anon allowlisted | — | PA | — | — | — | **B** (`link_device`, §4) |
| 1.12 | قفل عند عدم الاستخدام / idle lock | all | settings | ready → resting / locked | PIN: `autoLockMinutes`; email: `idleLockMin` (default 120), also checked after laptop sleep | — | — | — | — | PIN pad / lock screen | — | **B** (`idle.ts`, AppShell) |
| 1.13 | خروج آمن / safe sign-out | all | caches | — | clears PIN session, biometric cache, SW token copy (`sw-auth`), API caches | — | — | — | — | — | — | **B** (`clearAuthCaches`, `sw.js`) |
| 1.14 | سجل الجلسات + خروج عن بعد / session log & remote sign-out | owner, admin | `auth.sessions` + `security_devices.last_session_id` + `actor_sessions` + `security_session_revocations` | active → revoked | list per session (device, IP, last activity, aal, acting tokens); sign out a session, a person everywhere, or a device; admin can't sign out the owner; login shared with another restaurant → `account_shared`; revoked devices sign out on the next 2-min poll | owner/admin + aal2 | device signs out | CH `security_session_revocations` | sessions per device | Settings → Security "Signed-in sessions" + device "Sign out" | — | **B** (0170 `security_sessions` / `security_revoke_*`, `SessionsCard.tsx`, §16 test) |

**Settings (H1)**

| Name | Type | Default | Scope | Status |
|---|---|---|---|---|
| security.deviceApproval | "off" \| "required" | off | restaurant | **B** |
| security.mfaRequired | boolean | false | restaurant (owner/admin) | **B** |
| security.idleLockMin | number (1–720) | 120 | restaurant | **B** |
| security.maxSessionHours | number (1–720) | Supabase session timebox; actor-token lifetime (clamped 1–72, default 12) | restaurant | **B** for actor tokens (0170); login timebox enforced by Supabase **O** |
| settings.autoLockMinutes | number | existing | restaurant/device | **B** (existing) |
| pin.deviceThreshold / window / cap | int / interval / interval | 10 / 24h / 1h | platform (SQL) | **B** |
| pin.memberThreshold / cap | int / interval | 5 / 5 min | platform (SQL) | **B** |
| pin.restaurantThreshold / window / cap | int / interval / interval | 30 / 1h / 15 min | platform (SQL) | **B** |
| pin.ipThreshold | int | 40 (10 for link) | platform (SQL) | **B** |
| pin.bcryptCost | int | 10 | platform (SQL) | **B** |
| link.globalBreaker | int / window | 200 / 10 min | platform (SQL) | **B** |
| auth.leakedPasswordProtection | boolean | off → **on** | Supabase project | **O** |
| auth.minPasswordLength | int | 8 | Supabase + `set_member_password` | **B** |

---

## H2. Authorization — الصلاحيات (role, branch, permission keys, tenant isolation tests)

| # | Capability | Who | Data | States | Rules | Perm | Notify | Audit | Reports | UI | Smart | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2.1 | صلاحيات الأدوار / role matrix | all | `permissions.ts` MATRIX | — | 11 roles × 70 permission keys | each key | — | — | permissions per role | hidden buttons | — | **B** (owner-edited `bo_docs` matrix applied as overrides in `can()` and `sufra_security.role_perms`: owner keeps settings/staff/audit, no platform keys, unknown keys ignored) |
| 2.2 | مصفوفة التنفيذ / enforcement matrix | dev, auditor | `enforcementMatrix.ts` | — | every sensitive permission/action → server markers or an explicit residual; test fails if a marker disappears | — | — | — | coverage | — | — | **B** (enforcementMatrix.test.ts, incl. override guardrails and the server copy of the matrix) |
| 2.3 | عزل المطاعم / tenant isolation | system | RLS `is_member`/`has_role` | — | every table has RLS (test §1); cross-restaurant read/write tests (§7) | — | — | — | — | — | — | **B** |
| 2.4 | عزل الفروع / branch scope | manager, cashier | `in_branch()` | — | checks/orders/payments/service_calls/reservations limited to the member's branches | — | — | — | — | branch switcher | — | **B** (0001) |
| 2.5 | موافقة المدير (خطوة إضافية) / server step-up | manager → cashier | `step_up_grants` | issued → used (×5) → expired | TTL `stepUpTtlMin`; grant bound to the caller login + device | approver is owner/admin/manager | approval toast | CH `step_up_grants` | grants/24h | PIN dialog | — | **B** (§5) |
| 2.6 | موافقة عن بعد / remote approval | manager | `staff_requests` | pending → approved/rejected → used/cancelled | approver ≠ requester; kind immutable; approval issues the grant | trigger | push + sound | CH `staff_requests` | — | inbox | — | **B** |
| 2.7 | حماية ربط الحسابات / login attach guard | system | `memberships.user_id` | — | clients set only null or self | trigger | — | CH | — | — | — | **B** (§7) |
| 2.8 | حساب مشترك / shared-login reset guard | owner/admin | — | — | no password/email reset of a login active in a restaurant where the caller isn't owner/admin | RPC | — | — | — | error text | — | **B** (§7b) |
| 2.9 | حماية الاسترجاع / undo guard | owner, admin | `change_log` | — | undo on people/settings/money tables needs owner/admin + aal2 | RPC | — | change_log | — | History page | — | **B** (§6) |
| 2.10 | سياسات MFA / restrictive MFA policies | owner/admin | memberships, settings, restaurants | — | aal2 required when TOTP is on or required | RLS | — | — | — | "code needed" | — | **B** |
| 2.11 | فاعل حقيقي على الأجهزة المشتركة / server-verified actor on shared devices | all | `actor_sessions` (hash only), `step_up_grants.for_actor`, `security_unverified` | PIN → token → expired / revoked / replaced | short-lived random token per PIN (or password < 10 min), bound to login + device + person, sent as `x-sufra-actor`; triggers refuse void / comp / price below floor / refund / cash move without a permitted actor or a grant bound to that actor; offline writes replay with their token, unverifiable ones wait for owner review | matrix with overrides | lock screen on `actor_required` | CH (actor in `audit_chain`) | review queue | Settings → Security "Waiting for your review" | — | **B** (0170, `src/auth/actor.ts`, `SupabaseAdapter` outbox, §11–15 tests) |

**Settings (H2)**

| Name | Type | Default | Scope | Status |
|---|---|---|---|---|
| security.stepUpTtlMin | number (1–240) | 15 | restaurant | **B** |
| stepUp.maxUses | int | 5 | platform (SQL) | **B** |
| settings.discountApprovalPct | number | existing (10) | restaurant | **B** (existing) |
| role permission overrides (users screen) | Set<Permission> | role default | restaurant × role | **B** (existing) |
| member.branchIds | uuid[] | all | member | **B** (existing) |
| undo.sensitiveTables | text[] | memberships, settings, restaurants, branches, payments, cash, payroll… | platform (SQL) | **B** |
| approval.selfApprove | boolean | false (never) | platform | **B** |
| remoteApproval.enabled | boolean | true | restaurant | **B** (existing) |
| tenantTest.required | boolean | true (CI) | platform | **B** |
| enforcementMatrix.required | boolean | true (vitest) | platform | **B** |

---

## H3. API — الـAPI (validation, rate limits, CSRF, CORS, signed webhooks, idempotency)

| # | Capability | Who | Data | States | Rules | Perm | Notify | Audit | Reports | UI | Smart | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 3.1 | تحقق الهوية / JWT + membership authn/z | system | — | — | JWT → `/auth/v1/user`, membership read with the caller's JWT (RLS applies) | role list per endpoint | — | logs | 401/403 rate | — | — | **B** (`ai-core.authorize`) |
| 3.2 | مقارنة ثابتة الزمن / constant-time compares | system | — | — | `safeEqual` for API keys, cron, HMACs | — | — | — | — | — | — | **B** |
| 3.3 | تحديد المعدل / rate limits | system | token buckets | — | per IP + per user; optional shared counter `RATE_LIMIT_BACKEND=supabase` (`rate_hit`) for ai-waiter / ads-event, falls back per instance; PINs limited in the database (`pin_gate`); Vercel Firewall rules for production | — | — | — | 429 rate | — | — | **B** + **O** (firewall) |
| 3.4 | حجم الطلب / body caps | system | — | — | `readJsonLimited` / `readBodyCapped`; 413 | — | — | — | — | — | — | **B** |
| 3.5 | مهلة الطلبات الخارجية / outbound timeouts | system | — | — | `withTimeout` (8–15 s), `redirect: manual` | — | — | — | 504 rate | — | — | **B** |
| 3.6 | حماية SSRF / SSRF guard | system | DNS lookup | — | every hop resolved; private/metadata refused; 20 MB stream cap | — | — | — | — | "bad link" | — | **B** |
| 3.7 | توقيع الويب هوك / signed webhooks | providers | raw body | — | HMAC on raw body before parse; WhatsApp 1 MB cap | — | — | logs | bad-signature count | — | — | **B** |
| 3.8 | مطابقة المبلغ / webhook amount check | system | `payment_intents` | pending → paid / failed | paid < amount+tip or other currency → failed | — | owner alert | CH payments | mismatches | — | — | **B** |
| 3.9 | عدم التكرار / idempotency + CAS | system | `refunded` | — | compare-and-set refund, released on failure; webhook replays are no-ops | — | — | CH | 409 count | — | — | **B** |
| 3.10 | CORS / CSRF | browsers | — | — | payments: allowlist (`PAY_ALLOWED_ORIGINS`); other APIs same-origin; bearer tokens (no cookies) → no CSRF surface | — | — | — | — | — | — | **B** |
| 3.11 | ردود آمنة / secure responses | system | — | — | `secureJson`: no-store, nosniff; no stack traces | — | — | — | — | — | — | **B** |
| 3.12 | حدود الذكاء الاصطناعي / LLM cost + injection limits | guests, staff | — | — | per-IP/restaurant per-minute limits; read-only tools; data framed as data | — | — | logs | tokens/day | — | — | **B** (existing, reviewed) |

**Settings (H3)**

| Name | Type | Default | Scope | Status |
|---|---|---|---|---|
| AI_READ_PER_MINUTE | int (env) | existing | deployment | **B** |
| AI_WAITER_PER_MINUTE | int (env) | existing | deployment | **B** |
| pushRelay.perMinute | int | 60 / IP and user | code | **B** |
| PAY_ALLOWED_ORIGINS | csv (env) | own origin | deployment | **B** |
| api.maxJsonBytes | int | 16 KB (push) / endpoint-specific | code | **B** |
| reader.maxFetchBytes | int | 20 MB | code | **B** |
| reader.maxRedirects | int | 4 | code | **B** |
| outbound.timeoutMs | int | 8 000–15 000 | code | **B** |
| CRON_SECRET | secret (env) | unset → cron disabled | deployment | **B** |
| SUFRA_API_KEY | secret (env) | unset → JWT only | deployment | **B** |
| firewall.rules | Vercel WAF | see SECURITY.md §1.6 | project | **O** |

---

## H4. Data — البيانات (RLS on every table, incl. market, logistics, partners, loyalty, messaging)

| # | Capability | Who | Data | States | Rules | Perm | Notify | Audit | Reports | UI | Smart | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 4.1 | RLS على كل جدول / RLS everywhere | system | pg_class | — | test §1 fails on any `public` table without RLS, incl. future team tables | — | — | — | — | — | — | **B** |
| 4.2 | قفل الدوال / definer lockdown | system | `rpc_exposure` | — | PUBLIC/anon revoked unless allowlisted; re-run on every deploy | — | — | — | closed count | — | — | **B** |
| 4.3 | search_path ثابت / fixed search_path | system | proconfig | — | every public + sufra_security function | — | — | — | — | — | — | **B** |
| 4.4 | قائمة الدوال العامة / guest RPC allowlist | dev | `rpc_exposure` | — | each anon function has a note; review on add | — | — | — | — | — | — | **B** |
| 4.5 | إخفاء الأسرار من السجل / secret stripping | system | `change_log` | — | known secret keys stripped; `_secret_changed` marker | — | — | — | — | — | — | **B** |
| 4.6 | مراجعة جداول الفرق / team migration review | security | migrations 0112–0150 | — | 0125 guest, 0133 back office, 0150 loyalty: RLS on; `lg_public_sponsored` narrowed to public fields (F18 fixed); 0115 never-sent delete policies tightened + restrictive guards (F22) | — | — | — | — | — | — | **B** (review) |
| 4.7 | تقليل البيانات الشخصية / PII minimisation | system | — | — | guests see only their own order; phones hashed for link throttling (`phone_key`) | — | — | — | — | — | — | **P** |
| 4.8 | مدة الاحتفاظ / retention | system | `pin_attempts` | — | pruned after 90 days; change_log prune exists | — | — | — | — | — | — | **B** |
| 4.9 | تشفير في التخزين / encryption at rest | Supabase | — | — | Supabase AES-256 at rest, TLS in transit | — | — | — | — | — | — | **O** (platform) |
| 4.10 | حماية الملفات / storage buckets | system | Supabase Storage | — | private buckets for documents (partners, HR) with signed URLs | — | — | — | — | — | — | **P** (per team) |
| 4.11 | تصدير البيانات / data export control | owner | — | — | exports gated by `reports.financial` / owner | — | — | AL | — | — | — | **P** |

**Settings (H4)**

| Name | Type | Default | Scope | Status |
|---|---|---|---|---|
| rpc_exposure.anon | boolean per function | false | platform (SQL) | **B** |
| rpc_exposure.staff | boolean per function | true | platform (SQL) | **B** |
| lockdown.onDeploy | boolean | true (`apply.sh`) | platform | **B** |
| defaultPrivileges.anonExecute | boolean | false | platform (SQL) | **B** |
| pin_attempts.retentionDays | int | 90 | platform (SQL) | **B** |
| change_log.secretKeys | text[] | pin_hash, secret_hash, token_hash, password, encrypted_password, api_key, secret | platform (SQL) | **B** |
| rls.requiredForNewTables | boolean | true (test) | platform | **B** |
| storage.signedUrlTtl | seconds | 300 | per bucket | **P** |
| backups.pitr | boolean | off → **on** | Supabase project | **O** |
| piiMasking.phones | boolean | true in reports | restaurant | **N** |

---

## H5. Secrets — الأسرار

| # | Capability | Who | Data | States | Rules | Perm | Notify | Audit | Reports | UI | Smart | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 5.1 | أسرار من المتغيرات فقط / env-only secrets | dev | Vercel env | — | never in code, never `VITE_` | — | — | — | — | — | — | **B** |
| 5.2 | قائمة المتغيرات / env inventory | owner | SECURITY.md §2 | — | public vs server-only list | — | — | — | — | — | — | **B** |
| 5.3 | فحص المستودع والتاريخ / repo + history scan | security | git | clean / finding | 13 patterns over every commit; values redacted | — | — | — | findings | — | — | **B** (2026-12-12: clean) |
| 5.4 | "محتاج إعداد" / needs-owner-setup state | owner | — | configured / missing | endpoints return 501 `…_not_configured` | — | — | — | — | setup card | — | **B** (AI, pay, WhatsApp, support) |
| 5.5 | الأسرار في قاعدة البيانات / DB secrets hashed | system | `*_hash` | — | PINs bcrypt, device/attendance keys sha-256 | — | — | — | — | — | — | **B** |
| 5.6 | حذف التوكن عند الخروج / token hygiene | system | SW cache | — | sw-auth cleared on sign-out | — | — | — | — | — | — | **B** |
| 5.7 | تدوير المفاتيح / key rotation runbook | owner | — | active → rotated | rotate on leak; playbook §8 | — | — | AL | — | — | — | **B** (doc) |
| 5.8 | مفتاح الخدمة على السيرفر فقط / service role server-only | system | env | — | never shipped to the browser; JWT flows use the caller's token | — | — | — | — | — | — | **B** |
| 5.9 | قيود مفتاح الخرائط / maps key restriction | owner | Google Cloud | — | HTTP-referrer restricted | — | — | — | — | — | — | **O** |
| 5.10 | منع رفع الأسرار / pre-commit secret guard | dev | — | — | gitleaks-style hook in CI | — | — | — | — | — | — | **N** |

**Settings (H5)**

| Name | Type | Default | Scope | Status |
|---|---|---|---|---|
| Vercel "Sensitive" flag | boolean per var | on for all server vars | project | **O** |
| SUPABASE_SERVICE_ROLE_KEY | secret | unset | deployment | **B** |
| ANTHROPIC_API_KEY | secret | unset → AI off | deployment | **B** |
| PAY provider keys | secret | unset → payments off | deployment | **B** |
| WHATSAPP_APP_SECRET | secret | unset → webhook 501 | deployment | **B** |
| CRON_SECRET | secret | unset → cron off | deployment | **B** |
| SUPPORT_WEBHOOK_SECRET | secret | unset | deployment | **B** |
| LIVEKIT/AGORA/ZELLO keys | secret | unset → radio off | deployment | **B** |
| RESEND_API_KEY | secret | unset → email off | deployment | **B** |
| secretScan.patterns | regex list | 13 | security tooling | **B** |
| rotation.reminderDays | int | 180 | owner | **N** |

---

## H6. Headers & CSP — رؤوس الأمان

| # | Capability | Who | Data | States | Rules | Perm | Notify | Audit | Reports | UI | Smart | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 6.1 | CSP الموقع / site CSP | visitors | vercel.json | — | self + hash-pinned inline script; maps/geocoder only | — | — | — | — | — | — | **B** |
| 6.2 | CSP التطبيق / app CSP | staff | vercel.json | — | self + jsdelivr workers, Supabase https/wss, local print bridge | — | — | — | — | — | — | **B** |
| 6.3 | CSP الـAPI / API CSP | — | — | — | `default-src 'none'` | — | — | — | — | — | — | **B** |
| 6.4 | HSTS preload | all | — | — | 2 years, subdomains, preload | — | — | — | — | — | — | **B** (submit to hstspreload.org **O**) |
| 6.5 | منع التضمين / clickjacking | all | — | — | frame-ancestors 'none' + X-Frame-Options DENY | — | — | — | — | — | — | **B** |
| 6.6 | nosniff + Referrer-Policy | all | — | — | strict-origin-when-cross-origin | — | — | — | — | — | — | **B** |
| 6.7 | Permissions-Policy | all | — | — | camera/mic/geo self (app); payment/usb/serial/hid/midi/topics off | — | — | — | — | — | — | **B** |
| 6.8 | COOP | all | — | — | same-origin (no cross-window access) | — | — | — | — | — | — | **B** |
| 6.9 | قاعدة تعديل الـCSP / CSP change rule | dev | SECURITY.md §5 | — | exact origins; recompute hashes | — | — | — | — | — | — | **B** |
| 6.10 | تقارير الخرق / CSP violation reports | security | report endpoint | — | `report-to` → `/api/csp-report` (rate-limited) | — | — | — | violations/day | — | — | **N** |
| 6.11 | service worker آمن / SW hygiene | system | sw.js | — | only 200 basic shell cached; same-origin `/app/` only | — | — | — | — | — | — | **B** |

**Settings (H6)**

| Name | Type | Default | Scope | Status |
|---|---|---|---|---|
| csp.app.connectSrc | origins | self, *.supabase.co, jsdelivr, currency API, OSM, localhost:17777 | deployment | **B** |
| csp.site.connectSrc | origins | self, *.supabase.co, map tiles, photon, places | deployment | **B** |
| csp.scriptHashes | sha256 list | 1 per surface | deployment | **B** |
| csp.frameSrc (site) | origins | google maps | deployment | **B** |
| hsts.maxAge | seconds | 63 072 000 | deployment | **B** |
| hsts.preload | boolean | true | deployment | **B** |
| referrerPolicy | enum | strict-origin-when-cross-origin | deployment | **B** |
| permissions.camera | allowlist | app: self; site: none | per surface | **B** |
| permissions.geolocation | allowlist | self | per surface | **B** |
| frameAncestors | enum | 'none' | deployment | **B** |
| csp.reportOnly | boolean | false | deployment | **N** |

---

## H7. Audit log — سجل الحركات المحمي

| # | Capability | Who | Data | States | Rules | Perm | Notify | Audit | Reports | UI | Smart | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 7.1 | سلسلة بالبصمة / hash chain | system | `audit_chain` | — | sha-256(prev ‖ canonical jsonb); per-restaurant seq; advisory lock | — | — | itself | entries/day | — | — | **B** |
| 7.2 | جداول مراقبة / watched tables | system | `sufra_security.audited` | — | 25 tables (money, payroll, people, settings, devices, grants) | — | — | CH | — | — | — | **B** |
| 7.3 | أعمدة مراقبة / watched columns | system | watch[] | — | updates that touch nothing watched are skipped | — | — | — | — | — | — | **B** |
| 7.4 | الفاعل والجهاز / actor + device | system | actor_uid, actor_membership, device_id | — | from JWT + `x-sufra-device` | — | — | — | per actor | — | — | **B** |
| 7.5 | قبل/بعد / before-after | system | summary `_changed`, `_before` | — | secrets as `<key>_changed` + `***` | — | — | — | — | — | — | **B** |
| 7.6 | غير قابل للتعديل / append-only | system | triggers | — | no update/delete/truncate (even owner) | — | — | — | — | — | — | **B** (§10) |
| 7.7 | فحص السلسلة / verify | owner, admin, accountant | — | ok / broken_at | detects edits with guards disabled (superuser) | RPC | toast | — | result | "Verify the log" | — | **B** |
| 7.8 | رأس السلسلة / head anchoring | owner | `audit_chain_head` | — | weekly copy off-site | — | reminder | — | — | — | — | **P** (RPC built; reminder **N**) |
| 7.9 | سجل التغييرات / change journal + undo | manager+ | `change_log` | — | secrets stripped; guarded undo | — | — | change_log | — | History page | — | **B** |
| 7.10 | سجل التطبيق / app breadcrumbs | all | `audit_log` | — | client-written, not evidence | — | — | AL | — | — | — | **B** (existing) |
| 7.11 | شاشة السجل / audit viewer | owner, accountant | `audit_chain` | — | filter by actor/device/table | `audit.view` | — | — | — | table + export | — | **N** |

**Settings (H7)**

| Name | Type | Default | Scope | Status |
|---|---|---|---|---|
| audited.tables | text[] | 25 tables | platform (SQL) | **B** |
| audited.watch | text[] per table | per table | platform (SQL) | **B** |
| audit.secretKeys | text[] | as change_log | platform (SQL) | **B** |
| audit.readRoles | role[] | owner, admin, accountant | platform | **B** |
| audit.genesisHash | text | 64 × "0" | platform | **B** |
| audit.hash | enum | sha-256 | platform | **B** |
| audit.verifyOnOpen | boolean | false (button) | restaurant | **B** |
| audit.anchorReminderDays | int | 7 | restaurant | **N** |
| change_log.retentionDays | int | existing prune | restaurant | **B** |
| attach_chain.onDeploy | boolean | true (`apply.sh`) | platform | **B** |

---

## H8. Fraud signals — إشارات الاحتيال

| # | Capability | Who | Data | States | Rules | Perm | Notify | Audit | Reports | UI | Smart | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 8.1 | إلغاءات غير طبيعية / void anomaly | owner | per-staff voids after send | — | robust z (median/MAD) ≥ 3 vs team; ≥ 20 checks | `reports.financial` | owner alert | — | flagged staff | — | explains why | **B** (`fraudSignals.ts`) |
| 8.2 | خصومات غير طبيعية / discount anomaly | owner | discount ÷ sales | — | same | same | same | — | — | — | — | **B** |
| 8.3 | فتح الدرج بدون بيع / no-sale drawer | owner | drawer opens | — | same | same | same | — | — | — | — | **B** |
| 8.4 | مرتجعات / refund anomaly | owner | refunds/checks | — | same | same | same | — | — | — | — | **B** |
| 8.5 | موافقة لنفسه / self-approval | owner | approver = actor | — | always flagged | same | same | CH | — | — | — | **B** |
| 8.6 | تقييمات مزيفة / fake reviews | platform, owner | reviews | — | no order, burst, duplicate text (Jaccard ≥ 0.85), same device ×3 | platform | — | — | flagged reviews | — | — | **B** |
| 8.7 | تواطؤ العطاءات / bid collusion | platform | tenders | — | closed bidder circle, rotating winner, cover bids within 3% | platform | — | — | flagged circles | — | — | **B** |
| 8.8 | تزوير الموقع / GPS spoofing | platform, carrier | driver fixes | — | > 140 km/h jumps, identical steps ×6, mock flag, 0 m accuracy | platform | — | — | flagged drivers | — | — | **B** |
| 8.9 | ربط بالشاشات / wire into screens | owner | — | — | alert centre card + weekly digest | — | push/WhatsApp | — | — | — | — | **N** |
| 8.10 | كاميرات ↔ POS / POS-video exceptions | owner | cameras module | — | void/no-sale → clip | `cameras.view` | — | — | — | — | — | **P** (cameras module) |

**Settings (H8)**

| Name | Type | Default | Scope | Status |
|---|---|---|---|---|
| fraud.zFlag | number | 3 | restaurant | **B** |
| fraud.minChecks | int | 20 | restaurant | **B** |
| fraud.burstCount | int | 5 | platform | **B** |
| fraud.burstMinutes | int | 30 | platform | **B** |
| fraud.duplicateSimilarity | 0–1 | 0.85 | platform | **B** |
| fraud.minTenders | int | 4 | platform | **B** |
| fraud.coverBidPct | number | 3 | platform | **B** |
| fraud.maxKmh | number | 140 | platform | **B** |
| fraud.regularRun | int | 6 | platform | **B** |
| fraud.alertMinScore | 0–100 | 60 | restaurant | **N** |

---

## H9. Backups & incident playbook — النسخ الاحتياطي والطوارئ

| # | Capability | Who | Data | States | Rules | Perm | Notify | Audit | Reports | UI | Smart | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 9.1 | استرجاع حركة / undo one change | manager+ | change_log | — | guarded on sensitive tables | — | — | change_log | — | History | — | **B** |
| 9.2 | استرجاع لوقت / restore restaurant to time | owner | change_log | — | owner only | — | — | change_log | — | History | — | **B** (existing) |
| 9.3 | PITR | owner | Supabase | — | whole-DB point-in-time | — | — | — | — | — | — | **O** |
| 9.4 | النسخ اليومي / daily backups | Supabase | — | — | 7-day retention (plan) | — | — | — | — | — | — | **O** |
| 9.5 | احتواء / contain | owner | devices, sessions, keys | — | block device, ban user, rotate key, attack mode | — | — | CH | — | Security page | — | **B** + **O** |
| 9.6 | تقييم / assess | owner | audit_chain, pin_attempts, logs | — | verify chain first | — | — | — | — | — | — | **B** |
| 9.7 | إبلاغ / breach notification | owner | — | — | Egypt PDPL: 72 h to the data protection centre | — | — | — | — | — | — | **B** (doc) |
| 9.8 | ما بعد الحادث / post-incident review | owner + Sufra | — | — | root cause + fix + test | — | — | — | — | — | — | **B** (doc) |
| 9.9 | اختبار الاسترجاع / restore drill | Sufra | staging | — | quarterly restore to a branch DB | — | — | — | drill log | — | — | **N** |
| 9.10 | وضع الطوارئ / offline POS | staff | IndexedDB | — | POS keeps selling offline; sync later | — | — | — | — | offline banner | — | **B** (existing) |

**Settings (H9)**

| Name | Type | Default | Scope | Status |
|---|---|---|---|---|
| backups.pitr | boolean | on | Supabase project | **O** |
| backups.retentionDays | int | 7 (plan) | Supabase project | **O** |
| restore.ownerOnly | boolean | true | platform | **B** |
| undo.maxAgeDays | int | existing | restaurant | **B** |
| incident.attackChallenge | boolean | off (on during floods) | Vercel | **O** |
| incident.contactEmail | string | `SUPPORT_EMAIL_TO` | deployment | **B** |
| incident.notifyHours | int | 72 | platform | **B** (doc) |
| drill.everyDays | int | 90 | platform | **N** |
| sessions.revokeOnIncident | boolean | true | platform | **O** |
| keys.rotateOnIncident | boolean | true | platform | **B** (doc) |

---

## Counts

| Headline | Capabilities | Settings | Built (B) |
|---|---|---|---|
| H1 Authentication | 14 | 13 | 13 B, 1 P |
| H2 Authorization | 11 | 10 | 10 B, 1 N |
| H3 API | 12 | 11 | 12 B |
| H4 Data | 11 | 10 | 7 B, 3 P, 1 O |
| H5 Secrets | 10 | 11 | 8 B, 1 O, 1 N |
| H6 Headers & CSP | 11 | 11 | 10 B, 1 N |
| H7 Audit log | 11 | 10 | 9 B, 1 P, 1 N |
| H8 Fraud signals | 10 | 10 | 8 B, 1 P, 1 N |
| H9 Backups & incidents | 10 | 10 | 7 B, 2 O, 1 N |
| **Total** | **100** | **96** | |

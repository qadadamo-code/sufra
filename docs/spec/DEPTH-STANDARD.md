# Sufra depth standard (applies to every domain team)

The owner's rule: if a request reads like a 10/10 skill, the delivered feature set must be 100/10.
Every item the owner named is a *headline*. Under each headline we deliver a full product surface:
internal features, internal settings, internal properties, states, permissions, reports, and polish.

## 1. Spec first — `docs/spec/<domain>.md`

Before coding, write the domain spec. For **every headline item** the owner named, list at least
**10 internal capabilities** and **10 settings**, and for each capability fill this template:

| Field | What to write |
| --- | --- |
| What it does | One sentence, user-facing (Arabic + English) |
| Who uses it | Roles (owner, admin, manager, cashier, waiter, chef, kitchen, driver, accountant, platform, guest, supplier, carrier) |
| Data / properties | Fields, types, ids, foreign keys (org_id, branch_id always) |
| States | State machine with transitions and who may trigger each |
| Settings | Name, type, default, scope (platform / org / branch / role / user / device) |
| Rules & edge cases | Limits, conflicts, offline behaviour, concurrency, rounding, time zones (Africa/Cairo) |
| Permissions | Which permission key gates it; what each role sees |
| Notifications | In-app, push, WhatsApp, SMS, email — trigger and template |
| Audit | Which actions write an audit-log entry (who, what, before/after, device) |
| Reports / KPIs | Numbers it produces and where they show |
| UI states | Empty, loading, error, offline, success, mobile (360px), tablet, desktop, RTL |
| Smart layer | The prediction / suggestion / automation that makes it feel unicorn-grade |

Open owner decisions are **never blockers**: implement every option as a setting with a sensible
default and note the default in the spec (e.g. loyalty points: per-restaurant | shared Sufra network |
both — default both).

## 2. Build

- `sufra-os` (Vite + React 18 + TS strict + Tailwind v4, Arabic RTL first, English second).
- Types in your own file `src/data/<domain>Types.ts`; pure logic in `src/modules/<domain>/*.ts`
  with **vitest tests** for every rule (pricing, scoring, penalties, state transitions, limits).
- UI uses the existing Sufra design tokens/components (`src/modules/cc/ui.tsx`, existing pages as reference).
  21st.dev (`mcp__21st__find`) may be used for structure and interaction ideas only — keep Sufra fonts,
  colours and tokens.
- Register pages in `src/modules/registry.tsx` and gate them with role permissions.
- Seed realistic **generic** Egyptian demo data (no Westeros menu items or Westeros data).
- Server endpoints in `api/`: Edge functions are fine; Node functions must import through the
  pre-bundle pattern (`scripts/bundle-api.mjs` → `api/_dist/*.cjs`, then `node scripts/bundle-api.mjs`).
- New DB tables: SQL migration in `supabase/migrations/` with RLS by org_id/branch_id, `security definer`
  functions with `set search_path = ''` and EXECUTE revoked from anon, plus a test in `supabase/tests/`.
- Secrets only through environment variables. Never hard-code keys. Feature degrades gracefully with
  a clear "needs owner setup: <ENV_NAME>" state when a key is missing.

## 3. Shared-file etiquette (10 teams work in one tree at once)

- Own your directories. Shared files (`registry.tsx`, `data/types.ts`, `data/seed.ts`, `data/index.ts`,
  nav, `vercel.json`) get **small additive edits only**: re-read the file immediately before editing,
  never reformat or reorder, never delete another team's code.
- Do **not** run `git commit`, `git push`, `git stash`, `git checkout`, or `git reset`. The lead integrates.
- Westeros (`/home/user/qadadamo-code/westeros-eg`) is **read-only**: copy ideas/code, never modify it
  or its database. Do not take Westeros menu items, recipes data, or manufacturing screens (formulas only).

## 4. Done means

- `cd sufra-os && npx tsc --noEmit` clean, your vitest files pass, `npm run build` passes.
- Report back: spec path, count of capabilities and settings delivered per headline item,
  files touched, what still needs an owner key/account, and anything you could not finish.

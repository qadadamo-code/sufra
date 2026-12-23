# Menu Studio — the restaurant's own digital menu

Owner builds a branded public menu (like a website builder) at `/app/menu/studio`; guests open it at `/app/r/:slug/m`
(link for Instagram/Facebook bios + a downloadable QR). Dishes, sections, photos, prices, labels and sold-out still come
from the one menu (`/menu`), so the POS, table QR, online ordering and this page never disagree.

## Where things live
- Design: `settings.guest.menu` (`MenuDesign` in `sufra-os/src/data/guestTypes.ts`, validated by `menuDesignOf`).
  Guests read it through the existing public `guest_experience_settings(slug)` (0125); no new secret is exposed.
- Public page: `sufra-os/src/modules/guest/MenuSitePage.tsx` (route in `guest/module.tsx`).
- Builder: `sufra-os/src/modules/menu/StudioPage.tsx`, routed at `/menu/studio` by `cc/menu/module.tsx`
  (permission `settings.edit`), button «استوديو المنيو» on the menu page header.
- Themes, contrast, WhatsApp text: `guest/studio/themes.ts`. Counters: `guest/studio/stats.ts` + `0171_menu_studio.sql`.

## Capabilities
1. Six full themes (سُفرة، كلاسيك، ليلي، جنينة، غروب، بسيط), each with light and dark palettes; every token (`--sf-*`)
   is set on `<html>`, so item sheets and the cart (portals) follow the theme.
2. Owner main + accent colour pickers; hover/soft/ink shades are derived and button text keeps ≥ 4.5:1 contrast.
3. Logo upload and a cover slider (up to 4 photos, auto-rotates every 5 s, stops for reduced motion).
4. Tagline and an announcement bar (offer of the week, Ramadan hours), Arabic and English.
5. Four layouts: list with photos, grid (2–3 per row), big cards, compact text rows (paper-menu style).
6. Search, “most ordered” strip, dietary filters, scroll-spy category bar (shared with the QR/online menu).
7. Three ordering modes: full Sufra checkout (cart carries to `/r/:slug?cart=1`), one WhatsApp message to the
   restaurant (`wa.me` with dishes, options, notes, totals and the menu link), or browse only (no cart).
8. Contact row: phone, WhatsApp, Instagram, Facebook, TikTok, X, Google Maps, website.
9. Open/closed now + hours, branch address in the footer, optional “Menu powered by Sufra” line.
10. Live phone preview of the unsaved design (same-origin `postMessage` into `?preview=1`), save & publish in one tap.
11. Link + vector QR (SVG download) for print and social bios.
12. Visit counters: visits, sections viewed, dishes opened, checkout clicks, WhatsApp orders; 7/30-day view with a
    daily chart and top-5 lists. Counts only: no IP, phone, device id or free text.

## Settings (`settings.guest.menu`)
`published` · `theme` · `primary` · `accent` · `dark` (auto/light/dark) · `layout` · `logo` · `covers[≤4]` · `tagline` ·
`announcement` · `showPrices` · `showDescriptions` · `showSoldOut` (off = hide sold-out dishes) · `showSearch` ·
`showPopular` · `showDietary` · `showCalories` · `showHours` · `ordering` (full/whatsapp/view) · `whatsapp` ·
`langs` (ar, en or both) · `defaultLang` · `socials.*` · `hideBranding`.

## Safety
- Images: only `data:image/(jpeg|png|webp);base64` up to ~700 KB (uploads are resized in the browser) or `https://`
  links; SVG data, `javascript:` and `http:` are dropped. Colours must be `#rrggbb`. Social values are handles or
  `https://` links only. WhatsApp must be an Egyptian mobile.
- `guest_menu_hit` (anon): security definer, empty search_path, refs must be the restaurant's own category / item ids,
  visit/checkout/WhatsApp refs are forced empty, rows capped at 10 M. `menu_stats`: members only. `menu_views`: RLS,
  no anon table access. Both registered in `sufra_security.rpc_exposure`.
- The preview frame accepts messages only from its parent on the same origin. `/app/r/:slug/m` is the only `/app` page
  that may be framed, and only by Sufra itself (`frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`).

## Tests
`guest/studio/studio.test.ts` (validation, theme contrast in all 12 palettes, WhatsApp text, socials, stats) ·
`supabase/tests/menu_studio_test.sql` (run by `guest_run.sh`).

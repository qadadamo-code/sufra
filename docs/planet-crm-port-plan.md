# Planet CRM → Sufra OS: what to port (survey summary)

Source repo: qadadamo-code/planet-crm (read-only). Take UI/UX and feature logic only — NOT its data layer (JSON files in Supabase Storage).

## Top 10 to port (effort)
1. Dark-mode variable scale + motion tokens (ease-out cubic-bezier(.22,1,.36,1), press 120ms / hover 220ms, button lift 1px + press 0.97, row RTL edge bar, popIn blur) — S. Files: src/app/globals.css (237, 329–440, 744–840).
2. Toast + popup system: ui/motion-toaster.tsx, ui/popup-motion.tsx, lib/popupMotion.ts, ui/PopupShell.tsx — S–M.
3. Native wrapper kit (thin shells around the live URL): capacitor.config.ts, native-shell/index.html, src-tauri/tauri.conf.json, desktop-shell/index.html, scripts/gen-native-assets.mjs, native-version.mjs, deep links (lib/appLinks), NATIVE_APPS.md — M.
4. AI menu scanner (components/menu/MenuScanner.tsx → /api/menu/read) + receipt OCR to purchasing — M–L.
5. Finance UI kit (components/finance/ui: DataTable groups, KpiStrip, StatusSegments, FilterBar, MoneyCell, EmptyState, tone tokens) + Linear-style filter tokens (ui/filters.tsx, filter-token-bar.tsx) — M.
6. Small premium pieces: swipe-dismiss, hold-to-confirm, animated-blur-number, kanban-board, reorder-list — S each.
7. "My day" + "Waiting on me" queue + requests with negotiation/delegation (requests/page.tsx, waiting/page.tsx, command/MyWorkOS.tsx) — M.
8. Native push with approve/reject actions (lib/pushApproval.ts), PushEnableBanner, calm notifications (lib/notifCalm.ts, notifDigest.ts) — M.
9. Background-location attendance with consent (lib/nativeLocation.ts, NativeLocationEngine.tsx), branch geofence (lib/officeGeometry.ts) — M.
10. Guided tour + What's new (lib/tour/*, components/tour/TourRunner.tsx, lib/whatsNew.ts), overlay key stack (lib/overlayStack.ts), global context menu (ctxMenu/GlobalContextMenu.tsx), reopen where you left off (lib/lastPlace.ts) — M.

Also: tamper-evident audit hash chain (lib/auditLedger.ts), perm catalog + enforcement matrix (lib/permCatalog.ts, permMatrix.ts), view-as banner, timers broadcast to screens (timers/page.tsx), customer portal SLA strip (components/portal/v3), MCP connector endpoint (app/api/mcp).

Not worth porting: JSON-in-Storage data layer, 3D/Spline/WebGL decorations, games, the 1650-line Sidebar.

Porting notes: Planet uses Next (next/dynamic, next/link), its own useT()/lt(), Zustand useStore → replace with React.lazy, react-router, Sufra i18n and data hooks. framer-motion → `motion/react`. Tailwind 3 → Tailwind 4 (@theme). Keep Sufra colours/fonts (do not adopt Planet's blue/purple/Cairo).

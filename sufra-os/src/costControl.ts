/**
 * Sufra OS runs ONE product: the Cost Control system (src/modules/cc — cashier, menu with notes/modifiers, finance,
 * stores, print stations, users & roles …) plus the Sufra modules it does not replace (guest QR / online ordering,
 * bookings, delivery inbox, payments, messaging, CRM & loyalty, platform, cameras/support/alerts, ZATCA/ETA settings).
 * Which module wins for each job is decided in src/modules/registry.tsx (SUFRA_MODULES).
 *
 * COST_CONTROL_ONLY switches the shared engine to the cc rules (user types limit screens, cc finance posts sales,
 * cc radio/print/approval runtimes in the shell). It is always on in the app; the unit tests set VITE_FULL=1 to keep
 * exercising the legacy classic posting paths that the cc engine replaces.
 */
export const FULL_SYSTEM = import.meta.env.VITE_FULL === "1";
export const COST_CONTROL_ONLY = !FULL_SYSTEM;

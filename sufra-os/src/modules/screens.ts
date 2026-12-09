/**
 * Screens a user type may open (Cost Control version: المستخدمين > أنواع المستخدمين).
 * `null` = no limit beyond the role. Filled by `useScreenAccess` for the signed-in user; the registry reads it.
 */
let allowed: ReadonlySet<string> | null = null;

export function setAllowedScreens(ids: readonly string[] | null) {
  allowed = ids ? new Set(ids) : null;
}
/** صفحتي (/me), عهدتي (/custody/mine): every employee opens their own page, whatever their role */
const ALWAYS = new Set(["cc-approvals", "cc-me", "cc-floor", "cc-talk", "cc-station", "cc-hall", "cc-custody"]);
/** user types limit only the cc screens; the Sufra modules (guest, CRM, payments …) follow the role's permissions */
export const screenAllowed = (moduleId: string) => !allowed || !moduleId.startsWith("cc-") || ALWAYS.has(moduleId) || allowed.has(moduleId);

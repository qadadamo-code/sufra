/** آخر شاشة كان المستخدم فاتحها (Saqr 2026-12-07): أول ما يفتح النظام أو يدخل بالرقم السري بيرجع لها، لكل مستخدم على الجهاز ده. */
import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useSession } from "./session";

const KEY = "westeros.lastScreen";
const read = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
};
export function lastScreenOf(staffId: string | null | undefined): string | null {
  if (!staffId) return null;
  const p = read()[staffId];
  return p && p.startsWith("/") && p !== "/" && !p.startsWith("/login") ? p : null;
}
/** records the screen in view for the signed-in user */
export function useRememberScreen() {
  const loc = useLocation();
  const { staff } = useSession();
  useEffect(() => {
    if (!staff?.id || loc.pathname === "/" || loc.pathname.startsWith("/login")) return;
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...read(), [staff.id]: loc.pathname + loc.search }));
    } catch {
      /* storage blocked */
    }
  }, [loc.pathname, loc.search, staff?.id]);
}

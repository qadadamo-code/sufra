/** الكشك (Saqr 2026-12-03): one setup per branch, inside the branch's printing setup (اعدادات التشغيل > الكشك). Pure. */
import type { KioskSetup, MfgLists } from "@/data/types";
import { loadRaw, saveRaw } from "@/lib/storage";
import { printOf } from "../print/setup";

export const DEFAULT_KIOSK: KioskSetup = {
  on: false,
  dineIn: true,
  takeaway: true,
  dineChannelId: null,
  takeawayChannelId: null,
  pay: "cashier",
  kitchen: "after_pay",
  catIds: [],
  phone: "optional",
  idleSec: 90,
  welcome: "اطلب بنفسك من هنا",
  exitPin: "",
  printSlip: true,
};

export const kioskOf = (lists: Pick<MfgLists, "printing" | "printingByBranch"> | null | undefined, branchId?: string | null): KioskSetup => ({
  ...DEFAULT_KIOSK,
  ...(printOf(lists, branchId).kiosk ?? {}),
});

/** card on the kiosk needs a payment provider; until one is linked the customer pays at the cashier */
export const CARD_READY = false;
export const payChoices = (k: KioskSetup): ("cashier" | "card")[] => {
  const c: ("cashier" | "card")[] = k.pay === "card" ? ["card"] : k.pay === "both" ? ["cashier", "card"] : ["cashier"];
  const ok = c.filter((x) => x !== "card" || CARD_READY);
  return ok.length ? ok : ["cashier"];
};

/* ── this device in kiosk mode (stays until the exit code) ── */
const MODE_KEY = "westeros.kiosk-mode";
export const kioskMode = (): boolean => loadRaw(MODE_KEY) === "1";
export const setKioskMode = (on: boolean) => saveRaw(MODE_KEY, on ? "1" : null);

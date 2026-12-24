/**
 * Per-order WhatsApp opt-in, as the guest ticked it at checkout (QA SUF-04). Status messages for an order are
 * sent only when this says yes; unknown (another device, storage blocked, older order) counts as no.
 */
const KEY = "sufra.guest.waOptIn.v1";

function read(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, boolean>;
  } catch {
    return {};
  }
}

export function rememberOptIn(orderId: string, granted: boolean) {
  try {
    const m = read();
    m[orderId] = granted;
    const ids = Object.keys(m);
    for (const id of ids.slice(0, Math.max(0, ids.length - 200))) delete m[id]; // keep the last 200 orders
    localStorage.setItem(KEY, JSON.stringify(m));
  } catch {
    /* storage blocked: nothing is sent */
  }
}

export const optedIn = (orderId: string): boolean => read()[orderId] === true;

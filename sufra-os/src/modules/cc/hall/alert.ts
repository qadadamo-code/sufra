/** صوت واهتزاز وإشعار للصالة (شاشة الزبون، شاشة الكيو، الويتر والخدمات). No dependencies; every call is safe to fail. */

export type Sound = "bell" | "chime" | "none";

/* one audio context for the page: phones only let it play after a tap, so it is opened ("unlocked") on the first tap and reused */
let shared: AudioContext | null = null;
function ctxOf(): AudioContext | null {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    shared ??= new Ctx();
    if (shared.state === "suspended") void shared.resume().catch(() => undefined);
    return shared;
  } catch {
    return null;
  }
}

/** call from a tap: opens the sound (and plays a silent tone, which iPhone needs) so a later call can ring */
export function unlockAudio() {
  const ctx = ctxOf();
  if (!ctx) return;
  try {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    g.gain.value = 0.0001;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.05);
  } catch {
    /* ignore */
  }
}
export const audioReady = () => shared?.state === "running";

/** loud enough to hear in a busy hall: three tones, repeated `times` */
export function ring(sound: Sound = "bell", times = 2) {
  if (sound === "none") return;
  const ctx = ctxOf();
  if (!ctx) return;
  try {
    const notes = sound === "bell" ? [1320, 990, 1320] : [660, 880, 1100];
    const t0 = ctx.currentTime + 0.05;
    const tone = (f: number, at: number) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = sound === "bell" ? "square" : "triangle";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + at);
      g.gain.exponentialRampToValueAtTime(0.9, t0 + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.45);
      o.connect(g).connect(ctx.destination);
      o.start(t0 + at);
      o.stop(t0 + at + 0.5);
    };
    for (let t = 0; t < times; t++) notes.forEach((f, i) => tone(f, t * 1.2 + i * 0.22));
  } catch {
    /* no audio */
  }
}

/** keeps the phone's screen on while the customer waits, so the page stays awake and can call them */
type Sentinel = { release(): Promise<void> };
export function keepAwake(): () => void {
  let lock: Sentinel | null = null;
  let off = false;
  const get = async () => {
    try {
      const wl = (navigator as unknown as { wakeLock?: { request(t: "screen"): Promise<Sentinel> } }).wakeLock;
      if (wl && document.visibilityState === "visible" && !off) lock = await wl.request("screen");
    } catch {
      /* not allowed */
    }
  };
  const vis = () => document.visibilityState === "visible" && void get();
  void get();
  document.addEventListener("visibilitychange", vis);
  return () => {
    off = true;
    document.removeEventListener("visibilitychange", vis);
    void lock?.release().catch(() => undefined);
  };
}

export function buzz() {
  try {
    navigator.vibrate?.([400, 150, 400, 150, 600]);
  } catch {
    /* no vibration */
  }
}

export const notifyState = (): NotificationPermission | "unsupported" => (typeof Notification === "undefined" ? "unsupported" : Notification.permission);

export async function askNotify(): Promise<NotificationPermission | "unsupported"> {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/** a phone notification (shows on a paired watch or band too); through the service worker when there is one */
export async function notify(title: string, body: string, tag: string, url = location.href) {
  if (notifyState() !== "granted") return;
  const opts: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = { body, tag, icon: `${import.meta.env.BASE_URL}icons/icon-192.png`, data: { url }, vibrate: [400, 150, 400, 150, 600], renotify: true, requireInteraction: true };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) return void (await reg.showNotification(title, opts));
  } catch {
    /* fall back below */
  }
  try {
    new Notification(title, opts);
  } catch {
    /* not allowed here */
  }
}

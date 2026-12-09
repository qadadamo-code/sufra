/**
 * The Cost Control radio runtime (Saqr 2026-11-25): runs only for an employee management allowed.
 *   - every incoming message: a sound, the message at the top of the screen, and a phone/laptop notification
 *   - مباشر (live): voice plays at once and the floating mic talks straight to the last person or group, like a
 *     walkie-talkie; otherwise the mic opens /radio and the message waits there
 */
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion, useDragControls, useMotionValue } from "motion/react";
import { GripHorizontal, Mic, RadioTower, X } from "lucide-react";
import { useDb, useRepo } from "@/data/hooks";
import { notifyMembers, pushSupported, subscribeStaff } from "../hall/staffPush";
import { useSession } from "@/auth/session";
import { useToast } from "@/ui";
import type { RadioChannelId, RadioClip } from "@/modules/ops/types";
import { radio, useRadioEngine } from "@/modules/ops/radio/engine";
import { dmId, grpId, isDm, isGrp, recipientsOf, setRadioGroups } from "@/modules/ops/radio/channels";
import { PttButton, usePttNotices } from "@/modules/ops/radio/PttButton";
import { recorderSupported } from "@/modules/ops/radio/recorder";
import { useUnread } from "@/modules/ops/radio/useClips";
import { useOpsSettings } from "@/modules/ops/settings";
import { maySend, radioLive } from "../radio/access";
import { useMyRadio } from "./useRadio";

const LAST_KEY = "westeros.radio.last";
export const lastChannel = (): string | null => {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
};
export const rememberChannel = (ch: string) => {
  try {
    localStorage.setItem(LAST_KEY, ch);
  } catch {
    /* private mode */
  }
};

/** a short two-tone beep (no file to download) */
function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.16);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.16 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.16 + 0.14);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.16);
      o.stop(ctx.currentTime + i * 0.16 + 0.15);
    });
    setTimeout(() => void ctx.close(), 600);
    navigator.vibrate?.([60, 40, 60]);
  } catch {
    /* no audio */
  }
}

/** a phone / laptop notification (needs the permission, asked on the radio screen or the first tap) */
async function notify(title: string, body: string, url: string, tag: string) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const opts: NotificationOptions = { body, tag, icon: `${import.meta.env.BASE_URL}icons/icon-192.png`, data: { url } };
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

let onGranted: (() => void) | null = null;
export function askNotifications() {
  if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission().then((p) => p === "granted" && onGranted?.()).catch(() => undefined);
  else onGranted?.();
}

export function CcRadio() {
  const my = useMyRadio();
  useEffect(() => setRadioGroups(my.setup.groups), [my.setup.groups]);
  return my.on ? <On /> : null;
}

interface Banner {
  id: string;
  title: string;
  body: string;
  channel: string;
}

function On() {
  const fabOff = useFabHidden();
  const db = useDb();
  const { staff, role, restaurant, branchId } = useSession();
  const repo = useRepo();
  const { cfg } = useOpsSettings();
  const my = useMyRadio();
  const live = radioLive(my.setup, staff ? { id: staff.id, role: role ?? "" } : null);
  const { toast } = useToast();
  const nav = useNavigate();
  const snap = useRadioEngine();
  const loc = useLocation();
  const unread = useUnread();
  usePttNotices();
  const [banners, setBanners] = useState<Banner[]>([]);
  useEffect(() => {
    if (!staff) return;
    radio.attach({ db, me: staff.id, name: staff.name, role, config: { minMs: cfg.radio.minClipMs, maxMs: cfg.radio.maxClipSec * 1000, autoplay: live } });
  }, [db, staff, role, cfg.radio.minClipMs, cfg.radio.maxClipSec, live]);
  useEffect(() => () => radio.detach(), []);
  // the browser asks for notifications only after a tap
  useEffect(() => {
    window.addEventListener("pointerdown", askNotifications, { once: true });
    return () => window.removeEventListener("pointerdown", askNotifications);
  }, []);
  // لاسلكي والموبايل مقفول (Saqr 2026-12-03): this phone gets a push for every message to it, even locked;
  // and every message sent from here is pushed to the receivers' phones
  const subbed = useRef(false);
  useEffect(() => {
    if (!staff || !restaurant || !pushSupported()) return;
    const sub = () => {
      if (subbed.current || Notification.permission !== "granted") return;
      subbed.current = true;
      void subscribeStaff(repo, restaurant.id, branchId, staff.id, "radio").then((ok) => void (subbed.current = ok));
    };
    onGranted = sub;
    sub();
    return () => void (onGranted = null);
  }, [repo, restaurant, branchId, staff]);
  useEffect(() => {
    if (!staff || !restaurant) return;
    return radio.onOutgoing((c) => {
      const to = recipientsOf(c.channel, staff.id);
      if (!to.length) return;
      const group = isGrp(c.channel) ? groupsRef.current.find((g) => `grp:${g.id}` === c.channel)?.name ?? "" : null;
      const body = c.mime.startsWith("image/") ? `📷 صورة${c.text ? `: ${c.text}` : ""}` : c.text ?? `🎙 رسالة صوتية ${Math.max(1, Math.round(c.durationMs / 1000))} ث، افتحها تسمعها`;
      const url = `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}/radio?ch=${encodeURIComponent(c.channel)}`;
      void notifyMembers(repo, restaurant.id, to, { title: `📻 ${staff.name}${group ? ` · ${group}` : ""}`, body, url, tag: `radio-${c.channel}` });
    });
  }, [repo, restaurant, staff]);
  const groupsRef = useRef(my.setup.groups);
  groupsRef.current = my.setup.groups;
  const liveRef = useRef(live);
  liveRef.current = live;
  useEffect(
    () =>
      radio.onIncoming((clip: RadioClip, played) => {
        const group = isGrp(clip.channel) ? groupsRef.current.find((g) => `grp:${g.id}` === clip.channel)?.name ?? "" : null;
        const title = group ? `${clip.fromName} · مجموعة ${group}` : `${clip.fromName} · ليك`;
        const body = clip.mime.startsWith("image/") ? `📷 صورة${clip.text ? `: ${clip.text}` : ""}` : clip.text ?? (played ? "رسالة صوتية (بتشتغل دلوقتي)" : `رسالة صوتية ${(clip.durationMs / 1000).toFixed(0)} ث، افتحها تسمعها`);
        if (!played || clip.text) beep();
        const url = `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}/radio?ch=${encodeURIComponent(clip.channel)}`;
        void notify(`📻 ${title}`, body, url, `radio-${clip.channel}`);
        if (location.pathname.endsWith("/radio")) return;
        setBanners((b) => [{ id: clip.id, title, body, channel: clip.channel }, ...b].slice(0, 3));
        setTimeout(() => setBanners((b) => b.filter((x) => x.id !== clip.id)), 7000);
      }),
    [],
  );
  const blockedShown = useRef(0);
  useEffect(() => {
    if (snap.blocked && snap.blocked !== blockedShown.current) {
      blockedShown.current = snap.blocked;
      toast({ title: "رسالة لاسلكي مستنية", description: "المتصفح منع التشغيل التلقائي، دوس شغّل", tone: "warn", action: { label: "شغّل", onClick: () => radio.playBlocked() } });
    }
  }, [snap.blocked, toast]);

  const onRadio = loc.pathname.endsWith("/radio");
  const n = Object.entries(unread).reduce((a, [ch, k]) => (isDm(ch) || isGrp(ch) ? a + k : a), 0);
  const air = snap.onAir.find((a) => a.who !== staff?.id);
  // the channel the live mic talks on: the last one used, if still allowed, else the first allowed
  const me = staff?.id ?? "";
  const allowed = [...my.groups.filter((g) => maySend(g, me)).map((g) => grpId(g.id) as string), ...my.people.map((m) => dmId(me, m.id) as string)];
  const last = lastChannel();
  const talkOn = (last && allowed.includes(last) ? last : allowed[0]) as RadioChannelId | undefined;
  const talkName = talkOn ? (isGrp(talkOn) ? my.groups.find((g) => grpId(g.id) === talkOn)?.name : my.people.find((m) => dmId(me, m.id) === talkOn)?.name) : null;

  return (
    <>
      <div className="pointer-events-none fixed inset-x-0 top-0 z-[110] flex flex-col items-center gap-2 p-3 pt-[calc(env(safe-area-inset-top)+0.75rem)]" aria-live="polite">
        <AnimatePresence>
          {banners.map((b) => (
            <motion.div key={b.id} initial={{ opacity: 0, y: -24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -24 }}
              className="pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-2xl border border-line bg-surface p-3 shadow-sf-lg" data-radio-banner>
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brass text-white"><RadioTower className="size-4.5" /></span>
              <button type="button" className="min-w-0 flex-1 text-start" onClick={() => (setBanners((x) => x.filter((y) => y.id !== b.id)), nav(`/radio?ch=${encodeURIComponent(b.channel)}`))}>
                <p className="truncate text-[14.5px] font-bold">{b.title}</p>
                <p className="line-clamp-2 text-[13.5px] text-ink-2">{b.body}</p>
              </button>
              <button type="button" aria-label="قفل" className="text-muted hover:text-ink" onClick={() => setBanners((x) => x.filter((y) => y.id !== b.id))}><X className="size-4" /></button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      {onRadio || fabOff ? null : (
        <FloatRadio>
          {live && talkOn && recorderSupported() ? (
            <div className="flex flex-col items-center gap-1.5" data-cc-radio-fab data-live>
              {air ? <span className="max-w-36 truncate rounded-full bg-danger px-2.5 py-1 text-[11.5px] font-bold text-white shadow-sf">{air.name}</span> : null}
              <PttButton channel={talkOn} size="fab" label={`اضغط واتكلم: ${talkName ?? ""}`} />
              <Link to="/radio" className="relative max-w-32 truncate rounded-full bg-surface px-2.5 py-0.5 text-[11.5px] font-semibold text-muted shadow-sf-sm">
                {talkName}
                {n ? <span className="num ms-1 rounded-full bg-danger px-1.5 text-[10.5px] font-bold text-white">{n}</span> : null}
              </Link>
            </div>
          ) : (
            <Link to="/radio" aria-label="اللاسلكي" data-cc-radio-fab draggable={false}
              className="relative grid size-14 place-items-center rounded-full bg-brass text-white shadow-sf">
              <Mic className={air ? "size-6 animate-pulse" : "size-6"} />
              {n ? <span className="num absolute -top-1 -end-1 grid min-w-5 place-items-center rounded-full bg-danger px-1 text-[11.5px] font-bold text-white">{n}</span> : null}
            </Link>
          )}
        </FloatRadio>
      )}
    </>
  );
}

/** إخفاء أيقونة اللاسلكي (Saqr 2026-12-07): زرار x صغير بيخفيها على الجهاز ده، وبترجع من شاشة اللاسلكي */
const HIDE_KEY = "westeros.radio-fab-hidden";
export function fabHidden() {
  try {
    return localStorage.getItem(HIDE_KEY) === "1";
  } catch {
    return false;
  }
}
export function setFabHidden(v: boolean) {
  try {
    if (v) localStorage.setItem(HIDE_KEY, "1");
    else localStorage.removeItem(HIDE_KEY);
  } catch {
    /* storage blocked */
  }
  window.dispatchEvent(new Event("westeros-radio-fab"));
}
export function useFabHidden() {
  const [h, setH] = useState(fabHidden);
  useEffect(() => {
    const f = () => setH(fabHidden());
    window.addEventListener("westeros-radio-fab", f);
    window.addEventListener("storage", f);
    return () => (window.removeEventListener("westeros-radio-fab", f), window.removeEventListener("storage", f));
  }, []);
  return h;
}

/** أيقونة اللاسلكي حرة (Saqr 2026-12-04): dragged by its handle anywhere on the screen; the spot is kept on this device */
const FLOAT_KEY = "westeros.radio-fab";
function FloatRadio({ children }: { children: React.ReactNode }) {
  const area = useRef<HTMLDivElement>(null);
  const controls = useDragControls();
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(FLOAT_KEY) ?? "null") as { x: number; y: number } | null;
    } catch {
      return null;
    }
  })();
  const x = useMotionValue(saved?.x ?? 0);
  const y = useMotionValue(saved?.y ?? 0);
  // a smaller window (phone turned, browser resized) must not leave the icon off screen
  useEffect(() => {
    const fit = () => {
      const r = area.current?.getBoundingClientRect();
      if (!r) return;
      x.set(Math.max(-r.width + 80, Math.min(0, x.get())));
      y.set(Math.max(-r.height + 140, Math.min(0, y.get())));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={area} className="pointer-events-none fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] top-3 z-40 md:bottom-6">
      <motion.div
        drag
        dragListener={false}
        dragControls={controls}
        dragMomentum={false}
        dragElastic={0}
        dragConstraints={area}
        style={{ x, y }}
        onDragEnd={() => {
          try {
            localStorage.setItem(FLOAT_KEY, JSON.stringify({ x: Math.round(x.get()), y: Math.round(y.get()) }));
          } catch {
            /* private mode: the spot is not kept */
          }
        }}
        className="pointer-events-auto absolute bottom-0 end-1 flex flex-col items-center gap-1"
      >
        <button
          type="button"
          aria-label="اسحب علشان تحرك أيقونة اللاسلكي"
          onPointerDown={(e) => controls.start(e)}
          className="grid h-6 w-10 cursor-grab touch-none place-items-center rounded-full bg-surface text-muted shadow-sf-sm active:cursor-grabbing"
        >
          <GripHorizontal className="size-4" />
        </button>
        <button type="button" aria-label="إخفاء أيقونة اللاسلكي" title="إخفاء (ترجع من شاشة اللاسلكي)" onClick={() => setFabHidden(true)}
          className="absolute -top-1 -start-3 grid size-5 place-items-center rounded-full bg-surface text-muted shadow-sf-sm hover:text-danger">
          <X className="size-3" />
        </button>
        {children}
      </motion.div>
    </div>
  );
}

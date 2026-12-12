/**
 * Who is using the app, for which restaurant and branch.
 *
 * Two ways in:
 *  - Email + password (owners, managers, accountants on their own devices). Their membership is the actor.
 *  - PIN on a shared device (POS / kitchen / waiter tablets). The device is paired to a restaurant
 *    (automatically in local demo mode; by a manager's email sign-in in cloud mode) and any staff member
 *    with a PIN can take it over. "Lock" returns to the staff picker without signing the device out.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { setDefaultCurrency } from "@/lib/money";
import { useRepo, ScopeProvider } from "@/data/hooks";
import type { AuthUser } from "@/data/repo";
import type { Branch, Membership, Restaurant } from "@/data/types";
import { loadJSON, loadRaw, saveJSON, saveRaw } from "@/lib/storage";
import { DEMO_RESTAURANT_ID } from "@/data/seedIds";
import { can, setPermissionOverrides, type Permission, type StoredMatrix } from "./permissions";
import { ACTOR_REQUIRED_EVENT, currentActor, setActor } from "./actor";
import { markWelcome } from "./welcome";
import { forgetPin, rememberPin } from "./biometric";
import { clearAuthCaches } from "./device";
import type { Role } from "./roles";

const PIN_KEY = "sufra-os.pinSession";
/** set while the screen is covered by the PIN lock; survives a reload so a refresh cannot skip the PIN */
const REST_KEY = "sufra-os.screenLock";
const DEVICE_KEY = "sufra-os.device";
const RESTAURANT_KEY = "sufra-os.restaurant";
/**
 * "1" only while the email account itself is the person using the app. The email sign-in stays underneath as the
 * device's link (it is what lets the names screen and PINs work), so signing out / switching user clears this flag and
 * a reload lands on the names screen, never back inside the owner's account.
 */
const EMAIL_KEY = "sufra-os.emailActive";
const branchKey = (rid: string) => `sufra-os.branch.${rid}`;

export interface SessionState {
  status: "booting" | "signed-out" | "locked" | "ready";
  user: AuthUser | null;
  /** restaurants the email user belongs to */
  memberships: { membership: Membership; restaurant: Restaurant }[];
  restaurant: Restaurant | null;
  branches: Branch[];
  branchId: string | null;
  /** the staff member acting right now */
  staff: Membership | null;
  method: "password" | "pin" | null;
  /** restaurant this device is paired to for PIN sign-in */
  deviceRestaurantId: string | null;
  /** screen is covered by the PIN lock; the person stays signed in and the page under it keeps its place and typed values */
  resting: boolean;
  /** the saved device sign-in could not be checked (no internet / server unreachable); it is kept and retried */
  offline: boolean;
}

interface SessionApi extends SessionState {
  role: Role | null;
  can: (p: Permission) => boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** a new device: own mobile number + PIN, once; then PIN only. Throws code "link_locked" after repeated misses */
  linkDevice: (phone: string, pin: string) => Promise<{ ok: boolean; reason?: "email"; email?: string }>;
  /** membershipId null = PIN only (the PIN identifies the person); throws code "pin_locked" after repeated misses */
  pinSignIn: (membershipId: string | null, pin: string) => Promise<Membership | null>;
  /** sign the acting person out of the device (back to the names screen) */
  lock: () => void;
  /** cover the screen until the same person types the PIN; nothing under it is lost */
  rest: () => void;
  wake: (pin: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  switchRestaurant: (id: string) => Promise<void>;
  switchBranch: (id: string) => void;
}

const Ctx = createContext<SessionApi | null>(null);

const INITIAL: SessionState = { status: "booting", user: null, memberships: [], restaurant: null, branches: [], branchId: null, staff: null, method: null, deviceRestaurantId: null, resting: false, offline: false };

export function SessionProvider({ children }: { children: ReactNode }) {
  const repo = useRepo();
  const [s, setS] = useState<SessionState>(INITIAL);
  /** bumps when the owner's saved permission matrix is (re)loaded, so can() answers are re-read */
  const [permsVersion, setPermsVersion] = useState(0);
  const ridRef = useRef<string | null>(null);
  ridRef.current = s.restaurant?.id ?? s.deviceRestaurantId;
  /** 0170: an email sign-in is the acting person only right after the password (src/auth/actor.ts); best effort */
  const startActor = useCallback(
    async (rid: string, membershipId?: string) => {
      const a = currentActor();
      if (a && a.restaurantId === rid && (!membershipId || a.membershipId === membershipId)) return;
      await repo.auth.startActor?.(rid).catch(() => false);
    },
    [repo],
  );

  const loadTenant = useCallback(
    async (rid: string, staff: Membership | null) => {
      // both at once: one round trip less before the PIN opens the app
      const [[restaurant], allBranches] = await Promise.all([repo.list("restaurants", { where: { id: rid } }), repo.list("branches", { where: { restaurantId: rid }, orderBy: [{ field: "isDefault", dir: "desc" }] })]);
      if (!restaurant) return null;
      let branches = allBranches;
      if (staff?.branchIds.length) branches = branches.filter((b) => staff.branchIds.includes(b.id));
      const saved = loadRaw(branchKey(rid));
      const branchId = branches.find((b) => b.id === saved)?.id ?? branches[0]?.id ?? null;
      return { restaurant, branches, branchId };
    },
    [repo],
  );

  const boot = useCallback(async () => {
    let offline = false;
    const user = await repo.auth.current().catch((e: { code?: string }) => {
      offline = e?.code === "offline";
      return null;
    });
    const memberships = user ? await repo.auth.myMemberships().catch(() => []) : [];
    let device = loadRaw(DEVICE_KEY);
    if (!device && repo.kind === "local") device = DEMO_RESTAURANT_ID;
    if (!device && memberships[0]) device = memberships[0].restaurant.id;

    // 1) a PIN session on this device
    const pin = loadJSON<{ membershipId: string; restaurantId: string } | null>(PIN_KEY, null);
    if (pin && pin.restaurantId === device) {
      const [m] = await repo.list("memberships", { where: { id: pin.membershipId, active: true } }).catch(() => []);
      if (m) {
        const t = await loadTenant(m.restaurantId, m);
        if (t) return setS({ status: "ready", user, memberships, ...t, staff: m, method: "pin", deviceRestaurantId: device, resting: loadRaw(REST_KEY) === "1", offline: false });
      }
      // a dropped connection must not end the person's PIN session; only a missing/inactive row does
      if (!offline) saveJSON(PIN_KEY, null);
    }
    // 2) an email session
    if (user && memberships.length && loadRaw(EMAIL_KEY) === "1") {
      const savedR = loadRaw(RESTAURANT_KEY);
      const pick = memberships.find((x) => x.restaurant.id === savedR) ?? memberships[0];
      const t = await loadTenant(pick.restaurant.id, pick.membership);
      if (t) {
        await startActor(pick.restaurant.id, pick.membership.id);
        return setS({ status: "ready", user, memberships, ...t, staff: pick.membership, method: "password", deviceRestaurantId: device, resting: false, offline: false });
      }
    }
    // 3) nobody: a paired device shows the PIN screen
    setS({ ...INITIAL, status: device ? "locked" : "signed-out", user, memberships, deviceRestaurantId: device, offline });
  }, [repo, loadTenant, startActor]);

  useEffect(() => {
    void boot();
  }, [boot]);

  // security: tell the server this device exists (device approval, per-device lockout); never blocks the screen
  const regRid = s.user ? (s.restaurant?.id ?? s.deviceRestaurantId) : null;
  useEffect(() => {
    if (!regRid || !repo.auth.registerDevice) return;
    void repo.auth.registerDevice(regRid, navigator.userAgent.slice(0, 80)).catch(() => undefined);
  }, [repo, regRid]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      await repo.auth.signInWithPassword(email, password);
      const memberships = await repo.auth.myMemberships();
      if (!memberships.length) {
        await repo.auth.signOut();
        throw Object.assign(new Error("no_membership"), { code: "no_membership" });
      }
      saveJSON(PIN_KEY, null);
      // the restaurant this person signs in to becomes the device's restaurant for PIN sign-in
      const savedR = loadRaw(RESTAURANT_KEY);
      const pick = memberships.find((x) => x.restaurant.id === savedR) ?? memberships[0];
      saveRaw(DEVICE_KEY, pick.restaurant.id);
      saveRaw(EMAIL_KEY, "1");
      setActor(null);
      await startActor(pick.restaurant.id, pick.membership.id);
      markWelcome();
      await boot();
    },
    [repo, boot, startActor],
  );

  const linkDevice = useCallback(
    async (phone: string, pin: string) => {
      if (!repo.auth.linkDevice) return { ok: false };
      const r = await repo.auth.linkDevice(phone, pin);
      if (!r.ok || !r.email || !r.password || !r.restaurant_id || !r.membership_id) return { ok: false, reason: r.reason, email: r.email };
      await repo.auth.signInWithPassword(r.email, r.password);
      // the PIN was checked by link_device and the password is seconds old: this person is the actor (0170)
      setActor(null);
      await startActor(r.restaurant_id, r.membership_id);
      // the device is now linked to the restaurant, and this person is in with a PIN session (lock, auto-lock, bio)
      saveRaw(DEVICE_KEY, r.restaurant_id);
      saveRaw(EMAIL_KEY, "");
      saveRaw(REST_KEY, "");
      saveJSON(PIN_KEY, { membershipId: r.membership_id, restaurantId: r.restaurant_id });
      rememberPin(r.restaurant_id, r.membership_id, r.name ?? "", pin);
      markWelcome();
      await boot();
      return { ok: true };
    },
    [repo, boot, startActor],
  );

  const pinSignIn = useCallback(
    async (membershipId: string | null, pin: string) => {
      const rid = s.deviceRestaurantId;
      if (!rid) return null;
      // null: PIN-only sign-in, the PIN itself says who the person is (PINs are unique)
      const m = membershipId ? await repo.auth.verifyPin(rid, membershipId, pin) : await repo.auth.verifyAnyPin(rid, pin);
      if (!m) return null;
      saveJSON(PIN_KEY, { membershipId: m.id, restaurantId: rid });
      saveRaw(EMAIL_KEY, "");
      const t = await loadTenant(rid, m);
      if (!t) return null;
      saveRaw(REST_KEY, "");
      markWelcome();
      rememberPin(rid, m.id, m.name, pin);
      setS((p) => ({ ...p, status: "ready", ...t, staff: m, method: "pin", resting: false }));
      return m;
    },
    [repo, s.deviceRestaurantId, loadTenant],
  );

  const lock = useCallback(() => {
    forgetPin();
    // the acting person's token ends on the server too (0170); the next person types a PIN
    const rid = ridRef.current;
    if (rid && repo.auth.endActor) void repo.auth.endActor(rid).catch(() => undefined);
    else setActor(null);
    saveJSON(PIN_KEY, null);
    saveRaw(EMAIL_KEY, "");
    saveRaw(REST_KEY, "");
    setS((p) => ({ ...p, status: p.deviceRestaurantId ? "locked" : "signed-out", staff: null, method: null, resting: false }));
  }, [repo]);

  const rest = useCallback(() => {
    saveRaw(REST_KEY, "1");
    setS((p) => (p.staff && p.method === "pin" ? { ...p, resting: true } : p));
  }, []);

  const wake = useCallback(
    async (pin: string) => {
      const rid = s.deviceRestaurantId;
      if (!rid || !s.staff) return false;
      const m = await repo.auth.verifyPin(rid, s.staff.id, pin);
      if (!m) return false;
      saveRaw(REST_KEY, "");
      setS((p) => ({ ...p, resting: false }));
      return true;
    },
    [repo, s.deviceRestaurantId, s.staff],
  );

  const signOut = useCallback(async () => {
    forgetPin();
    saveJSON(PIN_KEY, null);
    saveRaw(EMAIL_KEY, "");
    const rid = ridRef.current;
    if (rid && repo.auth.endActor) await repo.auth.endActor(rid).catch(() => undefined);
    setActor(null);
    await repo.auth.signOut();
    // security: the service worker keeps a copy of the sign-in token for approval notifications; drop it with the session
    await clearAuthCaches();
    await boot();
  }, [repo, boot]);

  const switchRestaurant = useCallback(
    async (id: string) => {
      const pick = s.memberships.find((x) => x.restaurant.id === id);
      if (!pick) return;
      saveRaw(RESTAURANT_KEY, id);
      saveRaw(DEVICE_KEY, id);
      const t = await loadTenant(id, pick.membership);
      if (t) setS((p) => ({ ...p, ...t, staff: pick.membership, method: "password", deviceRestaurantId: id }));
    },
    [s.memberships, loadTenant],
  );

  const switchBranch = useCallback(
    (id: string) => {
      if (!s.restaurant) return;
      saveRaw(branchKey(s.restaurant.id), id);
      setS((p) => ({ ...p, branchId: id }));
    },
    [s.restaurant],
  );

  // a paired device whose saved sign-in could not be read (the PC woke up before the internet did, a server hiccup)
  // keeps trying on its own, so staff never have to ask the owner to sign in again
  const waiting = s.status !== "booting" && !s.user && !!s.deviceRestaurantId;
  useEffect(() => {
    if (!waiting) return;
    const retry = () => void boot();
    const onVisible = () => document.visibilityState === "visible" && retry();
    const off = repo.auth.onChange((u) => u && retry());
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", onVisible);
    const t = setInterval(retry, 20_000);
    return () => {
      off();
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(t);
    };
  }, [waiting, repo, boot]);

  // keep the acting staff row fresh (role or name edits by a manager on another device)
  useEffect(() => {
    if (!s.staff || !s.restaurant) return;
    const apply = (m: Membership) => {
      if (!m.active) lock();
      else setS((p) => (p.staff?.id === m.id && (p.staff.role !== m.role || p.staff.name !== m.name || p.staff.branchIds.join() !== m.branchIds.join()) ? { ...p, staff: m } : p));
    };
    // الصلاحيات بتتطبق في لحظتها: the membership table has no live feed, but a role edit always
    // writes the system settings (live), so the device re-reads its own row then (and again once the role is saved)
    const timers: ReturnType<typeof setTimeout>[] = [];
    const reread = () => {
      const id = s.staff?.id;
      if (!id) return;
      for (const ms of [0, 2500]) timers.push(setTimeout(() => void repo.get("memberships", id).then((m) => m && apply(m)).catch(() => undefined), ms));
    };
    const off = repo.subscribe(["memberships", "mfgSettings"], s.restaurant.id, (e) => {
      if (e.collection === "mfgSettings") return void (e.origin === "server" && reread());
      if (e.id !== s.staff?.id || !e.row) return;
      apply(e.row as Membership);
    });
    const onVisible = () => document.visibilityState === "visible" && reread();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      off();
      timers.forEach(clearTimeout);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [repo, s.staff?.id, s.restaurant, lock]); // eslint-disable-line react-hooks/exhaustive-deps

  // 0170: the server refused a write because nobody valid is acting on this device (token ended or revoked): lock
  const acting = s.status === "ready" && !!s.staff;
  useEffect(() => {
    if (!acting) return;
    const onRequired = () => lock();
    window.addEventListener(ACTOR_REQUIRED_EVENT, onRequired);
    return () => window.removeEventListener(ACTOR_REQUIRED_EVENT, onRequired);
  }, [acting, lock]);

  // 0170: an owner signed this session out from Settings → Security: the device signs itself out
  const statusRid = s.user ? (s.restaurant?.id ?? s.deviceRestaurantId) : null;
  useEffect(() => {
    if (!statusRid || !repo.auth.deviceStatus) return;
    let stop = false;
    const check = () =>
      void repo.auth.deviceStatus?.(statusRid).then((st) => {
        if (!stop && st?.sessionRevoked) void signOut();
      }).catch(() => undefined);
    const onVisible = () => document.visibilityState === "visible" && check();
    check();
    const t = setInterval(check, 120_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [repo, statusRid, signOut]);

  // the owner's saved permission matrix (Back office → permissions) applies on top of the built-in one
  const matrixRid = s.restaurant?.id ?? null;
  useEffect(() => {
    if (!matrixRid) return;
    let stop = false;
    const load = async () => {
      let m: StoredMatrix | null = null;
      try {
        if (repo.security?.permissionMatrix) m = await repo.security.permissionMatrix(matrixRid);
        else {
          const [doc] = await repo.list("boDocs", { where: { kind: "matrix", code: "roles", status: "active" } } as never);
          m = ((doc as { data?: { matrix?: StoredMatrix } } | undefined)?.data?.matrix ?? null) as StoredMatrix | null;
        }
      } catch {
        return; // keep what is in force; the built-in matrix until a record is read
      }
      if (stop) return;
      setPermissionOverrides(m);
      setPermsVersion((v) => v + 1);
    };
    void load();
    const off = repo.subscribe(["boDocs"], matrixRid, (e) => {
      if ((e.row as { kind?: string } | undefined)?.kind === "matrix") void load();
    });
    return () => {
      stop = true;
      off();
      setPermissionOverrides(null);
    };
  }, [repo, matrixRid]);

  const role = s.staff?.role ?? null;
  const api = useMemo<SessionApi>(
    () => ({ ...s, role, can: (p) => can(role, p), signIn, linkDevice, pinSignIn, lock, rest, wake, signOut, switchRestaurant, switchBranch }),
    [s, role, signIn, linkDevice, pinSignIn, lock, rest, wake, signOut, switchRestaurant, switchBranch, permsVersion], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // amounts without an explicit currency follow the restaurant (EGP / SAR)
  setDefaultCurrency(s.restaurant?.currency ?? "EGP");
  return (
    <Ctx.Provider value={api}>
      <ScopeProvider restaurantId={s.restaurant?.id ?? s.deviceRestaurantId} branchId={s.branchId} actorId={s.staff?.id ?? null}>
        {children}
      </ScopeProvider>
    </Ctx.Provider>
  );
}

export function useSession(): SessionApi {
  const c = useContext(Ctx);
  if (!c) throw new Error("useSession outside SessionProvider");
  return c;
}

/** Current branch row. */
export function useBranch() {
  const { branches, branchId } = useSession();
  return branches.find((b) => b.id === branchId) ?? null;
}

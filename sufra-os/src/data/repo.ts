/**
 * The data-layer contract. Two implementations:
 *   - LocalAdapter    (src/data/local)    — IndexedDB in the browser + BroadcastChannel between tabs. Runs today, no backend.
 *   - SupabaseAdapter (src/data/supabase) — Postgres + RLS + Realtime. Selected when VITE_SUPABASE_URL/ANON_KEY are set.
 *
 * Modules never import an adapter directly: use the hooks in src/data/hooks.tsx
 * (`useDb()`, `useLive()`, `useRow()`), which are already scoped to the current restaurant.
 */
import type { CollectionName, Membership, Restaurant, RowOf, ServiceCallType, OrderMode, Localized, Units } from "./types";
import type { Role } from "@/auth/roles";

export type Primitive = string | number | boolean | null;

/** A small, portable query: maps 1:1 onto PostgREST filters and onto an in-memory filter. */
export interface Query<T> {
  /** equality; an array value means IN (...) */
  where?: { [K in keyof T]?: Primitive | Primitive[] };
  /** array column contains this value (e.g. tableIds contains a table) */
  contains?: { [K in keyof T]?: Primitive };
  gte?: { [K in keyof T]?: string | number };
  lte?: { [K in keyof T]?: string | number };
  orderBy?: { field: keyof T & string; dir?: "asc" | "desc" }[];
  limit?: number;
}

/** What callers pass to insert(): id/timestamps are optional (the adapter fills them). */
export type Insertable<T> = Omit<T, "id" | "createdAt" | "updatedAt"> & { id?: string; createdAt?: string; updatedAt?: string };
export type Patch<T> = Partial<Omit<T, "id" | "restaurantId" | "createdAt">>;

export type ChangeType = "insert" | "update" | "delete";
export interface ChangeEvent<C extends CollectionName = CollectionName> {
  collection: C;
  type: ChangeType;
  id: string;
  /** the row after the change (before, for deletes) — may be absent when only the id is known */
  row?: RowOf<C>;
  /** true while a write is in flight (optimistic) — a confirming event follows */
  optimistic?: boolean;
  /** "local" = this tab, "peer" = another tab/device, "server" = realtime */
  origin: "local" | "peer" | "server";
  /** a rejected optimistic write: listeners should refetch */
  rollback?: boolean;
}
export type Unsubscribe = () => void;

export interface SyncStatus {
  mode: "local" | "cloud";
  online: boolean;
  /** writes waiting to reach the server (cloud mode offline queue) */
  pending: number;
  /** other tabs/devices currently connected (local mode: tabs on this browser) */
  peers: number;
  lastSyncAt: string | null;
  error: string | null;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthApi {
  /** current email session, if any */
  current(): Promise<AuthUser | null>;
  signInWithPassword(email: string, password: string): Promise<AuthUser>;
  signOut(): Promise<void>;
  onChange(cb: (u: AuthUser | null) => void): Unsubscribe;
  /** memberships of the signed-in user across restaurants (restaurant switcher) */
  myMemberships(): Promise<{ membership: Membership; restaurant: Restaurant }[]>;
  /** checks a staff PIN on a shared device; returns the membership when correct */
  verifyPin(restaurantId: string, membershipId: string, pin: string): Promise<Membership | null>;
  /** emails a link to set a new password (forgot password); the link opens `redirectTo` */
  sendPasswordReset?(email: string, redirectTo: string): Promise<void>;
  /** sets a new password for the signed-in email account (after opening the reset link) */
  updatePassword?(password: string): Promise<void>;
  /** the app was opened from a password-reset link */
  onRecovery?(cb: () => void): Unsubscribe;
  /** PIN-only sign-in: finds the one active person with this PIN (throws code "pin_locked" after repeated misses) */
  verifyAnyPin(restaurantId: string, pin: string): Promise<Membership | null>;
  /** the PIN of one of these people (the ones allowed to approve), first match in order */
  verifyApproverPin?(restaurantId: string, pin: string, ids: string[]): Promise<Membership | null>;
  /** top management sets the password of a member who signs in by email */
  setMemberPassword?(restaurantId: string, membershipId: string, password: string): Promise<void>;
  /** top management changes the sign-in email of a member who signs in by email */
  setMemberEmail?(restaurantId: string, membershipId: string, email: string): Promise<void>;
  /** sets/changes a PIN */
  setPin(restaurantId: string, membershipId: string, pin: string): Promise<void>;
  /** a new device joins with the person's mobile number + PIN (no email); returns a one-time sign-in */
  linkDevice?(phone: string, pin: string): Promise<{ ok: boolean; reason?: "email"; email?: string; password?: string; restaurant_id?: string; membership_id?: string; name?: string }>;
  /** anyone changes their own PIN by typing the current one */
  changeMyPin?(restaurantId: string, membershipId: string, oldPin: string, newPin: string): Promise<void>;
  /** staff that can sign in on this device with a PIN (no secrets) */
  pinRoster(restaurantId: string): Promise<Membership[]>;
  /** security (0120): records this device for the restaurant; "active" | "pending" (waits for the owner) | "blocked" */
  registerDevice?(restaurantId: string, label: string): Promise<string | null>;
  /** security: Supabase Auth TOTP (two-step sign-in) for owners / admins — src/auth/mfa.ts */
  mfa?: MfaApi;
  /**
   * security (0170, shared devices): make the signed-in email account the acting person — only right after the
   * password was typed (src/auth/actor.ts). false when the server wants the password again.
   */
  startActor?(restaurantId: string): Promise<boolean>;
  /** lock / sign out: the acting person's token on this device ends */
  endActor?(restaurantId: string): Promise<void>;
  /** this device's security state; sessionRevoked = an owner signed this session out remotely */
  deviceStatus?(restaurantId: string): Promise<{ status: string; sessionRevoked: boolean; actor: string | null } | null>;
}

export interface SecurityDevice {
  deviceId: string;
  status: "active" | "pending" | "blocked";
  label: string | null;
  userAgent: string | null;
  firstSeen: string;
  lastSeen: string;
  lastIp: string | null;
}
export interface SecuritySettings {
  deviceApproval?: "off" | "required";
  mfaRequired?: boolean;
  stepUpTtlMin?: number;
  idleLockMin?: number;
  maxSessionHours?: number;
}
export interface SecurityApi {
  overview(restaurantId: string): Promise<{ misses24h: number; signins24h: number; devices: Record<string, number> | null; membersWithoutPin: number; grants24h: number; settings: SecuritySettings | null }>;
  devices(restaurantId: string): Promise<SecurityDevice[]>;
  setDevice(restaurantId: string, deviceId: string, status: SecurityDevice["status"], label?: string): Promise<void>;
  clearLocks(restaurantId: string): Promise<number>;
  saveSettings(restaurantId: string, patch: SecuritySettings): Promise<SecuritySettings>;
  verifyAudit(restaurantId: string): Promise<{ ok: boolean; checked: number; broken_at: number | null; reason: string | null }>;
  /** 0170: sign-in sessions of this restaurant's people (owner/admin) */
  sessions?(restaurantId: string): Promise<SecuritySession[]>;
  revokeSession?(restaurantId: string, sessionId: string): Promise<{ signedOut: boolean }>;
  revokeMember?(restaurantId: string, membershipId: string): Promise<{ tokens: number; sessions: number; shared: boolean }>;
  revokeDevice?(restaurantId: string, deviceId: string, block?: boolean): Promise<{ tokens: number; signedOut: boolean; shared: boolean; blocked: boolean }>;
  /** 0170: writes queued offline that the server could not verify, waiting for the owner */
  unverified?(restaurantId: string): Promise<UnverifiedWrite[]>;
  resolveUnverified?(restaurantId: string, id: number, approve: boolean): Promise<"approved" | "rejected">;
  /** 0170: the owner's saved permission matrix, readable by every member (null = built-in) */
  permissionMatrix?(restaurantId: string): Promise<Record<string, string[]> | null>;
}
export interface SecuritySession {
  id: string;
  userId: string;
  members: { id: string; name: string; role: string }[];
  createdAt: string;
  lastActiveAt: string | null;
  userAgent: string | null;
  ip: string | null;
  aal: string | null;
  devices: { deviceId: string; label: string; status: string }[];
  /** live actor tokens under this session */
  actors: number;
  current: boolean;
  /** the login also works at another restaurant: it can't be signed out from here */
  shared: boolean;
  revoked: boolean;
}
export interface UnverifiedWrite {
  id: number;
  table: "order_items" | "payments" | "cash_movements" | "checks";
  op: "insert" | "update" | "delete";
  rowId: string | null;
  data: Record<string, unknown>;
  reason: string;
  actor: string | null;
  deviceId: string | null;
  queuedAt: string | null;
  flaggedAt: string;
}

export interface MfaApi {
  /** current / reachable assurance level ("aal1" | "aal2") and the verified authenticator apps */
  status(): Promise<{ current: string | null; next: string | null; factors: { id: string; name: string }[] }>;
  /** starts adding an authenticator app: QR (SVG data URL) + secret to type by hand */
  enroll(name: string): Promise<{ factorId: string; qr: string; secret: string; uri: string }>;
  /** checks a 6-digit code (finishes enrolment, or lifts this session to aal2) */
  verify(factorId: string, code: string): Promise<void>;
  unenroll(factorId: string): Promise<void>;
}

/* ───────── Guest (public, no auth) — Supabase: SECURITY DEFINER RPCs; never direct table access ───────── */

export interface GuestMenu {
  restaurant: { id: string; slug: string; name: Localized; currency: string; brandColor: string };
  branch: { id: string; name: Localized } | null;
  table: { id: string; label: string; code: string } | null;
  categories: { id: string; name: Localized; sort: number; icon: string }[];
  items: { id: string; categoryId: string; name: Localized; description: Localized; price: Units; tags: string[]; available: boolean; modifierGroupIds: string[]; imageUrl: string | null }[];
  modifierGroups: { id: string; name: Localized; min: number; max: number }[];
  modifiers: { id: string; groupId: string; name: Localized; price: Units; isDefault: boolean }[];
  qrOrdering: { enabled: boolean; allowServiceCalls: boolean };
  /** so the menu can say whether prices include service/VAT */
  pricing: { priceMode: "exclusive" | "inclusive"; serviceRate: number; vatRate: number; vatRegistered: boolean };
}
export interface GuestOrderLine {
  itemId: string;
  qty: number;
  modifierIds: string[];
  notes?: string;
}
export interface GuestOrderStatus {
  orderId: string;
  number: number;
  status: string;
  items: { name: Localized; qty: number; status: string }[];
}

export interface GuestApi {
  menu(slug: string, tableCode?: string | null): Promise<GuestMenu | null>;
  /** prices are computed server-side from the menu; the client only sends ids and quantities */
  placeOrder(slug: string, input: { tableCode?: string | null; mode: OrderMode; lines: GuestOrderLine[]; customer?: { name: string; phone: string } | null; note?: string }): Promise<{ orderId: string; number: number }>;
  callWaiter(slug: string, tableCode: string, type: ServiceCallType, text?: string): Promise<{ id: string }>;
  orderStatus(slug: string, orderId: string): Promise<GuestOrderStatus | null>;
}

/* ───────── History: undo and restore (0017_history.sql) ───────── */

/** One journalled change to a row. */
export interface ChangeRow {
  id: number;
  table: string;
  rowId: string;
  op: "I" | "U" | "D";
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  source: "app" | "undo" | "restore";
  undoneAt: string | null;
  createdAt: string;
}

export interface HistoryApi {
  list(restaurantId: string, limit?: number): Promise<ChangeRow[]>;
  /** how many journalled changes happened after this moment */
  countSince(restaurantId: string, iso: string): Promise<number>;
  undo(id: number): Promise<void>;
  /** reverses the given changes in one go, newest first: all of them or none; resolves with how many */
  undoMany(ids: number[]): Promise<number>;
  /** reverses every change after this moment; resolves with how many were reversed */
  restoreTo(restaurantId: string, iso: string): Promise<number>;
  prune(restaurantId: string): Promise<void>;
}

/* ───────── The repository ───────── */

export interface Repo {
  readonly kind: "local" | "supabase";
  /** resolves once the adapter can answer queries (IndexedDB loaded / session restored) */
  ready(): Promise<void>;

  list<C extends CollectionName>(c: C, q?: Query<RowOf<C>>): Promise<RowOf<C>[]>;
  get<C extends CollectionName>(c: C, id: string): Promise<RowOf<C> | null>;
  insert<C extends CollectionName>(c: C, row: Insertable<RowOf<C>>): Promise<RowOf<C>>;
  insertMany<C extends CollectionName>(c: C, rows: Insertable<RowOf<C>>[]): Promise<RowOf<C>[]>;
  update<C extends CollectionName>(c: C, id: string, patch: Patch<RowOf<C>>): Promise<RowOf<C>>;
  remove<C extends CollectionName>(c: C, id: string): Promise<void>;

  /** change feed for the given collections, limited to one restaurant ("*" = every collection) */
  subscribe(collections: CollectionName[] | "*", restaurantId: string | null, cb: (e: ChangeEvent) => void): Unsubscribe;

  sync(): SyncStatus;
  onSync(cb: (s: SyncStatus) => void): Unsubscribe;

  auth: AuthApi;
  guest: GuestApi;
  /** change journal with undo and restore (cloud database only) */
  history?: HistoryApi;
  /** security centre (0120/0121, cloud database only): devices, lockouts, settings, audit chain */
  security?: SecurityApi;

  /** demo only (local): wipe and re-seed */
  reset?(): Promise<void>;
  close?(): void;
}

/** Role helpers some adapters need. */
export type { Role };

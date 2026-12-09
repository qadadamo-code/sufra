/**
 * موافقة المدير من موبايله (Saqr 2026-12-04): الكاشير بيطلب، موبايلات المديرين اللي معاهم «يستقبل طلبات الموافقة على
 * موبايله» بترن كل 3 ثواني (وإشعار لو مقفول)، والمدير يشوف مين طلب والسبب ويوافق بالرقم السري أو يرفض. مدة الرنين
 * واللي بيحصل لو محدش رد (يتبعت للمالك أو يتلغي) من دور اللي طلب. Rows: staff_requests kind 'approval' (0083).
 */
import type { Membership, MfgLists, StaffRequest } from "@/data/types";
import { memberCan } from "../perms";
import { userTypeOf } from "../lib";

export interface ApprovalData {
  label: string;
  reason: string;
  by: string;
  byId: string;
  /** who it rings at now */
  to: string[];
  escalated: boolean;
  action: Record<string, unknown>;
  ringSec: number;
  onTimeout: "owner" | "cancel";
  /** when the ring started for `to` (escalation restarts it) */
  ringFrom: string;
  approvedBy?: { id: string; name: string; role: string } | null;
  decidedBy?: string | null;
  decidedAt?: string | null;
}
export const approvalOf = (r: Pick<StaffRequest, "data">) => r.data as unknown as ApprovalData;

/** the ring time and what happens after it, from the requester's role */
export function ringOf(lists: MfgLists | null | undefined, who: { id: string; role: string } | null): { ringSec: number; onTimeout: "owner" | "cancel" } {
  const t = who && lists ? userTypeOf(who, lists) : null;
  return { ringSec: Math.max(15, Math.min(900, t?.approval?.ringSec ?? 120)), onTimeout: t?.approval?.onTimeout ?? "owner" };
}

/**
 * who the request rings at first: the approvers (by level) with «يستقبل طلبات الموافقة على موبايله»; when nobody has it
 * ticked, every approver below the owner; when there is none, the owners
 */
export function firstRing(roster: Pick<Membership, "id" | "role" | "active">[], lists: MfgLists | null | undefined, allowed: string[], me: string): string[] {
  const ok = roster.filter((m) => allowed.includes(m.role) && m.id !== me && m.active !== false);
  const below = ok.filter((m) => m.role !== "owner");
  const ticked = below.filter((m) => memberCan(m, lists, "approve.remote"));
  const list = ticked.length ? ticked : below.length ? below : ok;
  return list.map((m) => m.id);
}
export const ownersOf = (roster: Pick<Membership, "id" | "role" | "active">[], me: string) => roster.filter((m) => m.role === "owner" && m.id !== me && m.active !== false).map((m) => m.id);

/** a request still worth showing (the asking device cancels it at the end of the ring; this hides one left behind) */
export const fresh = (r: Pick<StaffRequest, "createdAt" | "data">, now = Date.now()) => now - Date.parse(r.createdAt) < (approvalOf(r).ringSec * 2 + 120) * 1000;

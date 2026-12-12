/**
 * The online "notify me" list for staff: cloud → booking_waitlist (RLS: members only, 0125_guest_experience.sql);
 * local demo → the device list the public booking page writes (sufra.waitlist.<slug>).
 */
import type { Repo } from "@/data/repo";
import type { OnlineWaitEntry, OnlineWaitStatus } from "./waitlistDesk";

type Row = { id: string; wanted_date: string; wanted_time: string | null; party: number; name: string; phone: string; note: string; status: OnlineWaitStatus; notified_at: string | null; created_at: string };
type LocalRow = { id?: string; date: string; time?: string | null; party: number; name: string; phone: string; note?: string; status?: OnlineWaitStatus; notifiedAt?: string | null; at: number };
type Client = {
  from: (t: string) => {
    select: (c: string) => { eq: (k: string, v: string) => { gte: (k: string, v: string) => { order: (k: string) => Promise<{ data: Row[] | null; error: { message: string } | null }> } } };
    update: (p: Record<string, unknown>) => { eq: (k: string, v: string) => Promise<{ error: { message: string } | null }> };
  };
};

const localKey = (slug: string) => `sufra.waitlist.${slug}`;
const readLocal = (slug: string): LocalRow[] => {
  try {
    const v = JSON.parse(localStorage.getItem(localKey(slug)) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
const localId = (x: LocalRow) => x.id ?? `wl_${x.at}_${x.phone.slice(-4)}`;

export interface WaitlistStore {
  list(fromDate: string): Promise<OnlineWaitEntry[]>;
  setStatus(id: string, status: OnlineWaitStatus): Promise<void>;
}

export function waitlistStore(repo: Repo, restaurantId: string, slug: string): WaitlistStore {
  if (repo.kind === "supabase") {
    const client = (repo as unknown as { client: Client }).client;
    return {
      async list(fromDate) {
        const { data, error } = await client.from("booking_waitlist").select("id,wanted_date,wanted_time,party,name,phone,note,status,notified_at,created_at").eq("restaurant_id", restaurantId).gte("wanted_date", fromDate).order("wanted_date");
        if (error) throw new Error(error.message);
        return (data ?? []).map((r) => ({ id: r.id, wantedDate: r.wanted_date, wantedTime: r.wanted_time, party: r.party, name: r.name, phone: r.phone, note: r.note, status: r.status, notifiedAt: r.notified_at, createdAt: r.created_at }));
      },
      async setStatus(id, status) {
        const { error } = await client.from("booking_waitlist").update({ status, ...(status === "notified" ? { notified_at: new Date().toISOString() } : {}) }).eq("id", id);
        if (error) throw new Error(error.message);
      },
    };
  }
  return {
    async list(fromDate) {
      return readLocal(slug)
        .filter((x) => x.date >= fromDate)
        .map((x) => ({ id: localId(x), wantedDate: x.date, wantedTime: x.time ?? null, party: x.party, name: x.name, phone: x.phone, note: x.note ?? "", status: x.status ?? "waiting", notifiedAt: x.notifiedAt ?? null, createdAt: new Date(x.at).toISOString() }));
    },
    async setStatus(id, status) {
      const next = readLocal(slug).map((x) => (localId(x) === id ? { ...x, id: localId(x), status, ...(status === "notified" ? { notifiedAt: new Date().toISOString() } : {}) } : x));
      try {
        localStorage.setItem(localKey(slug), JSON.stringify(next));
      } catch {
        /* private mode */
      }
    },
  };
}

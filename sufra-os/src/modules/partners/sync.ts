/** React side of ./connect.ts: screens call `usePartnersSync()` (connects for the signed-in person). */
import { useEffect, useState } from "react";
import { useSession } from "@/auth/session";
import { useRepo } from "@/data/hooks";
import { isHydrated, subscribe, writeError } from "./store";
import { connectPartners, isBoundTo } from "./connect";

/** Screens: connect for the signed-in person and report readiness / the last refused write. */
export function usePartnersSync(): { ready: boolean; error: Error | null; cloud: boolean } {
  const repo = useRepo();
  const { can } = useSession();
  const admin = can("platform.admin");
  const [ready, setReady] = useState(() => isHydrated() && isBoundTo(repo));
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    let live = true;
    connectPartners(repo, { role: admin ? "admin" : "party", canSeed: admin }).then(
      () => live && setReady(true),
      (e: unknown) => live && setError(e instanceof Error ? e : new Error(String(e))),
    );
    const off = subscribe(() => live && setError(writeError()));
    return () => {
      live = false;
      off();
    };
  }, [repo, admin]);
  return { ready: ready || isHydrated(), error, cloud: repo.kind === "supabase" };
}


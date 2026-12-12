/** Everything the branches / HQ / hall screens share: the typed branch state, names, permissions and formatters. */
import { useCallback, useMemo } from "react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { Branch } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { formatMoney, type Units } from "@/lib/money";
import { listsOf, userTypeOf } from "../lib";
import { useMay } from "../useAccess";
import { readState } from "./docs";
import { localParts } from "./geo";
import { BRANCH_LEVEL_PERMS, type BranchPerm } from "./perms";
import { resolveRules } from "./rules";

export function useBranchPerm() {
  const { staff } = useSession();
  const settings = useLive("mfgSettings").data[0];
  return useCallback(
    (perm: BranchPerm) => {
      if (!staff) return false;
      if (staff.role === "owner") return true;
      const lists = settings ? listsOf(settings) : null;
      const t = lists ? userTypeOf(staff, lists) : null;
      if (t?.perms) return t.perms.includes(perm);
      return (BRANCH_LEVEL_PERMS[(t?.role ?? staff.role) as keyof typeof BRANCH_LEVEL_PERMS] ?? []).includes(perm);
    },
    [staff, settings],
  );
}

export function useBranches() {
  const session = useSession();
  const db = useDb();
  const { lang, loc } = useT();
  const docs = useLive("branchDocs");
  const branchRows = useLive("branches").data;
  const state = useMemo(() => readState(docs.data), [docs.data]);
  const orgId = session.restaurant?.id ?? "";
  const today = localParts(Date.now(), state.settings.org.timezone).day;
  const branches: Branch[] = useMemo(() => [...branchRows].sort((a, b) => (a.code ?? 99) - (b.code ?? 99)), [branchRows]);
  /** the branches that serve guests (central kitchens are sources, not outlets) */
  const outlets = useMemo(() => branches.filter((b) => !b.isCentral), [branches]);
  const nameOf = useCallback((id: string | null | undefined) => (id ? (branches.find((b) => b.id === id)?.name ?? { ar: "—", en: "—" }) : { ar: "كل الفروع", en: "All branches" }), [branches]);
  const name = useCallback((id: string | null | undefined) => loc(nameOf(id)), [loc, nameOf]);
  const profileOf = useCallback((id: string) => state.profiles.find((p) => p.data.branchId === id) ?? null, [state.profiles]);
  const rulesOf = useCallback(
    (branchId: string, day = today) => resolveRules(state.layers.map((l) => l.data), { orgId, brandId: profileOf(branchId)?.data.brandId ?? null, branchId }, day),
    [state.layers, orgId, profileOf, today],
  );
  const money = useCallback((u: Units) => formatMoney(u, { lang, whole: true }), [lang]);
  const may = useMay();
  const perm = useBranchPerm();
  return { session, db, lang, loc, state, loading: docs.loading, orgId, today, branches, outlets, name, profileOf, rulesOf, money, may, perm, staff: session.staff };
}
export type BranchesCtx = ReturnType<typeof useBranches>;

/** bp → "12.5%" */
export const pct = (bp: number) => `${Math.round(bp) / 100}%`;

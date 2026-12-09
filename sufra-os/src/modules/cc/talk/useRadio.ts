/** The signed-in employee's radio: allowed or not, the people and groups they talk to (اللاسلكي settings). */
import { useMemo } from "react";
import { useSession } from "@/auth/session";
import { useLive } from "@/data/hooks";
import { listsOf } from "../lib";
import { groupsOf, mayTalk, radioOf, radioOn, withDriverTeam } from "../radio/access";
import { DRIVER, driverOf } from "../finance/delivery";
import { memberMay } from "../access";

export function useMyRadio() {
  const { staff, role } = useSession();
  const settings = useLive("mfgSettings").data[0];
  const members = useLive("memberships", { where: { active: true } }).data;
  const docs = useLive("finDocs").data;
  return useMemo(() => {
    const lists = listsOf(settings);
    // لاسلكي المندوبين (Saqr 2026-12-03): the drivers linked to a login, and whoever sees مشرف المندوبين
    const ids = new Set(members.map((m) => m.id));
    const drivers = [...new Set(docs.filter((d) => d.kind === DRIVER && d.status === "active" && driverOf(d).role === "driver").map((d) => driverOf(d).memberId).filter((x): x is string => !!x && ids.has(x)))];
    const sups = members.filter((m) => m.role !== "platform_admin" && !drivers.includes(m.id) && memberMay(m, lists, "dispatch", "view") && (m.role === "owner" || !!lists.userTypes?.length)).map((m) => m.id);
    const setup = withDriverTeam(radioOf(lists), drivers, sups);
    const me = staff ? { id: staff.id, role: role ?? "" } : null;
    const on = radioOn(setup, me);
    const people = me && on ? members.filter((m) => m.role !== "platform_admin" && mayTalk(setup, me, m)).sort((a, b) => a.name.localeCompare(b.name, "ar")) : [];
    return { setup, on, people, groups: groupsOf(setup, me), members };
  }, [settings, members, docs, staff, role]);
}

/** تطبيق أدوار القالب على الموظفين: what changes (pure), then the writes with an audit row each */
import type { Db } from "@/data/hooks";
import type { Membership } from "@/data/types";
import type { RolePreset } from "@/data/posMenuTypes";

/** roles a preset never touches: the account owner, platform staff and external carriers */
export const LOCKED_ROLES = new Set(["owner", "platform_admin", "carrier"]);

export interface RoleChange { membershipId: string; name: string; from: string; to: RolePreset["role"]; preset: string }

/** members → preset id: the role changes to write. Skips locked roles, the person doing it, unknown presets and no-ops. */
export function roleChanges(members: Pick<Membership, "id" | "name" | "role" | "active">[], picks: Record<string, string>, presets: RolePreset[], selfId: string | null): RoleChange[] {
  const out: RoleChange[] = [];
  for (const m of members) {
    const p = presets.find((x) => x.id === picks[m.id]);
    if (!p || !m.active || m.id === selfId || LOCKED_ROLES.has(m.role) || m.role === p.role) continue;
    out.push({ membershipId: m.id, name: m.name, from: m.role, to: p.role, preset: p.name });
  }
  return out;
}

export async function applyRoleChanges(db: Db, changes: RoleChange[]) {
  for (const c of changes) {
    await db.update("memberships", c.membershipId, { role: c.to });
    await db.audit("staff.role_preset", "memberships", c.membershipId, { from: c.from, to: c.to, preset: c.preset });
  }
}

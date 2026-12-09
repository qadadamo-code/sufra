/** Accounts the system opens itself the first time a posting needs them (فائض الورديات، مصروفات وإيداعات درج الكاشير). */
import type { Db } from "@/data/hooks";
import { DEFAULT_TREE } from "./chart";
import { saveSettings, settingsOf } from "./ops";
import { nextCode, seedRows } from "./tree";

export async function ensureKeyAccounts(db: Db, keys: string[]): Promise<void> {
  let accounts = await db.list("finAccounts");
  const [row] = await db.list("finSettings");
  const links = settingsOf(row).links;
  const add: Record<string, string> = {};
  for (const seed of DEFAULT_TREE.filter((x) => x.key && keys.includes(x.key))) {
    const key = seed.key!;
    if (accounts.some((a) => a.code === links[key])) continue;
    const parent = accounts.find((a) => a.code === seed.code.slice(0, 2));
    if (!parent) continue;
    const code = accounts.some((a) => a.code === seed.code) ? nextCode(parent.code, accounts) : seed.code;
    const [r] = seedRows(new Set(), [{ ...seed, code }]);
    const made = await db.insert("finAccounts", { ...r, parentCode: parent.code, postable: true });
    accounts = [...accounts, made];
    if (code !== links[key]) add[key] = code;
  }
  if (Object.keys(add).length) await saveSettings(db, { links: { ...(row?.data?.links ?? {}), ...add } });
}

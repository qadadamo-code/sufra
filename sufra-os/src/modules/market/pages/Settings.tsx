/** إعدادات السوق للمطعم: every org / branch-scoped setting of the ten headlines (docs/spec/market.md). */
import { useSession } from "@/auth/session";
import { useDb } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { useToast } from "@/ui";
import { saveMarketPrefs } from "../ops";
import { SettingsForm } from "../ui/SettingsForm";
import { errText, useActor, useMarket } from "../ui/shared";

export default function MarketSettingsPage() {
  const { L, loc } = useT();
  const m = useMarket();
  const db = useDb();
  const actor = useActor();
  const { toast } = useToast();
  const { can } = useSession();
  return (
    <SettingsForm key={m.prefsRow?.updatedAt ?? "new"} scopes={["org", "branch"]} values={m.prefs} readOnly={!can("purchasing.manage")} branchId={m.branch?.id ?? null} branchLabel={m.branch ? loc(m.branch.name) : ""}
      onSave={async (v) => { try { await saveMarketPrefs(db, v, actor); toast({ title: L("اتحفظ", "Saved"), tone: "success" }); } catch (e) { toast({ title: errText(e), tone: "error" }); } }} />
  );
}

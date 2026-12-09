/**
 * مستندات التشغيل (supabase: cc_docs, 0108_cc_docs.sql): custody, petty cash, asset custody, storage bins, receiving
 * with quality check, stocktake schedules, FEFO pick lists and reprint notes. One row per document; what each kind
 * holds in `data` is typed by the module that owns it (src/modules/cc/custody/model.ts, src/modules/cc/stores/lots.ts,
 * src/modules/cc/print/log.ts). Money is Units, days are "YYYY-MM-DD".
 */
import type { Units } from "@/lib/money";

export type CcDocKind =
  | "custody" | "custody-claim" | "custody-return" | "custody-rules"
  | "petty-fund" | "petty-voucher" | "petty-replenish"
  | "asset-item" | "asset-hand"
  | "bin" | "qc-receipt" | "count-plan" | "fefo-pick"
  | "reprint";

export interface CcDoc {
  id: string;
  createdAt: string;
  updatedAt: string;
  restaurantId: string;
  kind: CcDocKind;
  /** serial of the kind ("12"), a bin code ("A-01-02") … */
  code: string;
  /** what the lists show: the member's name, the item, the fund … */
  name: string;
  branchId: string | null;
  /** the member the document is about (custodian, claimant, holder) */
  memberId: string | null;
  status: string;
  date: string | null;
  amount: Units;
  data: Record<string, unknown>;
  createdBy: string | null;
}

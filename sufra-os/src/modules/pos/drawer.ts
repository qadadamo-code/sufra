/** فتح درج الكاشير (Saqr 2026-12-03): the ESC/POS drawer pulse, sent through the print station to the receipt printer. */
import type { Db } from "@/data/hooks";
import { chunkOf, viaStation } from "@/modules/cc/print/station";
import type { PrintSetup } from "@/data/types";

/** ESC p 0 25 250: pulse pin 2 for 50 ms on / 500 ms off (the drawer plugged into the receipt printer) */
export const DRAWER_PULSE = Uint8Array.of(0x1b, 0x70, 0x00, 0x19, 0xfa);

/** true when the pulse was sent to the station; false when there is no station receipt printer to send it to */
export async function openCashDrawer(db: Db, setup: PrintSetup, by: string | null): Promise<boolean> {
  const printer = viaStation(setup, setup.receiptPrinterId);
  if (!printer) return false;
  const chunk = await chunkOf(printer, DRAWER_PULSE);
  await db.insert("printJobs", { printerId: printer.id, kind: "receipt", payload: { drawer: true }, copies: 1, status: "queued", error: null, createdBy: by, branchId: db.branchId, data: [chunk] });
  return true;
}

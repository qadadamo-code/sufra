/**
 * /api/receipt-read — مسح فاتورة المورد (Node runtime).
 *   POST { files?: [{ name, type, data: base64 }] (photo or PDF), url?, restaurantId?, hint? }
 *   → 200 { ok: true, result: ReceiptExtraction, warnings, model, usage } | { ok: false, error, message: { ar, en } }
 * Extracts supplier, tax id, invoice number, date, lines (item, qty, unit, unit price), VAT and total. The purchasing screen
 * turns it into a prefilled purchase invoice that the accountant reviews and posts by hand — this endpoint never posts.
 * Auth: staff JWT (owner/admin/manager/accountant) when Supabase is configured, else header x-sufra-api-key = SUFRA_API_KEY.
 * 501 when ANTHROPIC_API_KEY is missing.
 */
import { handleRead, makeAiDeps } from "./_lib/ai-core";
import { RECEIPT_READER } from "./_lib/ai-readers";

export function POST(req: Request): Promise<Response> {
  return handleRead(req, RECEIPT_READER, makeAiDeps(process.env));
}

export function GET(req: Request): Promise<Response> {
  return handleRead(req, RECEIPT_READER, makeAiDeps(process.env));
}

export const config = { runtime: "nodejs", maxDuration: 120 };
export const maxDuration = 120;

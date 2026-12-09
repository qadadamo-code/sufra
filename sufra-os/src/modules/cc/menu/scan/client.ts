/**
 * Browser side of the AI readers: shrinks photos before upload (Vercel takes ≤4.5 MB per request), sends them to
 * /api/menu-read or /api/receipt-read with the signed-in staff's Supabase token (or, with the local demo backend, the
 * service key the owner typed once), and returns the typed answer or a readable error.
 */
import type { Db } from "@/data/hooks";
import { IMAGE_TYPES, MAX_BODY_BYTES, MAX_FILES, PDF_TYPE, type AiFile, type AiReadResponse } from "./schema";

export const API_KEY_STORE = "sufra-os.ai-key";
export const readKey = () => {
  try {
    return localStorage.getItem(API_KEY_STORE) ?? "";
  } catch {
    return "";
  }
};
export const saveKey = (k: string) => {
  try {
    if (k) localStorage.setItem(API_KEY_STORE, k);
    else localStorage.removeItem(API_KEY_STORE);
  } catch {
    /* private mode */
  }
};

export class ScanError extends Error {
  constructor(readonly code: string, readonly ar: string, readonly en: string) {
    super(ar);
  }
}

const toB64 = (buf: ArrayBuffer) => {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** a photo → JPEG at most `max` px on its long side (phone photos of 4000 px read just as well at 2000) */
export async function shrinkImage(file: Blob, max = 2000, quality = 0.82): Promise<Blob> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (k === 1 && file.size < 900_000 && file.type === "image/jpeg") return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * k);
    canvas.height = Math.round(bmp.height * k);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    return await new Promise<Blob>((res) => canvas.toBlob((b) => res(b ?? file), "image/jpeg", quality));
  } catch {
    return file;
  }
}

/** the picked files → upload parts, shrinking photos until everything fits in one request */
export async function prepareFiles(files: File[]): Promise<AiFile[]> {
  if (files.length > MAX_FILES) throw new ScanError("too_many", `أقصى عدد ${MAX_FILES} ملفات في المرة`, `At most ${MAX_FILES} files`);
  const out: AiFile[] = [];
  for (const f of files) {
    const isPdf = f.type === PDF_TYPE || /\.pdf$/i.test(f.name);
    if (!isPdf && !(IMAGE_TYPES as readonly string[]).includes(f.type) && !/\.(jpe?g|png|webp|heic)$/i.test(f.name)) throw new ScanError("bad_type", `«${f.name}» مش صورة ولا PDF`, `"${f.name}" is not an image or PDF`);
    const blob = isPdf ? f : await shrinkImage(f, files.length > 4 ? 1600 : 2000);
    out.push({ name: f.name, type: isPdf ? PDF_TYPE : blob.type || "image/jpeg", data: toB64(await blob.arrayBuffer()) });
  }
  const size = out.reduce((s, f) => s + f.data.length, 0);
  if (size > MAX_BODY_BYTES - 50_000) throw new ScanError("too_big", "الملفات أكبر من 4 ميجا: قلّل عدد الصفحات أو ابعت PDF أصغر أو رابط", "Files are over 4 MB: fewer pages, a smaller PDF or a link");
  return out;
}

/** Supabase token of the signed-in staff, when the app runs on Supabase */
async function tokenOf(db: Db): Promise<string | null> {
  const c = (db.repo as unknown as { client?: { auth?: { getSession(): Promise<{ data: { session: { access_token: string } | null } }> } } }).client;
  try {
    return c?.auth ? (await c.auth.getSession()).data.session?.access_token ?? null : null;
  } catch {
    return null;
  }
}

export const needsKey = (db: Db) => db.repo.kind === "local";

/** posts the upload to a reader and returns its result (throws ScanError with Arabic/English text) */
export async function readWithAi<T>(db: Db, endpoint: "menu-read" | "receipt-read", input: { files: AiFile[]; url?: string; hint?: string }, signal?: AbortSignal): Promise<{ result: T; warnings: string[]; model: string }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const token = await tokenOf(db);
  if (token) headers.authorization = `Bearer ${token}`;
  const key = readKey();
  if (key) headers["x-sufra-api-key"] = key;
  let res: Response;
  try {
    res = await fetch(`/api/${endpoint}`, { method: "POST", headers, signal, body: JSON.stringify({ files: input.files, url: input.url || undefined, hint: input.hint || undefined, restaurantId: db.restaurantId }) });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw new ScanError("aborted", "اتلغت القراءة", "Reading cancelled");
    throw new ScanError("offline", "تعذّر الاتصال بالسيرفر. اتأكد من الإنترنت.", "Could not reach the server. Check the connection.");
  }
  const body = (await res.json().catch(() => null)) as AiReadResponse<T> | null;
  if (!body) throw new ScanError(res.status === 404 ? "no_api" : "bad_reply", res.status === 404 ? "خدمة القراءة مش موجودة على النسخة دي (محتاجة نشر على Vercel)." : "رد غير مفهوم من السيرفر", res.status === 404 ? "The reading service is not deployed here (needs Vercel)." : "Unreadable server reply");
  if (!body.ok) throw new ScanError(body.error, body.message.ar, body.message.en);
  return { result: body.result, warnings: body.warnings, model: body.model };
}

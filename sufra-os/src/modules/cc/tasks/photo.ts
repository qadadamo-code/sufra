/** صورة نتيجة المهمة (Saqr 2026-12-02): بتتصغر على الموبايل وبتترفع على bucket خاص "task-photos" (0075). */
import type { Repo } from "@/data/repo";
import { uuid } from "@/lib/id";

type Bucket = {
  upload(p: string, f: Blob, o: object): Promise<{ error: unknown }>;
  createSignedUrl(p: string, sec: number): Promise<{ data: { signedUrl: string } | null }>;
};
type Client = { storage: { from(b: string): Bucket } };
const clientOf = (repo: Repo) => (repo.kind === "local" ? null : ((repo as unknown as { client?: Client }).client ?? null));

/** shrinks a camera photo to at most 1280px, JPEG ~0.7 (a 4 MB photo becomes ~150 KB) */
export async function shrink(file: File, max = 1280, q = 0.7): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok) => c.toBlob((b) => ok(b ?? file), "image/jpeg", q));
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const toDataUrl = (b: Blob) => new Promise<string>((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(b); });

/** uploads the photo; returns its stored path (or a data URL on the demo copy) */
export async function uploadTaskPhoto(repo: Repo, restaurantId: string, file: File): Promise<{ photo: string } | { error: string }> {
  if (!file.type.startsWith("image/")) return { error: "لازم تكون صورة" };
  const blob = await shrink(file);
  const c = clientOf(repo);
  if (!c) return { photo: await toDataUrl(blob) };
  const path = `${restaurantId}/${uuid()}.jpg`;
  const { error } = await c.storage.from("task-photos").upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) return { error: "رفع الصورة ما نجحش، جرب تاني" };
  return { photo: path };
}

const cache = new Map<string, { url: string; until: number }>();
/** a link to show the photo (private bucket: signed for an hour) */
export async function photoUrl(repo: Repo, photo: string): Promise<string | null> {
  if (!photo) return null;
  if (/^(data:|https?:)/.test(photo)) return photo;
  const hit = cache.get(photo);
  if (hit && hit.until > Date.now()) return hit.url;
  const c = clientOf(repo);
  if (!c) return null;
  const { data } = await c.storage.from("task-photos").createSignedUrl(photo, 3600);
  if (!data?.signedUrl) return null;
  cache.set(photo, { url: data.signedUrl, until: Date.now() + 50 * 60_000 });
  return data.signedUrl;
}

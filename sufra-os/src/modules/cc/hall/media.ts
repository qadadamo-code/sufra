/** صور وفيديوهات شاشة الاستدعاء (Saqr 2026-11-30): رفع من الجهاز على bucket "hall-media" (0074). */
import type { Repo } from "@/data/repo";
import { uuid } from "@/lib/id";

export const isVideo = (url: string) => /^data:video\//.test(url) || /\.(mp4|webm|mov)(\?|#|$)/i.test(url);
export const MAX_MB = 50;

type Client = { storage: { from(b: string): { upload(p: string, f: Blob, o: object): Promise<{ error: unknown }>; getPublicUrl(p: string): { data: { publicUrl: string } }; remove(p: string[]): Promise<unknown> } } };
const clientOf = (repo: Repo) => (repo.kind === "local" ? null : ((repo as unknown as { client?: Client }).client ?? null));

const extOf = (f: File) => {
  const m = /\.([a-z0-9]{2,5})$/i.exec(f.name);
  if (m) return m[1].toLowerCase().replace("jpeg", "jpg").replace("qt", "mov");
  return f.type.startsWith("video/") ? (f.type.includes("webm") ? "webm" : f.type.includes("quicktime") ? "mov" : "mp4") : f.type.includes("png") ? "png" : f.type.includes("webp") ? "webp" : "jpg";
};

/** uploads one photo or video; returns its link, or an error message in Arabic */
export async function uploadHallMedia(repo: Repo, restaurantId: string, file: File): Promise<{ url: string } | { error: string }> {
  if (!/^(image|video)\//.test(file.type)) return { error: "الملف لازم يكون صورة أو فيديو" };
  if (file.size > MAX_MB * 1024 * 1024) return { error: `الملف أكبر من ${MAX_MB} ميجا` };
  const c = clientOf(repo);
  if (!c) {
    // نسخة التجربة على الجهاز: الملف بيتحفظ جوه الإعدادات، فلازم يكون صغير
    if (file.size > 3 * 1024 * 1024) return { error: "في نسخة التجربة الملف لازم يكون أقل من 3 ميجا" };
    const url = await new Promise<string>((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(file); });
    return { url };
  }
  const path = `${restaurantId}/${uuid()}.${extOf(file)}`;
  const { error } = await c.storage.from("hall-media").upload(path, file, { contentType: file.type, upsert: false });
  if (error) return { error: "الرفع ما نجحش، جرب تاني" };
  return { url: c.storage.from("hall-media").getPublicUrl(path).data.publicUrl };
}

/** removes an uploaded file (links from elsewhere are left alone) */
export async function removeHallMedia(repo: Repo, url: string): Promise<void> {
  const c = clientOf(repo);
  const m = /\/storage\/v1\/object\/public\/hall-media\/(.+)$/.exec(url);
  if (c && m) await c.storage.from("hall-media").remove([decodeURIComponent(m[1])]).catch(() => undefined);
}

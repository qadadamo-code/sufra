/**
 * Partner documents — upload to and view from the PRIVATE bucket `partner-docs` through /api/partners (signed URLs only).
 * Spec: docs/spec/partners-trust.md (data & storage). When the server says 501 ("needs owner setup: …") or there is no
 * server (local demo), the file is kept as a local stub path so the whole flow still works; nothing is ever public.
 */
import type { DocSlot, PartnerApplication, PartnerDocument } from "@/data/partnerTypes";
import { uuid } from "@/lib/id";

export const MAX_DOC_BYTES = 8 * 1024 * 1024;
export const DOC_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";
const EXT_OF: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

export type StorageMode = { mode: "cloud"; bucket: string } | { mode: "local"; reason: string };

const base = () => ((import.meta.env.VITE_API_BASE as string | undefined) ?? "").replace(/\/+$/, "");

type TokenSource = { client?: { auth?: { getSession(): Promise<{ data: { session: { access_token: string } | null } }> } } } | null | undefined;
async function tokenOf(repo: unknown): Promise<string | null> {
  try {
    const c = (repo as TokenSource)?.client;
    return c?.auth ? ((await c.auth.getSession()).data.session?.access_token ?? null) : null;
  } catch {
    return null;
  }
}

export interface ServerInfo {
  configured: boolean;
  bucket: string | null;
  /** the owner set SMS_PROVIDER_KEY (and the Supabase phone provider): partners sign in with an SMS code */
  phoneOtp: boolean;
}
let info: Promise<ServerInfo> | null = null;
/** what /api/partners can do here (GET never returns secrets); no server → nothing configured */
export function serverInfo(): Promise<ServerInfo> {
  info ??= (async (): Promise<ServerInfo> => {
    try {
      const r = await fetch(`${base()}/api/partners`, { method: "GET" });
      if (!r.ok) return { configured: false, bucket: null, phoneOtp: false };
      const j = (await r.json()) as { configured?: boolean; bucket?: string; phoneOtp?: boolean };
      return { configured: !!j.configured && !!j.bucket, bucket: j.bucket ?? null, phoneOtp: !!j.phoneOtp };
    } catch {
      return { configured: false, bucket: null, phoneOtp: false };
    }
  })();
  return info;
}

/** is the private bucket wired? */
export async function storageMode(): Promise<StorageMode> {
  const i = await serverInfo();
  return i.configured && i.bucket ? { mode: "cloud", bucket: i.bucket } : { mode: "local", reason: "needs owner setup: SUPABASE_SERVICE_ROLE_KEY" };
}

export function fileProblem(f: { size: number; type: string }): string | null {
  if (!EXT_OF[f.type]) return "type";
  if (f.size > MAX_DOC_BYTES) return "size";
  if (f.size === 0) return "empty";
  return null;
}

/**
 * Upload one file for an application/partner (orgId = application id or partner id). Returns the document record
 * (without history/status/note — the service adds them). Local mode returns a `local/…` stub path.
 */
export async function uploadDoc(x: { orgId: string; slot: DocSlot; file: File; resumeCode?: string; repo?: unknown; issuedAt?: string | null; expiresAt?: string | null }): Promise<Omit<PartnerDocument, "history" | "status" | "note">> {
  const problem = fileProblem(x.file);
  if (problem) throw new Error(problem);
  const ext = EXT_OF[x.file.type];
  const meta = { slot: x.slot, fileName: x.file.name.slice(0, 120), mime: x.file.type, size: x.file.size, uploadedAt: new Date().toISOString(), issuedAt: x.issuedAt ?? null, expiresAt: x.expiresAt ?? null };
  const m = await storageMode();
  if (m.mode === "local") return { ...meta, path: `local/${x.orgId}/${x.slot}/${uuid()}.${ext}` };
  const token = await tokenOf(x.repo);
  const r = await fetch(`${base()}/api/partners`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ action: "sign-upload", orgId: x.orgId, slot: x.slot, ext, resumeCode: x.resumeCode }),
  });
  if (!r.ok) throw new Error(r.status === 403 ? "forbidden" : "upload");
  const s = (await r.json()) as { path: string; url: string | null; token: string | null };
  if (!s.url) throw new Error("upload");
  const put = await fetch(s.url, { method: "PUT", headers: { "content-type": x.file.type, "x-upsert": "false" }, body: x.file });
  if (!put.ok) throw new Error("upload");
  return { ...meta, path: s.path };
}

/* ───────── dispute evidence: same private bucket, <disputeId>/evidence/<uuid>.<ext>, parties + platform only ───────── */

export const MAX_EVIDENCE_BYTES = 8 * 1024 * 1024;
export const EVIDENCE_ACCEPT = DOC_ACCEPT;
export const evidenceKind = (mime: string): "photo" | "document" => (mime.startsWith("image/") ? "photo" : "document");

/**
 * Upload one evidence file for a dispute. The server checks the caller is a party (or the platform), the type and the
 * size, and writes an audit row. Local demo: a `local/…` stub path.
 */
export async function uploadEvidence(x: { disputeId: string; file: File; repo?: unknown }): Promise<{ path: string; kind: "photo" | "document"; fileName: string }> {
  const problem = fileProblem(x.file);
  if (problem) throw new Error(problem);
  const ext = EXT_OF[x.file.type];
  const kind = evidenceKind(x.file.type);
  const fileName = x.file.name.slice(0, 120);
  const m = await storageMode();
  if (m.mode === "local") return { path: `local/${x.disputeId}/evidence/${uuid()}.${ext}`, kind, fileName };
  const token = await tokenOf(x.repo);
  if (!token) throw new Error("forbidden");
  const r = await fetch(`${base()}/api/partners`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: "sign-evidence", disputeId: x.disputeId, ext, mime: x.file.type, size: x.file.size }),
  });
  if (!r.ok) throw new Error(r.status === 403 ? "forbidden" : r.status === 413 ? "size" : r.status === 415 ? "type" : "upload");
  const s = (await r.json()) as { path: string; url: string | null };
  if (!s.url) throw new Error("upload");
  const put = await fetch(s.url, { method: "PUT", headers: { "content-type": x.file.type, "x-upsert": "false" }, body: x.file });
  if (!put.ok) throw new Error("upload");
  return { path: s.path, kind, fileName };
}

/** a 5-minute signed URL to view a document (platform admin or the owning partner); null for local stubs */
export async function viewUrl(path: string, repo?: unknown): Promise<string | null> {
  if (path.startsWith("local/") || path.startsWith("demo/")) return null;
  const token = await tokenOf(repo);
  if (!token) return null;
  const r = await fetch(`${base()}/api/partners`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ action: "sign-download", path }) });
  if (!r.ok) return null;
  return ((await r.json()) as { url: string | null }).url;
}

/** mirror a public application to the server (best effort; local store stays the source in demo mode) */
export async function mirrorApplication(application: unknown): Promise<boolean> {
  const m = await storageMode();
  if (m.mode === "local") return false;
  try {
    const r = await fetch(`${base()}/api/partners`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "apply", application }) });
    return r.ok;
  } catch {
    return false;
  }
}

export type ResumeError = "phone" | "not_found" | "slow_down" | "setup" | "offline";
/**
 * /join resume on another device (cloud): the resume code + the Supabase session of the applicant's phone (signed in with
 * an SMS code just before). The server checks the code, that the phone matches the application, and rate-limits.
 */
export async function resumeFromServer(code: string, repo: unknown): Promise<{ ok: true; application: PartnerApplication } | { ok: false; error: ResumeError }> {
  const token = await tokenOf(repo);
  if (!token) return { ok: false, error: "phone" };
  try {
    const r = await fetch(`${base()}/api/partners`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ action: "resume", code: code.trim().toUpperCase() }) });
    if (r.ok) return { ok: true, application: ((await r.json()) as { application: PartnerApplication }).application };
    return { ok: false, error: r.status === 401 ? "phone" : r.status === 429 ? "slow_down" : r.status === 501 ? "setup" : "not_found" };
  } catch {
    return { ok: false, error: "offline" };
  }
}

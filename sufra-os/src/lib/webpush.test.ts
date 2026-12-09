import { describe, expect, it } from "vitest";
import { b64u, buildPush, encryptPayload, makeVapidKeys, unb64u } from "./webpush";

const enc = new TextEncoder();
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bits: number) {
  const k = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource }, k, bits));
}

describe("web push", () => {
  it("encrypts a payload the receiving browser can decrypt (RFC 8291)", async () => {
    const ua = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey));
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const body = await encryptPayload({ keys: { p256dh: b64u(uaPublic), auth: b64u(auth) } }, '{"title":"طلبك جاهز"}');
    const salt = body.slice(0, 16);
    const idlen = body[20];
    const asPublic = body.slice(21, 21 + idlen);
    const ct = body.slice(21 + idlen);
    const as = await crypto.subtle.importKey("raw", asPublic as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: as }, ua.privateKey, 256));
    const info = new Uint8Array([...enc.encode("WebPush: info\0"), ...uaPublic, ...asPublic]);
    const ikm = await hkdf(auth, shared, info, 256);
    const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 128);
    const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 96);
    const key = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, ["decrypt"]);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce as BufferSource }, key, ct as BufferSource));
    expect(plain[plain.length - 1]).toBe(2);
    expect(JSON.parse(new TextDecoder().decode(plain.slice(0, -1)))).toEqual({ title: "طلبك جاهز" });
  });
  it("signs a VAPID token that verifies with the public key", async () => {
    const keys = await makeVapidKeys();
    const ua = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const p256dh = b64u(await crypto.subtle.exportKey("raw", ua.publicKey));
    const req = await buildPush({ endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh, auth: b64u(new Uint8Array(16)) } }, { a: 1 }, keys, "https://example.com");
    const m = req.headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/)!;
    const [h, p, s] = m[1].split(".");
    expect(JSON.parse(new TextDecoder().decode(unb64u(p))).aud).toBe("https://fcm.googleapis.com");
    const pub = await crypto.subtle.importKey("raw", unb64u(m[2]) as BufferSource, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, unb64u(s) as BufferSource, enc.encode(`${h}.${p}`))).toBe(true);
    expect(unb64u(keys.publicKey).length).toBe(65);
  });
});

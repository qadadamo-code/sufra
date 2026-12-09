/**
 * صوت مباشر زي اللاسلكي (Saqr 2026-12-03): while the button is held the voice streams to the listeners in small
 * pieces (8 kHz, μ-law, one packet about every 160 ms, through the same Realtime channel as "on air"), so they hear it
 * as it is spoken. The full clip is still stored when the button is released, for the chat history; a listener who
 * heard it live does not hear it again. No extra service or cost.
 */

export const LIVE_RATE = 8000;
const PACKET = 1280; // samples per packet = 160 ms

export interface LivePacket {
  /** the clip id this voice will be stored under */
  sid: string;
  who: string;
  channel: string;
  seq: number;
  /** base64 μ-law bytes; empty on the last packet */
  d: string;
  end?: boolean;
}

/* ── μ-law (G.711) ── */
function encodeSample(f: number): number {
  let s = Math.max(-1, Math.min(1, f)) * 32767;
  const sign = s < 0 ? 0x80 : 0;
  if (sign) s = -s;
  s = Math.min(s + 132, 32635);
  let exp = 7;
  for (let mask = 0x4000; (s & mask) === 0 && exp > 0; mask >>= 1) exp--;
  const man = (s >> (exp + 3)) & 0x0f;
  return ~(sign | (exp << 4) | man) & 0xff;
}
function decodeSample(u: number): number {
  u = ~u & 0xff;
  const sign = u & 0x80;
  const exp = (u >> 4) & 0x07;
  const man = u & 0x0f;
  const s = (((man << 3) + 132) << exp) - 132;
  return (sign ? -s : s) / 32768;
}
export const muEncode = (f: Float32Array) => Uint8Array.from(f, encodeSample);
export const muDecode = (b: Uint8Array) => Float32Array.from(b, decodeSample);

const toB64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
};
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** downsamples the mic (44.1/48 kHz) to 8 kHz and emits one packet per 160 ms */
export class LiveEncoder {
  private pos = 0;
  private acc = 0;
  private n = 0;
  private out = new Float32Array(PACKET);
  private fill = 0;
  private seq = 0;
  constructor(
    private inRate: number,
    private sid: string,
    private who: string,
    private channel: string,
    private send: (p: LivePacket) => void,
  ) {}
  push(input: Float32Array) {
    const step = this.inRate / LIVE_RATE;
    for (let i = 0; i < input.length; i++) {
      this.acc += input[i];
      this.n++;
      this.pos += 1;
      if (this.pos >= step) {
        this.pos -= step;
        this.out[this.fill++] = this.acc / this.n;
        this.acc = 0;
        this.n = 0;
        if (this.fill === PACKET) this.flush();
      }
    }
  }
  private flush() {
    if (!this.fill) return;
    this.send({ sid: this.sid, who: this.who, channel: this.channel, seq: this.seq++, d: toB64(muEncode(this.out.subarray(0, this.fill))) });
    this.fill = 0;
  }
  end() {
    this.flush();
    this.send({ sid: this.sid, who: this.who, channel: this.channel, seq: this.seq++, d: "", end: true });
  }
}

/** plays incoming packets back to back with a small buffer against network jitter */
export class LivePlayer {
  private ctx: AudioContext | null = null;
  private next = new Map<string, number>();
  private last = new Map<string, number>();
  private sources = new Set<AudioBufferSourceNode>();

  /** must run inside a tap once (browsers block sound until then) */
  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
      }
      void this.ctx.resume().catch(() => undefined);
    } catch {
      /* no audio */
    }
  }
  get ready() {
    return !!this.ctx && this.ctx.state === "running";
  }

  /** false when it can't play (no tap yet) */
  play(p: LivePacket): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    if (ctx.state !== "running") void ctx.resume().catch(() => undefined);
    this.last.set(p.sid, Date.now());
    if (p.end || !p.d) {
      this.next.delete(p.sid);
      return true;
    }
    const pcm = muDecode(fromB64(p.d));
    const buf = ctx.createBuffer(1, pcm.length, LIVE_RATE);
    buf.getChannelData(0).set(pcm);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const now = ctx.currentTime;
    let at = this.next.get(p.sid) ?? now + 0.3;
    if (at < now + 0.02) at = now + 0.15; // fell behind: small gap, then carry on
    src.start(at);
    this.next.set(p.sid, at + buf.duration);
    this.sources.add(src);
    src.onended = () => this.sources.delete(src);
    return ctx.state === "running";
  }
  /** is someone's voice still coming in (or queued) */
  busy() {
    const ctx = this.ctx;
    if (!ctx) return false;
    for (const t of this.next.values()) if (t > ctx.currentTime) return true;
    return false;
  }
  stop() {
    this.sources.forEach((s) => {
      try {
        s.stop();
      } catch {
        /* ended */
      }
    });
    this.sources.clear();
    this.next.clear();
  }
}

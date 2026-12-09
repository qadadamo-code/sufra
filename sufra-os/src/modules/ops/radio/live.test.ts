import { describe, expect, it } from "vitest";
import { LiveEncoder, muDecode, muEncode, type LivePacket } from "./live";

describe("live voice", () => {
  it("μ-law round trip stays close", () => {
    const f = Float32Array.from({ length: 200 }, (_, i) => Math.sin(i / 7) * 0.8);
    const back = muDecode(muEncode(f));
    for (let i = 0; i < f.length; i++) expect(Math.abs(back[i] - f[i])).toBeLessThan(0.03);
  });
  it("48 kHz in → 160 ms packets at 8 kHz, then an end packet", () => {
    const out: LivePacket[] = [];
    const e = new LiveEncoder(48000, "s1", "me", "dm:a:b", (p) => out.push(p));
    e.push(new Float32Array(48000)); // 1 s
    e.end();
    expect(out.length).toBe(Math.ceil(8000 / 1280) + 1);
    expect(out.at(-1)?.end).toBe(true);
    expect(out.map((p) => p.seq)).toEqual(out.map((_, i) => i));
    expect(atob(out[0].d).length).toBe(1280);
  });
});

import { describe, expect, it } from "vitest";
import { conversationSettingsOf, DEFAULT_VOICE, dialectFor, mergeShape, suggestDialect, voiceSettingsOf } from "./settings";

describe("voice & conversation settings", () => {
  it("defaults: Egyptian, browser engines, no audio stored, both numbers", () => {
    const v = voiceSettingsOf(null);
    expect(v.dialect).toBe("eg");
    expect(v.ttsProvider).toBe("browser");
    expect(v.chat.storeAudio).toBe(false);
    expect(conversationSettingsOf(undefined).numberMode).toBe("both");
  });
  it("merges partial rows, clamps, rejects bad values", () => {
    const v = voiceSettingsOf({ voice: { dialect: "xx", rate: 9, chat: { mode: "hands_free", maxListenSec: 1 }, staff: { dictationRequireReview: false }, dialectByBranch: { b1: "gulf", b2: "zz" } } });
    expect(v.dialect).toBe("eg");
    expect(v.rate).toBe(2);
    expect(v.chat.mode).toBe("hands_free");
    expect(v.chat.maxListenSec).toBe(5);
    expect(v.chat.bargeIn).toBe(true);
    expect(v.staff.dictationRequireReview).toBe(true);
    expect(dialectFor(v, "b1")).toBe("gulf");
    expect(dialectFor(v, "b2")).toBe("eg");
    const c = conversationSettingsOf({ conversations: { numberMode: "own", routing: "bogus", sla: { firstResponseMin: 0 } } });
    expect(c.numberMode).toBe("own");
    expect(c.routing).toBe("least_busy");
    expect(c.sla.firstResponseMin).toBe(1);
    expect(c.quickReplies.length).toBeGreaterThan(0);
  });
  it("keeps types of the base and suggests a dialect", () => {
    expect(mergeShape(DEFAULT_VOICE, { rate: "fast" }).rate).toBe(1);
    expect(suggestDialect("SA")).toBe("gulf");
    expect(suggestDialect("EG")).toBe("eg");
  });
});

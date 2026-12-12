import { describe, expect, it } from "vitest";
import { dialogReducer, initialDialog, isEcho, voiceMayConfirm } from "./dialog";

const s0 = initialDialog({ mode: "push_to_talk", bargeIn: true, confirmBy: "voice_or_tap" });

describe("voice dialog state machine", () => {
  it("push-to-talk: listen → think → speak → idle", () => {
    let s = dialogReducer(s0, { type: "PRESS" });
    expect(s.phase).toBe("listening");
    s = dialogReducer(s, { type: "INTERIM", text: "عايز" });
    expect(s.interim).toBe("عايز");
    s = dialogReducer(s, { type: "HEARD", text: "عايز كشري", intent: { kind: "add_item", lines: [] }, at: 1 });
    expect(s.phase).toBe("thinking");
    expect(s.stats.intents.add_item).toBe(1);
    s = dialogReducer(s, { type: "REPLY", text: "أأكد؟", at: 2, pending: { intent: { kind: "add_item", lines: [] }, prompt: "أأكد؟", since: 2 } });
    expect(s.phase).toBe("speaking");
    expect(s.pending).not.toBeNull();
    s = dialogReducer(s, { type: "SPOKEN" });
    expect(s.phase).toBe("idle");
    expect(s.turns.map((t) => t.role)).toEqual(["user", "assistant"]);
  });
  it("hands-free goes back to listening; barge-in only when allowed", () => {
    let s = { ...s0, mode: "hands_free" as const, phase: "speaking" as const };
    expect(dialogReducer(s, { type: "SPOKEN" }).phase).toBe("listening");
    s = { ...s, bargeIn: true };
    const b = dialogReducer(s, { type: "BARGE_IN" });
    expect(b.phase).toBe("listening");
    expect(b.stats.bargeIns).toBe(1);
    expect(dialogReducer({ ...s, bargeIn: false }, { type: "BARGE_IN" }).phase).toBe("speaking");
  });
  it("confirm / decline / timeout clear the pending change", () => {
    const p = { ...s0, pending: { intent: { kind: "request_bill" as const }, prompt: "?", since: 1000 } };
    expect(dialogReducer(p, { type: "CONFIRM", at: 2 }).stats.confirmed).toBe(1);
    expect(dialogReducer(p, { type: "DECLINE", at: 2 }).pending).toBeNull();
    expect(dialogReducer(p, { type: "TIMEOUT", now: 5000 }).pending).not.toBeNull();
    expect(dialogReducer(p, { type: "TIMEOUT", now: 30_000 }).pending).toBeNull();
    expect(voiceMayConfirm(p)).toBe(true);
    expect(voiceMayConfirm({ ...p, confirmBy: "tap_only" })).toBe(false);
  });
  it("errors, stop, mode switch and echo guard", () => {
    expect(dialogReducer(s0, { type: "ERROR", message: "no mic" }).phase).toBe("error");
    expect(dialogReducer({ ...s0, phase: "listening" }, { type: "STOP" }).phase).toBe("idle");
    expect(dialogReducer({ ...s0, phase: "listening" }, { type: "SET_MODE", mode: "push_to_talk" }).phase).toBe("idle");
    expect(dialogReducer({ ...s0, phase: "listening" }, { type: "RELEASE" }).phase).toBe("idle");
    expect(isEcho(1100, 1000)).toBe(true);
    expect(isEcho(1500, 1000)).toBe(false);
    expect(isEcho(1500, null)).toBe(false);
  });
});

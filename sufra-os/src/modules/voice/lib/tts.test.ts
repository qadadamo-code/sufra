import { describe, expect, it } from "vitest";
import { ariaForItem, chunkForSpeech, orderReadback, pickVoice, scoreVoice, speakableCategory, speakableItem, speechText, ttsCacheKey } from "./tts";
import { MENU } from "./testMenu";

const VOICES = [
  { name: "Google US English", lang: "en-US" },
  { name: "Microsoft Hoda - Arabic (Egypt)", lang: "ar-EG", localService: true },
  { name: "Microsoft Naayf - Arabic (Saudi)", lang: "ar-SA" },
  { name: "Maged", lang: "ar-SA", localService: true },
  { name: "Google العربية", lang: "ar-XA" },
];

describe("voice selection", () => {
  it("prefers the dialect's locale, then good names", () => {
    expect(pickVoice(VOICES, "eg")?.lang).toBe("ar-EG");
    expect(pickVoice(VOICES, "gulf")?.lang).toBe("ar-SA");
    expect(pickVoice(VOICES, "en")?.name).toBe("Google US English");
  });
  it("respects gender wish and an explicit voice name", () => {
    expect(pickVoice(VOICES, "gulf", "male")?.name).toMatch(/Naayf|Maged/);
    expect(pickVoice(VOICES, "eg", "auto", "Maged")?.name).toBe("Maged");
  });
  it("never picks a voice of another language", () => {
    expect(scoreVoice({ name: "Thomas", lang: "fr-FR" }, "eg")).toBe(0);
    expect(pickVoice([{ name: "Thomas", lang: "fr-FR" }], "eg")).toBeNull();
  });
});

describe("what is said", () => {
  it("cleans emojis, links and markdown", () => {
    expect(speechText("أهلًا 👋 **كشري** https://x.y")).toBe("أهلًا كشري");
    expect(speechText("a".repeat(50) + ". " + "b".repeat(50), 60)).toBe("a".repeat(50) + ".");
  });
  it("chunks long text at sentence boundaries", () => {
    const parts = chunkForSpeech(Array.from({ length: 12 }, (_, i) => `جملة رقم ${i} فيها كلام كتير شوية علشان نطوّلها`).join(". "), 120);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.every((p) => p.length <= 120)).toBe(true);
  });
  it("speaks an item with price words, description, allergens and sold-out state", () => {
    const k = MENU.items.find((i) => i.id === "i-basbousa")!;
    const s = speakableItem(k, "EGP", { dialect: "eg" });
    expect(s).toContain("بسبوسة بالمكسرات");
    expect(s).toContain("ستين جنيه");
    expect(s).toMatch(/مكسرات/);
    const f = speakableItem(MENU.items.find((i) => i.id === "i-fattah")!, "EGP", { dialect: "eg", readDescriptions: false });
    expect(f).toContain("خلصان");
    expect(speakableItem(k, "EGP", { dialect: "en", readAllergens: false })).toBe("Basbousa with nuts. sixty pounds. Semolina cake with nuts.");
  });
  it("speaks a category (available items only)", () => {
    const s = speakableCategory(MENU, "c-main", { dialect: "eg" });
    expect(s).toContain("أطباق رئيسية");
    expect(s).not.toContain("فتة باللحمة");
  });
  it("reads the whole order back with the total", () => {
    const s = orderReadback([{ itemId: "i-koshary", qty: 2, modifierIds: ["m-large"] }, { itemId: "i-pepsi", qty: 1 }], MENU, "eg");
    expect(s).toContain("اتنين كشري مع كبير");
    expect(s).toContain("المجموع ميتين وخمستاشر جنيه");
    expect(s).toContain("أأكد الطلب");
    expect(orderReadback([], MENU, "eg")).toBe("");
  });
  it("screen-reader labels and cache keys", () => {
    expect(ariaForItem(MENU.items[3], "EGP", "ar")).toContain("خلصان");
    const a = ttsCacheKey({ itemId: "i-koshary", dialect: "eg", text: "كشري" });
    const b = ttsCacheKey({ itemId: "i-koshary", dialect: "eg", text: "كشري جديد" });
    expect(a).not.toBe(b);
    expect(a.startsWith("i-koshary.ar.eg.default.")).toBe(true);
  });
});

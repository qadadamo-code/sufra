import { describe, expect, it } from "vitest";
import { amountWords, firstNumber, numberToken, numberWords, qtyWords } from "./numbers";

describe("spoken numbers", () => {
  it("reads digits in both scripts and dialect words", () => {
    expect(numberToken("٣")).toBe(3);
    expect(numberToken("12")).toBe(12);
    expect(numberToken("اتنين")).toBe(2);
    expect(numberToken("تلاتة")).toBe(3);
    expect(numberToken("ثلاثة")).toBe(3);
    expect(numberToken("two")).toBe(2);
    expect(numberToken("دستة")).toBe(12);
    expect(numberToken("كشري")).toBeNull();
  });
  it("finds the first quantity, including compound twenties", () => {
    expect(firstNumber("عايز اتنين كشري")).toBe(2);
    expect(firstNumber("كشري ٣")).toBe(3);
    expect(firstNumber("واحد وعشرين بيبسي")).toBe(21);
    expect(firstNumber("كشري كبير")).toBeNull();
  });
  it("says amounts in Egyptian, MSA and English", () => {
    expect(numberWords(320, "eg")).toBe("تلتمية و عشرين".replace(" و ", " و"));
    expect(numberWords(75, "eg")).toBe("خمسة وسبعين");
    expect(numberWords(200, "msa")).toBe("مئتان");
    expect(numberWords(1500, "eg")).toBe("ألف وخمسمية");
    expect(numberWords(3000, "eg")).toBe("تلاتة آلاف");
    expect(numberWords(115, "en")).toBe("one hundred and fifteen");
    expect(amountWords(12.5, "eg")).toBe("اتناشر ونص");
    expect(amountWords(0, "en")).toBe("zero");
  });
  it("quantity words", () => {
    expect(qtyWords(2, "eg")).toBe("اتنين");
    expect(qtyWords(3, "en")).toBe("three");
    expect(qtyWords(1, "msa")).toBe("واحدًا من");
  });
});

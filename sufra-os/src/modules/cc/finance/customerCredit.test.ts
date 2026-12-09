import { describe, expect, it } from "vitest";
import { creditProblem } from "./customerCredit";

describe("آجل الزبائن", () => {
  it("only a credit customer, within his limit", () => {
    expect(creditProblem({ creditOn: false, creditLimit: null }, 0, 100)).toContain("مش متفعل");
    expect(creditProblem({ creditOn: true, creditLimit: null }, 1_000_000, 100)).toBe("");
    expect(creditProblem({ creditOn: true, creditLimit: 500 }, 400, 100)).toBe("");
    expect(creditProblem({ creditOn: true, creditLimit: 500 }, 401, 100)).toContain("حد الآجل");
  });
});

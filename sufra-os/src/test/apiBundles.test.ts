import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

// api/_dist/*.cjs are committed CommonJS bundles of api/_lib (Vercel loads Node functions as CommonJS).
// If this fails, run: node scripts/bundle-api.mjs
describe("api bundles", () => {
  it("are up to date with api/_lib and the sufra-os code they include", () => {
    const root = path.resolve(__dirname, "../../..");
    expect(() => execFileSync("node", [path.join(root, "scripts/bundle-api.mjs"), "--check"], { cwd: root, stdio: "pipe" })).not.toThrow();
  }, 60_000);
});

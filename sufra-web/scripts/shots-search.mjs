#!/usr/bin/env node
/**
 * Marketplace search & filter screenshots (intent bar, quick chips, empty state with relax suggestions,
 * place page booking CTA) at 390 and 1440, light/dark, AR/EN.
 *   npm run build && npx vite preview --port 4317 &
 *   CHROME=… node scripts/shots-search.mjs http://127.0.0.1:4317/ ./shots/search
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const BASE = process.argv[2] || "http://127.0.0.1:4317/";
const OUT = process.argv[3] || "shots/search";
const CHROME = process.env.CHROME || "/opt/pw-browsers/chromium_headless_shell-1194/chrome-linux/headless_shell";
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });

const SHOTS = [
  ["search-intent", "#/explore?q=" + encodeURIComponent("كافيه فيه واي فاي مفتوح دلوقتي")],
  ["search-filters", "#/explore?veg=1&real=1"],
  ["search-empty", "#/explore?q=" + encodeURIComponent("زززز مطعم غير موجود")],
  ["place-phone", "#/r/alfi-bek-restaurant"],
];

for (const width of [390, 1440]) for (const theme of ["light", "dark"]) for (const lang of ["ar", "en"]) {
  const mobile = width < 600;
  const ctx = await browser.newContext({ viewport: { width, height: mobile ? 844 : 900 }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, colorScheme: theme, reducedMotion: "reduce" });
  await ctx.addInitScript(([t, l]) => { try { localStorage.setItem("sufra.theme", t); localStorage.setItem("sufra.lang", l); } catch {} }, [theme, lang]);
  const page = await ctx.newPage();
  for (const [name, hash] of SHOTS) {
    const id = `${name}-${width}-${theme}-${lang}`;
    try {
      await page.goto(BASE + hash, { waitUntil: "networkidle" });
      await page.waitForTimeout(700);
      if (name.startsWith("place")) {
        // dismiss any toast, then bring the booking CTA into view
        await page.locator('[role="status"] button, [role="alert"] button').first().click({ timeout: 800 }).catch(() => {});
        await page.locator('a[href^="tel:"]').first().scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
        await page.evaluate(() => window.scrollBy(0, 120));
        await page.waitForTimeout(300);
      }
      await page.screenshot({ path: `${OUT}/${id}.png` });
      console.log("✓", id);
    } catch (e) {
      console.log("✗", id, String(e).slice(0, 120));
      await page.screenshot({ path: `${OUT}/error-${id}.png` }).catch(() => {});
    }
  }
  await ctx.close();
}
await browser.close();

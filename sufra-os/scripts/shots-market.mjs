#!/usr/bin/env node
/**
 * السوق screenshots at 1440 / 1024 / 390, light and dark, Arabic: restaurant search, cart, RFQ compose, bid matrix &
 * award, supplier RFQ inbox & bid composer, supplier catalogue, order lifecycle, invoice & receipt.
 *   npm run build && npx vite preview --port 4319 &
 *   node scripts/shots-market.mjs http://127.0.0.1:4319/app/ ./shots-market
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const BASE = process.argv[2] || "http://127.0.0.1:4319/app/";
const OUT = process.argv[3] || "shots-market";
const CHROME = process.env.CHROME || "/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell";
const WIDTHS = (process.env.WIDTHS || "1440,1024,390").split(",").map(Number);
const THEMES = (process.env.THEMES || "light,dark").split(",");
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
const errors = [];

async function ctxFor(width, theme) {
  const mobile = width < 600;
  const ctx = await browser.newContext({ viewport: { width, height: mobile ? 844 : 900 }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, colorScheme: theme, reducedMotion: "reduce" });
  await ctx.addInitScript((t) => {
    try {
      localStorage.setItem("sufra-os.theme", t);
      localStorage.setItem("sufra-os.lang", "ar");
    } catch {}
  }, theme);
  return ctx;
}
const step = async (label, fn) => {
  try {
    await fn();
  } catch (e) {
    errors.push(`${label}: ${String(e).split("\n")[0]}`);
  }
};
async function shot(page, name) {
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log("✓", name);
}
const closeDialogs = async (page) => {
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(250);
};
async function staffLogin(page, pin) {
  await page.goto(BASE + "login/pin", { waitUntil: "networkidle" });
  await page.getByText(/PIN/).first().waitFor();
  await page.waitForTimeout(1000);
  for (const d of pin) await page.keyboard.press(d);
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 10000 });
  await page.waitForTimeout(500);
}
/** other modules' pop-ups (e.g. purchase requests waiting) */
async function dismiss(page) {
  await page.waitForTimeout(500);
  const later = page.getByRole("button", { name: "لاحقاً" });
  if (await later.count()) await later.first().click().catch(() => {});
  await page.waitForTimeout(200);
}
const go = async (page, path) => {
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  await dismiss(page);
};
const rows = (page) => page.locator("main button.rounded-2xl.text-start");

for (const width of WIDTHS) {
  for (const theme of THEMES) {
    const tag = `${width}-${theme}`;
    const ctx = await ctxFor(width, theme);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${tag} pageerror: ${e.message}`));

    await step(`${tag} login`, () => staffLogin(page, "1000"));
    await step(`${tag} search`, async () => {
      await go(page, "market");
      await page.locator("main input").first().fill("فراخ");
      await shot(page, `01-search-${tag}`);
    });
    await step(`${tag} cart`, async () => {
      await page.locator("main input").first().fill("");
      const adds = page.getByRole("button", { name: "أضف", exact: true });
      for (let i = 0; i < 3; i++) await adds.nth(i * 2).click().catch(() => {});
      await page.getByRole("button", { name: /السلة/ }).first().click();
      await shot(page, `02-cart-${tag}`);
      await closeDialogs(page);
    });
    await step(`${tag} rfq compose`, async () => {
      await go(page, "market/rfq");
      await page.getByRole("button", { name: "طلب عروض جديد" }).first().click();
      await shot(page, `03-rfq-compose-${tag}`);
      await closeDialogs(page);
    });
    await step(`${tag} bid matrix`, async () => {
      await go(page, "market/rfq");
      // the open RFQ with the most bidders makes the richest matrix
      const n = await rows(page).count();
      let best = -1, most = 0;
      for (let i = 0; i < n; i++) {
        await rows(page).nth(i).click();
        await page.waitForTimeout(400);
        const d = page.getByRole("dialog");
        if (await d.getByText("رسّي واعمل أوامر شراء").count()) {
          const bidders = await d.getByRole("button", { name: /عرض مضاد/ }).count();
          if (bidders > most) { most = bidders; best = i; }
        }
        await closeDialogs(page);
      }
      await rows(page).nth(Math.max(0, best)).click();
      await page.waitForTimeout(400);
      await shot(page, `04-bid-matrix-${tag}`);
      await step(`${tag} award`, async () => {
        await page.getByRole("dialog").getByRole("button", { name: "رسّي واعمل أوامر شراء" }).click({ timeout: 3000 });
        await shot(page, `05-award-${tag}`);
      });
      await closeDialogs(page);
    });
    await step(`${tag} orders`, async () => {
      await go(page, "market/orders");
      await shot(page, `06-orders-${tag}`);
      await page.getByRole("radio", { name: "الكل" }).or(page.getByRole("tab", { name: "الكل" })).or(page.getByRole("button", { name: "الكل", exact: true })).first().click().catch(() => {});
      await page.waitForTimeout(400);
      const n = Math.min(await rows(page).count(), 14);
      let found = false;
      for (let i = 0; i < n; i++) {
        await rows(page).nth(i).click();
        await page.waitForTimeout(400);
        if (await page.getByRole("dialog").getByRole("button", { name: "الإيصال" }).count()) { found = true; break; }
        await closeDialogs(page);
      }
      if (!found) await rows(page).first().click();
      await shot(page, `07-order-lifecycle-${tag}`);
      await step(`${tag} invoice`, async () => {
        await page.getByRole("dialog").getByRole("button", { name: "الفاتورة", exact: true }).click({ timeout: 3000 });
        await shot(page, `08-invoice-${tag}`);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
      });
      await step(`${tag} receipt`, async () => {
        await page.getByRole("dialog").getByRole("button", { name: "الإيصال", exact: true }).click({ timeout: 3000 });
        await shot(page, `09-receipt-${tag}`);
      });
      await closeDialogs(page);
    });

    // supplier side
    await step(`${tag} supplier login`, async () => {
      await page.goto(BASE + "supplier/login", { waitUntil: "networkidle" });
      await page.locator("input[type=email]").fill("wadi-elnil@suppliers.sufra.demo");
      await page.locator("input[type=password]").fill("1111");
      await page.keyboard.press("Enter");
      await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 10000 });
      await shot(page, `10-supplier-home-${tag}`);
    });
    await step(`${tag} supplier inbox`, async () => {
      await page.goto(BASE + "supplier/rfq", { waitUntil: "networkidle" });
      if (!(await rows(page).count())) await page.getByRole("radio", { name: "قدّمت عليه" }).or(page.getByRole("button", { name: "قدّمت عليه" })).first().click().catch(() => {});
      await page.waitForTimeout(300);
      await shot(page, `11-supplier-inbox-${tag}`);
      await rows(page).first().click();
      await shot(page, `12-bid-composer-${tag}`);
      await closeDialogs(page);
    });
    await step(`${tag} supplier catalogue`, async () => {
      await page.goto(BASE + "supplier/catalog", { waitUntil: "networkidle" });
      await shot(page, `13-supplier-catalog-${tag}`);
    });
    await step(`${tag} supplier orders`, async () => {
      await page.goto(BASE + "supplier/orders", { waitUntil: "networkidle" });
      await shot(page, `14-supplier-orders-${tag}`);
    });
    await step(`${tag} supplier money`, async () => {
      await page.goto(BASE + "supplier/account", { waitUntil: "networkidle" });
      await shot(page, `15-supplier-money-${tag}`);
    });
    await ctx.close();
  }
}
await browser.close();
if (errors.length) {
  console.log("issues:\n" + errors.join("\n"));
  process.exitCode = 1;
}

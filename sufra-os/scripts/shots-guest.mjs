#!/usr/bin/env node
/**
 * Guest experience screenshots (QR menu, item, cart, AI waiter chat with mocked replies, group order, booking,
 * guest settings) at 390 and 1440, light/dark, AR/EN.
 *   npm run build && npx vite preview --port 4318 &
 *   CHROME=… node scripts/shots-guest.mjs http://127.0.0.1:4318/app/ ./shots/guest
 * The AI endpoint is mocked (page.route) so no key is needed and replies are deterministic.
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const BASE = process.argv[2] || "http://127.0.0.1:4318/app/";
const OUT = process.argv[3] || "shots/guest";
const CHROME = process.env.CHROME || "/opt/pw-browsers/chromium_headless_shell-1194/chrome-linux/headless_shell";
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });

async function ctxFor(width, theme, lang) {
  const mobile = width < 600;
  const ctx = await browser.newContext({ viewport: { width, height: mobile ? 844 : 900 }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, colorScheme: theme, reducedMotion: "reduce" });
  await ctx.addInitScript(([t, l]) => {
    try {
      localStorage.setItem("sufra-os.theme", t);
      localStorage.setItem("sufra-os.lang", l);
    } catch {}
  }, [theme, lang]);
  // mocked smart waiter: picks the first two available dishes from the request's menu and proposes them
  await ctx.route("**/api/ai-waiter", async (route) => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: { ok: true, configured: true, model: "claude-opus-5-5" } });
    const body = JSON.parse(req.postData() || "{}");
    const items = (body.menu?.items || []).filter((i) => i.available);
    const main = items.find((i) => /grill|kofta|مشوي|كفتة/i.test(i.name.en + i.name.ar)) || items[0];
    const side = items.find((i) => /salad|سلط/i.test(i.name.en + i.name.ar)) || items[1];
    const ar = body.lang === "ar";
    return route.fulfill({
      json: {
        ok: true,
        source: "ai",
        reply: ar
          ? `لـ ٤ أفراد بميزانية ٨٠٠ جنيه أرشّحلكم ${main.name.ar} — الأكتر طلبًا عندنا، ومعاها ${side.name.ar} تفتح النفس. لو حد عنده حساسية قولّي وأنا أشيّك.`
          : `For 4 with 800 EGP I'd go for ${main.name.en} — our most ordered — with ${side.name.en} on the side. Tell me about any allergies and I'll check.`,
        itemIds: [main.id, side.id],
        suggestions: [
          { kind: "add", itemId: main.id, qty: 2, optionIds: [], note: "", reason: "" },
          { kind: "add", itemId: side.id, qty: 1, optionIds: [], note: "", reason: "" },
          ...(body.context?.mode === "table" ? [{ kind: "service", action: "call_waiter", reason: "" }] : []),
        ],
      },
    });
  });
  return ctx;
}

async function shot(page, name) {
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log("✓", name);
}

const T = (lang, ar, en) => (lang === "ar" ? ar : en);

for (const width of [390, 1440]) {
  for (const theme of ["light", "dark"]) {
    for (const lang of ["ar", "en"]) {
      const tag = `${width}-${theme}-${lang}`;
      const ctx = await ctxFor(width, theme, lang);
      const page = await ctx.newPage();
      try {
        // QR menu
        await page.goto(BASE + "r/sufra-zamalek/t/ZM05", { waitUntil: "networkidle" });
        await page.waitForSelector("input[type=search]");
        await page.mouse.wheel(0, 300);
        await shot(page, `qr-menu-${tag}`);
        // dietary filter
        await page.getByRole("button", { name: T(lang, "🌱 نباتي", "🌱 Veggie") }).first().click();
        await shot(page, `qr-filter-veg-${tag}`);
        await page.getByRole("button", { name: T(lang, "🌱 نباتي", "🌱 Veggie") }).first().click();
        // item sheet
        await page.locator("section[data-cat] button").first().click();
        await page.waitForTimeout(300);
        await shot(page, `qr-item-${tag}`);
        await page.getByRole("button", { name: T(lang, /أضف|ضيف/, /Add/) }).last().click().catch(() => {});
        await page.keyboard.press("Escape");
        // cart
        await page.getByRole("button", { name: T(lang, /السلة|طلبك|عرض/, /cart|View|order/i) }).first().click().catch(() => {});
        await page.waitForTimeout(300);
        await shot(page, `qr-cart-${tag}`);
        await page.keyboard.press("Escape");
        // AI waiter chat (mocked)
        await page.getByRole("button", { name: T(lang, "الجرسون الذكي", "Smart waiter") }).first().click();
        await page.waitForTimeout(500);
        await shot(page, `ai-chat-empty-${tag}`);
        await page.getByRole("button", { name: T(lang, "إحنا 4 ومعانا 800 جنيه", "We're 4 with 800 EGP") }).click();
        await page.waitForTimeout(700);
        await shot(page, `ai-chat-reply-${tag}`);
        await page.keyboard.press("Escape");
        // group order
        await page.getByRole("button", { name: T(lang, "ابدأ", "Start") }).first().click();
        await page.waitForTimeout(300);
        await page.getByRole("button", { name: T(lang, /طلب الترابيزة/, /Table order/) }).first().click();
        await page.waitForTimeout(400);
        await shot(page, `group-order-${tag}`);
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: T(lang, /طلب الترابيزة/, /Table order/) }).first().click();
        await page.getByRole("button", { name: T(lang, /اخرج من الطلب/, /Leave the group/) }).click();
        // booking
        await page.goto(BASE + "r/sufra-zamalek/book", { waitUntil: "networkidle" });
        await page.getByRole("button", { name: "6", exact: true }).first().click().catch(() => {});
        await page.waitForTimeout(400);
        await shot(page, `booking-${tag}`);
        const slot = page.locator("button[aria-pressed]:not([disabled]).num").filter({ hasText: /\d/ }).nth(12);
        if (await slot.count()) {
          await slot.click();
          await page.waitForTimeout(600);
          await shot(page, `booking-deposit-${tag}`);
        }
        // online ordering with the waiter
        await page.goto(BASE + "r/sufra-zamalek", { waitUntil: "networkidle" });
        await page.waitForTimeout(400);
        await shot(page, `online-${tag}`);
      } catch (e) {
        console.error("✗", tag, e.message.split("\n")[0]);
        await page.screenshot({ path: `${OUT}/error-${tag}.png` }).catch(() => {});
      }
      await ctx.close();
    }
  }
}
await browser.close();

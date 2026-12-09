import { expect, test, type Page } from "@playwright/test";

const MOCK = "http://127.0.0.1:54399";
const SIZES = [
  { name: "small phone", width: 360, height: 740, phone: true },
  { name: "phone", width: 390, height: 844, phone: true },
  { name: "tablet", width: 768, height: 1024, phone: true },     // the cart is still a bottom bar below 860px
  { name: "desktop", width: 1280, height: 800, phone: false },
];

test.beforeEach(async ({ request }) => { await request.post(`${MOCK}/__reset`); });

async function noSideScroll(page: Page, where: string) {
  const over = await page.evaluate(() => {
    const de = document.documentElement;
    const wide = [...document.querySelectorAll("body *")].filter(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right > de.clientWidth + 1 && !el.closest(".tablewrap, .cats, .cart, textarea");
    }).slice(0, 3).map(el => `${el.tagName}.${(el as HTMLElement).className}`);
    return { scroll: de.scrollWidth - de.clientWidth, wide };
  });
  expect(over.scroll, `${where}: page scrolls sideways (${over.wide.join(", ")})`).toBeLessThanOrEqual(0);
}

for (const size of SIZES) {
  test(`${size.name} ${size.width}px: no sideways scroll on any tab, cart works`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: size.phone });
    const page = await ctx.newPage();
    await page.goto("/");
    await page.locator("#askIn").fill("Front");
    await page.locator("#askOk").click();
    await page.locator("#askOk").click();                      // start the first session
    await expect(page.locator("#event")).toHaveText("Matcha @central ลำปาง");

    await noSideScroll(page, "order tab");
    const tile = page.locator(".item").filter({ has: page.locator("b", { hasText: /^Matcha Peach Yuzu Sparkling$/ }) });
    await tile.click();
    await noSideScroll(page, "item sheet");                    // sweetness + the four powders
    await page.locator('#upSeg button', { hasText: "Nishio Chowa" }).click();
    await noSideScroll(page, "item sheet with a powder note");
    await page.locator('#upSeg button', { hasText: "Uji" }).click();
    await page.locator("#add").click();

    if (size.phone) {
      await expect(page.locator("#cartBar")).toBeVisible();
      await expect(page.locator("#cbTotal")).toHaveText("฿95");
      await expect(page.locator(".cart")).toBeHidden();       // tucked away until opened
      await page.locator("#cartBar").click();
      await expect(page.locator(".cart")).toBeVisible();
      await noSideScroll(page, "cart sheet");
      await expect.poll(async () => {                               // wait for the slide-up to finish
        const b = await page.locator(".cart").boundingBox();
        return Math.round(b!.y + b!.height);
      }).toBeLessThanOrEqual(size.height + 1);                      // and it fits on screen
      await page.locator("#closeCart").click();
      await expect(page.locator(".cart")).toBeHidden();
      await page.locator("#cartBar").click();
    } else {
      await expect(page.locator("#cartBar")).toBeHidden();
      await expect(page.locator(".cart")).toBeVisible();
    }
    await page.locator("#placeOrder").click();
    await expect(page.locator("#toast big")).toHaveText("#1");
    if (size.phone) {
      await expect(page.locator(".cart")).toBeHidden();               // closes after ordering
      await expect(page.locator("#cartBar")).toBeHidden();
    }

    await page.getByRole("tab", { name: /ดูออเดอร์/ }).click();
    await expect(page.locator(".ocard")).toHaveCount(1);
    await noSideScroll(page, "queue tab");
    await page.getByRole("tab", { name: /สรุป/ }).click();
    await noSideScroll(page, "summary tab");

    // The three tabs and the main buttons stay big enough to tap.
    for (const t of await page.getByRole("tab").all()) {
      const b = await t.boundingBox();
      expect(b!.height).toBeGreaterThanOrEqual(38);
    }
    await ctx.close();
  });
}

test("phone: screenshots for a visual check", async ({ browser }, info) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto("/");
  await page.locator("#askIn").fill("หน้าร้าน"); await page.locator("#askOk").click();
  await page.locator("#askOk").click();
  await page.screenshot({ path: info.outputPath("1-menu.png") });
  await page.locator(".item").filter({ has: page.locator("b", { hasText: /^Matcha Latte$/ }) }).click();
  await page.locator('#upSeg button', { hasText: "Yame Kazane" }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: info.outputPath("2-powder-sheet.png") });
  await page.locator("#add").click();
  await page.locator("#cartBar").click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("3-cart.png") });
});

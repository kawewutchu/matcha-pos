import { expect, test, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

// Runs the built single-file artifact (artifact/matcha-pos.html) against a fake artifact db.
const MOCK = "http://127.0.0.1:54399";
const fakeClaude = readFileSync("e2e/fake-claude.js", "utf8");

test.beforeEach(async ({ request }) => { await request.post(`${MOCK}/__reset`); });

async function device(browser: Browser, name: string, startSession = false): Promise<Page> {
  const ctx = await browser.newContext();
  await ctx.addInitScript(fakeClaude);
  const page = await ctx.newPage();
  await page.goto(`${MOCK}/artifact`);
  await page.locator("#askIn").fill(name);
  await page.locator("#askOk").click();
  if (startSession) {
    await expect(page.locator("#askIn")).toHaveValue("Matcha @central ลำปาง");
    await page.locator("#askOk").click();
  }
  await expect(page.locator("#event")).toHaveText("Matcha @central ลำปาง");
  return page;
}

async function order(page: Page, item: string) {
  await page.getByRole("tab", { name: /รับออเดอร์/ }).click();
  await page.locator(".item").filter({ has: page.locator("b", { hasText: new RegExp(`^${item}$`) }) }).click();
  await page.locator("#add").click();
  await page.locator("#placeOrder").click();
  await expect(page.locator("#toast big")).toBeVisible();
  return (await page.locator("#toast big").textContent())!;
}

test("artifact build: two devices share one queue, offline falls back to T-n", async ({ browser, request }) => {
  const a = await device(browser, "Front", true);
  const b = await device(browser, "Back");
  expect(await order(a, "Matcha Latte")).toBe("#1");
  expect(await order(b, "Thai Tea")).toBe("#2");

  await b.getByRole("tab", { name: /ดูออเดอร์/ }).click();
  await expect(b.locator(".ocard .ono")).toHaveText(["#1", "#2"]);
  await b.locator(".ocard", { hasText: "#1" }).getByRole("button", { name: "เสร็จสิ้น" }).click();
  await a.getByRole("tab", { name: /ดูออเดอร์/ }).click();
  await expect(a.locator(".ocard .ono")).toHaveText(["#2"]);

  await a.context().setOffline(true);
  expect(await order(a, "Cocoa")).toMatch(/^T-\d+$/);
  expect(await order(b, "Cold Brew")).toBe("#3");
  await a.context().setOffline(false);
  await a.getByRole("tab", { name: /ดูออเดอร์/ }).click();
  await expect(a.locator(".ocard .ono")).toHaveText(["#2", "#3", "#4"], { timeout: 10_000 });

  const docs = await (await request.get(`${MOCK}/__docs`)).json();
  const orders = Object.entries(docs).filter(([k]) => k.includes("/orders/"));
  expect(orders.map(([k, d]: [string, any]) => `${k.split("/").pop()}:${d.device}:${d.status}`).sort())
    .toEqual(["1:Front:done", "2:Back:pending", "3:Back:pending", "4:Front:pending"]);

  await a.getByRole("tab", { name: /สรุป/ }).click();
  await a.locator("#dlItems").click();
  await expect.poll(() => a.evaluate(() => (window as any).__saved?.filename)).toMatch(/^matcha-items-.*\.csv$/);
  expect(await a.evaluate(() => (window as any).__saved.data)).toContain("Matcha @central ลำปาง");
});

test("artifact build without the db capability explains what to do", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${MOCK}/artifact`);
  await expect(page.locator("#banner")).toContainText("เปิดหน้านี้ใน claude.ai");
  await expect(page.locator(".item").first()).toBeVisible();
});

import { expect, test, type Browser, type Page } from "@playwright/test";

const MOCK = "http://127.0.0.1:54399";

test.beforeEach(async ({ request }) => { await request.post(`${MOCK}/__reset`); });

/** A fresh device (own storage) that names itself; the first one also opens the session. */
async function device(browser: Browser, name: string, startSession = false): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/");
  await expect(page.getByText("ตั้งชื่อเครื่องนี้")).toBeVisible();
  await page.locator("#askIn").fill(name);
  await page.locator("#askOk").click();
  if (startSession) {
    await expect(page.getByText("เริ่มรอบขายใหม่")).toBeVisible();
    await expect(page.locator("#askIn")).toHaveValue("Matcha @central ลำปาง");
    await page.locator("#askOk").click();
  }
  await expect(page.locator("#event")).toHaveText("Matcha @central ลำปาง");
  return page;
}

const tile = (page: Page, item: string) =>
  page.locator(".item").filter({ has: page.locator("b", { hasText: new RegExp(`^${item}$`) }) });

async function order(page: Page, item: string) {
  await page.getByRole("tab", { name: /รับออเดอร์/ }).click();
  await tile(page, item).click();
  await page.locator("#add").click();
  await page.locator("#placeOrder").click();
  await expect(page.locator("#toast big")).toBeVisible();
  return (await page.locator("#toast big").textContent())!;
}

test("English name shows first, Thai below", async ({ browser }) => {
  const page = await device(browser, "Front", true);
  const t = tile(page, "Matcha Latte").first();
  await expect(t.locator("b")).toHaveText("Matcha Latte");
  await expect(t.locator(".th")).toHaveText("มัทฉะลาเต้");
  const box = await t.locator("b").boundingBox(), thBox = await t.locator(".th").boundingBox();
  expect(box!.y).toBeLessThan(thBox!.y);
});

test("menu comes from the menu sheets: categories, prices and 29 items", async ({ browser }) => {
  const page = await device(browser, "Front", true);
  await expect(page.locator(".item")).toHaveCount(29);
  await expect(tile(page, "Clear Matcha").locator(".p")).toHaveText("฿95");
  await expect(tile(page, "Matcha Biscoff").locator(".p")).toHaveText("฿135");
  await expect(tile(page, "Honey Lemon").locator(".p")).toHaveText("฿40");
  await page.locator('.cat[data-c="Matcha"]').click();
  await expect(page.locator(".item")).toHaveCount(11);
  await expect(tile(page, "Mistletoe Kiss")).toBeVisible();
  await page.locator('.cat[data-c="Special"]').click();
  await expect(page.locator(".item b")).toHaveText(["Mistletoe Kiss", "Osmanthus Matcha", "Matcha Coconut Foam", "Blue Matcha Cloud"]);
  await page.locator('.cat[data-c="Christ Matcha"]').click();
  await expect(page.locator(".item b")).toHaveText(["Matcha Oreo", "Matcha Nutella", "Matcha Biscoff"]);
  await page.locator('.cat[data-c="Lemon"]').click();
  await expect(page.locator(".item")).toHaveCount(5);
  await page.locator('.cat[data-c="Cold Brew"]').click();
  await expect(page.locator(".item")).toHaveCount(4);
});

test("matcha powders: Uji is free, premium powders add by drink type, non-matcha drinks have none", async ({ browser }) => {
  const page = await device(browser, "Front", true);
  const powderButtons = async (item: string) => {
    await tile(page, item).click();
    const labels = await page.locator("#upSeg button b").allTextContents();
    return labels;
  };
  expect(await powderButtons("Matcha Latte")).toEqual(["Uji", "Yame Kazane +40", "Kamimachi Koke +40", "Nishio Chowa +35"]);
  await page.locator("#cancel").click();
  expect(await powderButtons("Matcha Orange")).toEqual(["Uji", "Yame Kazane +30", "Kamimachi Koke +30", "Nishio Chowa +25"]);
  await page.locator("#cancel").click();
  expect(await powderButtons("Cold Whisk")).toEqual(["Uji", "Yame Kazane +50", "Kamimachi Koke +50", "Nishio Chowa +45"]);
  await page.locator("#cancel").click();

  await tile(page, "Cold Brew").click();                       // no matcha, no powder choice
  await expect(page.locator("#upSeg")).toHaveCount(0);
  await expect(page.locator("#add")).toContainText("฿60");
  await page.locator("#cancel").click();

  // Uji is selected by default and costs nothing; a premium powder shows its tasting note and the new price.
  await tile(page, "Matcha Latte").click();
  await expect(page.locator('#upSeg button[aria-pressed="true"] b')).toHaveText("Uji");
  await expect(page.locator("#add")).toContainText("฿90");
  await page.locator('#upSeg button', { hasText: "Yame Kazane" }).click();
  await expect(page.locator("#upNote")).toContainText("Nutty, rich");
  await expect(page.locator("#add")).toContainText("฿130");
  await page.locator("#qp").click();
  await expect(page.locator("#add")).toContainText("฿260");
});

test("a premium powder is charged, shown on the order, and counted in the summary", async ({ browser }) => {
  const page = await device(browser, "Front", true);
  await tile(page, "Matcha Latte").click();
  await page.locator('#upSeg button', { hasText: "Yame Kazane" }).click();
  await page.locator("#add").click();
  await expect(page.locator("#lines .opts").first()).toContainText("Yame Kazane +40");
  await page.locator("#placeOrder").click();
  await expect(page.locator("#toast big")).toHaveText("#1");
  await order(page, "Matcha Orange");                           // Uji, no charge

  await page.getByRole("tab", { name: /ดูออเดอร์/ }).click();
  await expect(page.locator(".ocard", { hasText: "#1" })).toContainText("฿130");
  await expect(page.locator(".ocard", { hasText: "#1" })).toContainText("Yame Kazane +40");
  await expect(page.locator(".ocard", { hasText: "#2" })).toContainText("฿90");

  await page.getByRole("tab", { name: /สรุป/ }).click();
  await expect(page.locator("#stats .stat", { hasText: "ยอดขายรวม" })).toContainText("฿220");
  await expect(page.locator("#byUp tr", { hasText: "Yame Kazane" })).toContainText("฿40");
  await expect(page.locator("#byUp")).not.toContainText("Uji");     // Uji is not an add-on
  const csv = await page.locator("#csvBox").inputValue();
  expect(csv).toContain('"Yame Kazane"');
});

test("two devices share one queue sequence and see each other's orders", async ({ browser }) => {
  const a = await device(browser, "Front", true);
  const b = await device(browser, "Back");
  expect(await order(a, "Matcha Latte")).toBe("#1");
  expect(await order(b, "Thai Tea")).toBe("#2");
  expect(await order(a, "Cocoa")).toBe("#3");

  for (const p of [a, b]) {
    await p.getByRole("tab", { name: /ดูออเดอร์/ }).click();
    await expect(p.locator(".ocard .ono")).toHaveText(["#1", "#2", "#3"]);
  }
  await expect(a.locator(".ocard", { hasText: "#2" })).toContainText("Back");

  // Back completes #1; Front sees it move to done.
  await b.locator(".ocard", { hasText: "#1" }).getByRole("button", { name: "เสร็จสิ้น" }).click();
  await expect(a.locator(".ocard .ono")).toHaveText(["#2", "#3"]);
  await a.locator('#qFilter [data-f="done"]').click();
  await expect(a.locator(".ocard")).toHaveCount(1);
  await expect(a.locator(".ocard .pill")).toHaveText(/เสร็จ · \d+ นาที/);
});

test("offline device uses T-n, then gets the next shared number when back", async ({ browser, request }) => {
  const a = await device(browser, "Front", true);
  const b = await device(browser, "Back");
  expect(await order(b, "Thai Tea")).toBe("#1");

  await a.context().setOffline(true);
  expect(await order(a, "Matcha Latte")).toBe("T-1");
  await expect(a.locator("#net")).toContainText("ออฟไลน์ · รอส่ง 1");
  expect(await order(b, "Cocoa")).toBe("#2");

  await a.context().setOffline(false);
  await a.getByRole("tab", { name: /ดูออเดอร์/ }).click();
  await expect(a.locator(".ocard .ono")).toHaveText(["#1", "#2", "#3"], { timeout: 10_000 });
  await expect(a.locator("#net")).toHaveText("ออนไลน์");
  const st = await (await request.get(`${MOCK}/__state`)).json();
  expect(st.orders.map((o: any) => `${o.queue_no}:${o.device}`).sort()).toEqual(["1:Back", "2:Back", "3:Front"]);
});

test("summary shows wait time; CSV carries event, English and Thai", async ({ browser }) => {
  const a = await device(browser, "Front", true);
  await order(a, "Matcha Latte");
  await a.getByRole("tab", { name: /ดูออเดอร์/ }).click();
  await a.getByRole("button", { name: "เสร็จสิ้น" }).click();
  await a.getByRole("tab", { name: /สรุป/ }).click();
  await expect(a.locator(".stat", { hasText: "เวลารอเฉลี่ย" })).toContainText("0 นาที");
  const csv = await a.locator("#csvBox").inputValue();
  expect(csv.split("\n")[1]).toMatch(/^"Matcha @central ลำปาง","#1",.*"Matcha Latte","มัทฉะลาเต้"/);
});

test("new session restarts at #1 on every device and remembers the event name", async ({ browser }) => {
  const a = await device(browser, "Front", true);
  const b = await device(browser, "Back");
  await order(a, "Cocoa");
  await a.getByRole("tab", { name: /สรุป/ }).click();
  await a.locator("#newSession").click();
  await expect(a.locator("#askIn")).toHaveValue("Matcha @central ลำปาง");
  await a.locator("#askIn").fill("Matcha @central ลำปาง Day 2");
  await a.locator("#askOk").click();
  await expect(b.locator("#event")).toHaveText("Matcha @central ลำปาง Day 2");
  expect(await order(b, "Cocoa")).toBe("#1");
});

test("cancelling: confirm sheet, other device sees it, sales exclude it, restore works", async ({ browser }) => {
  const a = await device(browser, "Front", true);
  const b = await device(browser, "Back");
  expect(await order(a, "Matcha Latte")).toBe("#1");   // ฿90
  expect(await order(a, "Cocoa")).toBe("#2");          // ฿70

  await a.getByRole("tab", { name: /ดูออเดอร์/ }).click();
  await a.locator(".ocard", { hasText: "#1" }).getByRole("button", { name: "ยกเลิก" }).click();
  await expect(a.getByRole("dialog")).toContainText("ยกเลิกออเดอร์ #1?");
  await a.getByRole("button", { name: "ไม่ยกเลิก" }).click();
  await expect(a.locator(".ocard .ono")).toHaveText(["#1", "#2"]);          // nothing changed

  await a.locator(".ocard", { hasText: "#1" }).getByRole("button", { name: "ยกเลิก" }).click();
  await a.getByRole("button", { name: "ยืนยันยกเลิก" }).click();
  await expect(a.locator(".ocard .ono")).toHaveText(["#2"]);

  await b.getByRole("tab", { name: /ดูออเดอร์/ }).click();
  await expect(b.locator(".ocard .ono")).toHaveText(["#2"]);                // pending list on the other device
  await b.locator('#qFilter [data-f="cancelled"]').click();
  await expect(b.locator(".ocard.cancelled .ono")).toHaveText(["#1"]);
  await expect(b.locator(".ocard.cancelled .pill")).toHaveText("ยกเลิก");

  await a.getByRole("tab", { name: /สรุป/ }).click();
  await expect(a.locator(".stat", { hasText: "ยอดขายรวม" })).toContainText("฿70");
  await expect(a.locator(".stat", { hasText: "จำนวนออเดอร์" })).toContainText("1");
  await expect(a.locator(".stat", { hasText: "ยกเลิก" })).toContainText("1 (฿90)");
  expect((await a.locator("#csvBox").inputValue()).split("\n")).toHaveLength(2);   // header + the Cocoa line

  await b.locator(".ocard.cancelled").getByRole("button", { name: /คืนออเดอร์/ }).click();
  await b.locator('#qFilter [data-f="pending"]').click();
  await expect(b.locator(".ocard .ono")).toHaveText(["#1", "#2"]);
  await a.getByRole("tab", { name: /สรุป/ }).click();
  await expect(a.locator(".stat", { hasText: "ยอดขายรวม" })).toContainText("฿160", { timeout: 10_000 });
});

test("a new selling day starts a fresh queue on every device without anyone pressing a button", async ({ browser, request }) => {
  const a = await device(browser, "Front", true);
  const b = await device(browser, "Back");
  expect(await order(a, "Matcha Latte")).toBe("#1");   // ฿90
  expect(await order(b, "Cocoa")).toBe("#2");          // ฿70
  await a.getByRole("tab", { name: /ดูออเดอร์/ }).click();
  await b.getByRole("tab", { name: /ดูออเดอร์/ }).click();
  await expect(a.locator(".ocard .ono")).toHaveText(["#1", "#2"]);
  const dayBefore = await a.locator("#day").textContent();

  await request.post(`${MOCK}/__age_session`);                 // the open session is now from an earlier day

  for (const p of [a, b]) {
    await expect(p.locator("#toast")).toContainText("เริ่มรอบใหม่", { timeout: 10_000 });
    await expect(p.locator("#event")).toHaveText("Matcha @central ลำปาง");   // same event name
    await expect(p.locator(".ocard")).toHaveCount(0);                         // yesterday's orders are gone from the screen
  }
  expect(await a.locator("#day").textContent()).toBeTruthy();
  expect(dayBefore).toBeTruthy();

  await a.getByRole("tab", { name: /รับออเดอร์/ }).click();
  expect(await order(a, "Thai Tea")).toBe("#1");              // numbering restarted; ฿60
  const st = await (await request.get(`${MOCK}/__state`)).json();
  expect(st.sessions.filter((s: any) => !s.closed_at)).toHaveLength(1);       // exactly one open session
  expect(st.sessions).toHaveLength(2);
  expect(st.orders.filter((o: any) => o.queue_no === 1)).toHaveLength(2);     // yesterday's #1 and today's #1 both kept

  // Yesterday can still be looked at and exported from the summary tab.
  await a.getByRole("tab", { name: /สรุป/ }).click();
  await expect(a.locator("#pastBox")).toBeVisible();
  await expect(a.locator("#stats .stat", { hasText: "ยอดขายรวม" })).toContainText("฿60");     // today: one Thai Tea
  await a.locator("#pastSel").selectOption({ index: 1 });
  await expect(a.locator("#pastBanner")).toContainText("อ่านอย่างเดียว");
  await expect(a.locator("#stats .stat", { hasText: "ยอดขายรวม" })).toContainText("฿160");    // yesterday: Matcha Latte 90 + Cocoa 70
  await expect(a.locator("#stats .stat", { hasText: "จำนวนออเดอร์" })).toContainText("2");
  expect((await a.locator("#csvBox").inputValue()).split("\n")).toHaveLength(3);              // header + 2 lines
  await a.locator("#pastSel").selectOption({ index: 0 });
  await expect(a.locator("#pastBanner")).toBeHidden();
  await expect(a.locator("#stats .stat", { hasText: "ยอดขายรวม" })).toContainText("฿60");
});

test("powder tins are sold by quantity only: no sweetness, not counted as cups", async ({ browser }) => {
  const page = await device(browser, "Front", true);
  await page.locator('.cat[data-c="Matcha Powder"]').click();
  await expect(page.locator(".item b")).toHaveText(["Yame Kazane 20g", "Kamimachi Koke 20g"]);
  await tile(page, "Yame Kazane 20g").click();
  await expect(page.locator("#swSeg")).toHaveCount(0);
  await expect(page.locator("#upSeg")).toHaveCount(0);
  await page.locator("#qp").click();
  await page.locator("#add").click();
  await expect(page.locator("#cartTotal")).toHaveText("฿780");
  await page.locator("#placeOrder").click();
  await expect(page.locator("#toast big")).toBeVisible();
  await page.getByRole("tab", { name: /สรุป/ }).click();
  await expect(page.locator("#stats")).toContainText("฿780");
  await expect(page.locator("#stats .stat").filter({ hasText: "จำนวนแก้ว" }).locator(".v")).toHaveText("0");
});

test("Clear Matcha offers only Yame and Kamimachi, both ฿95", async ({ browser }) => {
  const page = await device(browser, "Front", true);
  await tile(page, "Clear Matcha").click();
  await expect(page.locator("#upSeg button b")).toHaveText(["Yame Kazane", "Kamimachi Koke"]);
  await expect(page.locator("#add")).toContainText("฿95");
  await page.locator("#upSeg button").nth(1).click();
  await expect(page.locator("#add")).toContainText("฿95");
});

test("milk: Ray by default, Oat on request, shown on the order, not on drinks without milk", async ({ browser }) => {
  const page = await device(browser, "Front", true);
  await tile(page, "Matcha Latte").click();
  await expect(page.locator("#mkSeg button b")).toHaveText(["Ray", "Oat"]);
  await expect(page.locator("#mkSeg button[aria-pressed=true] b")).toHaveText("Ray");
  await page.locator("#mkSeg button").nth(1).click();
  await expect(page.locator("#add")).toContainText("฿90");   // Oat costs nothing extra
  await page.locator("#add").click();
  await tile(page, "Matcha Orange").click();
  await expect(page.locator("#mkSeg")).toHaveCount(0);
  await page.locator("#cancel").click();
  await expect(page.locator("#lines .opts")).toContainText("Oat");
  await page.locator("#placeOrder").click();
  await expect(page.locator("#toast big")).toBeVisible();
  await page.getByRole("tab", { name: /ดูออเดอร์/ }).click();
  await expect(page.locator(".ocard .opts").first()).toContainText("Regular 100% · Oat");
  await page.getByRole("tab", { name: /สรุป/ }).click();
  await expect(page.locator("#csvBox")).toHaveValue(/"Oat"$/m);
});

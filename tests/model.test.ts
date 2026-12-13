import { describe, expect, it } from "vitest";
import { businessDay, csvItems, csvOrders, currentWait, dayLabel, isStaleSession, label, sortQueue, summarize, waitMinutes, type Line, type Order } from "../src/model";

const line = (p: Partial<Line> = {}): Line => ({
  en: "Matcha Latte", th: "มัทฉะลาเต้", cat: "Matcha", base: 90, sweetEn: "Regular 100%", sweetTh: "หวานปกติ",
  upEn: "Uji", upTh: "ผงเกรดคาเฟ่", upP: 0, qty: 1, ...p,
});
const order = (p: Partial<Order> = {}): Order => ({
  id: "a", sessionId: "s", no: 1, tempNo: 1, device: "iPad", name: "", pay: "Cash", status: "pending",
  items: [line()], total: 90, createdAt: "2026-10-22T10:00:00.000Z", doneAt: null, waitMin: null,
  synced: true, dirty: false, ...p,
});

describe("selling day", () => {
  it("runs 04:00 to 04:00 Bangkok time", () => {
    expect(businessDay("2026-10-23T20:59:00Z")).toBe("2026-10-23");   // 03:59 on the 24th in Bangkok
    expect(businessDay("2026-10-23T21:00:00Z")).toBe("2026-10-24");   // 04:00 on the 24th
    expect(businessDay("2026-10-24T16:59:00Z")).toBe("2026-10-24");   // 23:59 on the 24th
    expect(businessDay("2026-10-24T17:00:00Z")).toBe("2026-10-24");   // 00:00 on the 25th still the 24th's round
    expect(dayLabel("2026-10-24T03:00:00Z")).toContain("24");
  });
  it("marks a session stale only once a later selling day begins", () => {
    const s = { id: "s", eventName: "E", createdAt: "2026-10-23T11:00:00Z" };   // 18:00 on the 23rd
    expect(isStaleSession(s, new Date("2026-10-23T20:59:00Z"))).toBe(false);     // 03:59 the next morning
    expect(isStaleSession(s, new Date("2026-10-23T21:00:00Z"))).toBe(true);      // 04:00
  });
});

describe("wait time", () => {
  it("rounds to whole minutes and never goes negative", () => {
    expect(waitMinutes("2026-10-22T10:00:00Z", "2026-10-22T10:07:31Z")).toBe(8);
    expect(waitMinutes("2026-10-22T10:00:00Z", "2026-10-22T09:59:00Z")).toBe(0);
  });
  it("runs live while pending and freezes when done", () => {
    const now = new Date("2026-10-22T10:05:00Z");
    expect(currentWait(order(), now)).toBe(5);
    expect(currentWait(order({ status: "done", waitMin: 3 }), now)).toBe(3);
  });
});

describe("labels and ordering", () => {
  it("shows the shared number, or T-n before sync", () => {
    expect(label({ no: 12, tempNo: 3 })).toBe("#12");
    expect(label({ no: null, tempNo: 3 })).toBe("T-3");
  });
  it("sorts numbered orders first, then unsynced by time", () => {
    const os = [order({ id: "t", no: null, createdAt: "2026-10-22T09:00:00Z" }), order({ id: "b", no: 2 }), order({ id: "a", no: 1 })];
    expect(sortQueue(os).map(o => o.id)).toEqual(["a", "b", "t"]);
  });
});

describe("summary", () => {
  it("totals sales, cups, payment split and wait stats", () => {
    const s = summarize([
      order({ items: [line({ qty: 2 })], total: 180, status: "done", waitMin: 4 }),
      order({ id: "b", pay: "Transfer / QR", items: [line({ upEn: "Yame Kazane", upTh: "นัตตี้ เข้มข้น", upP: 40 })], total: 130, status: "done", waitMin: 7 }),
      order({ id: "c", total: 90 }),
    ]);
    expect(s).toMatchObject({ total: 400, orders: 3, cups: 4, pending: 1, avgWait: 5.5, maxWait: 7 });
    expect(s.byPay).toEqual({ Cash: 270, "Transfer / QR": 130 });
    expect(s.byItem[0]).toMatchObject({ en: "Matcha Latte", th: "มัทฉะลาเต้", qty: 4 });
    expect(s.byUpgrade).toEqual([{ en: "Yame Kazane", th: "นัตตี้ เข้มข้น", qty: 1, sales: 40 }]);   // Uji at +0 is not an upgrade
  });
  it("handles no completed orders", () => {
    expect(summarize([order()])).toMatchObject({ avgWait: null, maxWait: null });
  });
});

describe("cancelled orders", () => {
  const cancelled = order({ id: "x", status: "cancelled", total: 90, items: [line({ qty: 2, base: 45 })] });
  it("stay out of sales, cups, payment split and wait stats but are counted on their own", () => {
    const s = summarize([order({ status: "done", waitMin: 4, total: 90 }), cancelled]);
    expect(s).toMatchObject({ total: 90, orders: 1, cups: 1, pending: 0, avgWait: 4, cancelled: 1, cancelledTotal: 90 });
    expect(s.byPay).toEqual({ Cash: 90 });
    expect(s.byItem).toHaveLength(1);
  });
  it("are skipped in the per-cup CSV and kept, with counted_total 0, in the order CSV", () => {
    expect(csvItems([cancelled], "E").split("\n")).toHaveLength(1);
    const [head, row] = csvOrders([cancelled], "E").split("\n");
    expect(head.endsWith('counted_total')).toBe(true);
    expect(row).toContain('"cancelled"');
    expect(row.endsWith('"90","0"')).toBe(true);
  });
});

describe("CSV", () => {
  const os = [order({ status: "done", doneAt: "2026-10-22T10:06:00Z", waitMin: 6, name: 'Min "M"' })];
  it("puts English before Thai and includes event, queue and wait", () => {
    const [head, row] = csvItems(os, "Matcha @central ลำปาง").split("\n");
    const cols = head.split(",");
    expect(cols.indexOf("menu_en")).toBeLessThan(cols.indexOf("menu_th"));
    expect(row).toContain('"Matcha @central ลำปาง","#1"');
    expect(row).toContain('"6","iPad","Min ""M"""');
  });
  it("orders CSV lists items bilingually", () => {
    expect(csvOrders(os, "E").split("\n")[1]).toContain("1x Matcha Latte / มัทฉะลาเต้ (Regular 100%, Uji)");
  });
  it("records the milk when there is one", () => {
    const withMilk = [order({ items: [line({ milkEn: "Oat", milkTh: "นมโอ๊ต" })] })];
    const [head, row] = csvItems(withMilk, "E").split("\n");
    expect(head.split(",").pop()).toBe("milk");
    expect(row.split(",").pop()).toBe('"Oat"');
    expect(csvOrders(withMilk, "E").split("\n")[1]).toContain("(Regular 100%, Oat, Uji)");
    expect(csvItems(os, "E").split("\n")[1].split(",").pop()).toBe('""');   // older orders: empty
  });
});

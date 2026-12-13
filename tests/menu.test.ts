import { describe, expect, it } from "vitest";
import { CATS, MENU, MILKS, POWDERS, RETAIL_CAT, hasMilk, inCat, isRetail, powderAdd, powderChoices } from "../src/menu";

const item = (en: string) => MENU.find(m => m.en === en)!;
const powder = (en: string) => POWDERS.find(p => p.en === en)!;

describe("menu from the café menu sheets", () => {
  it("has every drink once, with a price, in a known category", () => {
    expect(MENU).toHaveLength(29);
    expect(new Set(MENU.map(m => m.en)).size).toBe(MENU.length);
    const cats = new Set(CATS.map(c => c.en));
    for (const m of MENU) { expect(m.price).toBeGreaterThan(0); expect(cats.has(m.cat)).toBe(true); }
    expect(MENU.map(m => m.id)).toEqual(MENU.map((_, i) => i));
  });

  it("matches the printed prices", () => {
    const prices: Record<string, number> = {
      "Clear Matcha": 95, "Matcha Latte": 90, "Matcha Coconut": 90, "Cold Whisk": 110, "Matcha Strawberry": 110,
      "Matcha Orange": 90, "Matcha Peach Yuzu Sparkling": 95,
      "Strawberry Milk": 60, "Thai Tea": 60, "Green Tea Latte": 60, "Cocoa": 70,
      "Mistletoe Kiss": 110, "Osmanthus Matcha": 120, "Matcha Coconut Foam": 110, "Blue Matcha Cloud": 115,
      "Matcha Oreo": 135, "Matcha Nutella": 135, "Matcha Biscoff": 135,
      "Cold Brew": 60, "Cold Brew Latte": 70, "Cold Brew Orange": 70, "Cold Brew Coconut": 70,
      "Honey Lemon": 40, "Honey Lemon Soda": 45, "Cold Brew Honey Lemon": 70, "Matcha Honey Lemon": 90, "Honey Lemon Tea": 60,
      "Yame Kazane 20g": 390, "Kamimachi Koke 20g": 390,
    };
    for (const [en, price] of Object.entries(prices)) expect(item(en).price, en).toBe(price);
    expect(Object.keys(prices)).toHaveLength(MENU.length);
  });

  it("offers a powder choice on exactly the 15 drinks made with matcha", () => {
    const matcha = [
      "Clear Matcha", "Matcha Latte", "Matcha Coconut", "Cold Whisk", "Matcha Strawberry", "Matcha Orange", "Matcha Peach Yuzu Sparkling",
      "Mistletoe Kiss", "Osmanthus Matcha", "Matcha Coconut Foam", "Blue Matcha Cloud",
      "Matcha Oreo", "Matcha Nutella", "Matcha Biscoff", "Matcha Honey Lemon",
    ];
    expect(MENU.filter(m => m.powder).map(m => m.en).sort()).toEqual([...matcha].sort());
    expect(item("Cold Whisk").powder).toBe("coldwhisk");
  });
});

describe("matcha powders from the powder sheets", () => {
  it("Uji is the café grade and costs nothing extra on any drink", () => {
    expect(POWDERS[0].en).toBe("Uji");
    for (const m of MENU) expect(powderAdd(m, POWDERS[0])).toBe(0);
  });

  it("premium powders add by drink type: Clear / Latte / Coldwhisk", () => {
    expect(powderAdd(item("Matcha Orange"), powder("Yame Kazane"))).toBe(30);
    expect(powderAdd(item("Matcha Latte"), powder("Yame Kazane"))).toBe(40);
    expect(powderAdd(item("Cold Whisk"), powder("Yame Kazane"))).toBe(50);
    expect(powderAdd(item("Matcha Orange"), powder("Kamimachi Koke"))).toBe(30);
    expect(powderAdd(item("Matcha Latte"), powder("Kamimachi Koke"))).toBe(40);
    expect(powderAdd(item("Cold Whisk"), powder("Kamimachi Koke"))).toBe(50);
    expect(powderAdd(item("Matcha Orange"), powder("Nishio Chowa"))).toBe(25);
    expect(powderAdd(item("Matcha Latte"), powder("Nishio Chowa"))).toBe(35);
    expect(powderAdd(item("Cold Whisk"), powder("Nishio Chowa"))).toBe(45);
  });

  it("never charges a powder on a drink without matcha", () => {
    for (const en of ["Thai Tea", "Cold Brew", "Honey Lemon", "Cocoa"])
      for (const p of POWDERS) expect(powderAdd(item(en), p), en).toBe(0);
  });

  it("lists the Special drinks under the Matcha tab too", () => {
    const matcha = MENU.filter(m => inCat(m, "Matcha")).map(m => m.en);
    for (const m of MENU.filter(m => m.cat === "Special")) expect(matcha).toContain(m.en);
    expect(matcha).toHaveLength(11);
    expect(MENU.filter(m => inCat(m, "Special")).every(m => m.cat === "Special")).toBe(true);
    expect(MENU.filter(m => inCat(m, "All"))).toHaveLength(29);
  });

  it("sells Yame Kazane and Kamimachi Koke 20 g tins at 390, with no powder choice", () => {
    const tins = MENU.filter(isRetail);
    expect(tins.map(m => [m.en, m.price, m.cat])).toEqual([
      ["Yame Kazane 20g", 390, RETAIL_CAT], ["Kamimachi Koke 20g", 390, RETAIL_CAT],
    ]);
    for (const m of tins) for (const p of POWDERS) expect(powderAdd(m, p)).toBe(0);
  });

  it("Clear Matcha offers only Yame and Kamimachi, both at its ฿95 price", () => {
    const clear = item("Clear Matcha");
    expect(powderChoices(clear).map(p => p.en)).toEqual(["Yame Kazane", "Kamimachi Koke"]);
    for (const p of powderChoices(clear)) expect(powderAdd(clear, p)).toBe(0);
    // every other matcha drink still offers Uji (free) first
    expect(powderChoices(item("Matcha Latte"))[0].en).toBe("Uji");
    expect(powderChoices(item("Matcha Orange"))[0].en).toBe("Uji");
    expect(powderChoices(item("Cocoa"))).toEqual([]);
  });

  it("offers Ray (default) and Oat milk, free, on the drinks made with milk only", () => {
    expect(MILKS.map(m => [m.en, m.p])).toEqual([["Ray", 0], ["Oat", 0]]);
    const withMilk = MENU.filter(hasMilk).map(m => m.en);
    expect(withMilk).toHaveLength(14);
    for (const en of ["Matcha Latte", "Cocoa", "Thai Tea", "Matcha Biscoff", "Cold Brew Latte"]) expect(withMilk).toContain(en);
    for (const en of ["Clear Matcha", "Matcha Orange", "Cold Brew", "Honey Lemon", "Yame Kazane 20g"]) expect(withMilk).not.toContain(en);
  });
});

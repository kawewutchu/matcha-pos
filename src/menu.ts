/** Matcha powder add-on prices depend on how the drink is made (see the powder sheets). */
export type Powder = "clear" | "latte" | "coldwhisk";

/** Powder sold by the tin (not a drink): no sweetness or powder choice, and not counted as a cup. */
export const RETAIL_CAT = "Matcha Powder";
export interface MenuItem { id: number; en: string; th: string; cat: string; price: number; powder?: Powder; note?: string }
export interface Option { en: string; th: string; p: number }
export interface PowderOption { en: string; th: string; note: string; noteTh: string; add: Record<Powder, number> }

// Menu and prices from the mush matcha café menu sheets.
// [English, Thai, category, price, powder class (matcha drinks only), note]
type Row = readonly [string, string, string, number, Powder?, string?];
const ROWS: Row[] = [
  // Matcha menu
  ["Clear Matcha", "เคลียร์มัทฉะ", "Matcha", 95, "clear", "Kamimachi / Yame"],
  ["Matcha Latte", "มัทฉะลาเต้", "Matcha", 90, "latte"],
  ["Matcha Coconut", "มัทฉะมะพร้าว", "Matcha", 90, "clear"],
  ["Cold Whisk", "โคลด์วิสก์", "Matcha", 110, "coldwhisk"],
  ["Matcha Strawberry", "มัทฉะสตรอว์เบอร์รี", "Matcha", 110, "latte"],
  ["Matcha Orange", "มัทฉะส้ม", "Matcha", 90, "clear"],
  ["Matcha Peach Yuzu Sparkling", "มัทฉะพีชยูสุโซดา", "Matcha", 95, "clear"],
  // Special menu
  ["Mistletoe Kiss", "มิสเซิลโทคิส", "Special", 110, "latte", "Strawberry + matcha"],
  ["Osmanthus Matcha", "มัทฉะหอมหมื่นลี้", "Special", 120, "latte"],
  ["Matcha Coconut Foam", "มัทฉะมะพร้าวโฟม", "Special", 110, "latte"],
  ["Blue Matcha Cloud", "บลูมัทฉะคลาวด์", "Special", 115, "latte"],
  // Christ Matcha
  ["Matcha Oreo", "มัทฉะโอริโอ", "Christ Matcha", 135, "latte"],
  ["Matcha Nutella", "มัทฉะนูเทลล่า", "Christ Matcha", 135, "latte"],
  ["Matcha Biscoff", "มัทฉะบิสคอฟ", "Christ Matcha", 135, "latte"],
  // Cold Brew series
  ["Cold Brew", "โคลด์บรูว์", "Cold Brew", 60],
  ["Cold Brew Latte", "โคลด์บรูว์ลาเต้", "Cold Brew", 70],
  ["Cold Brew Orange", "โคลด์บรูว์ส้ม", "Cold Brew", 70],
  ["Cold Brew Coconut", "โคลด์บรูว์มะพร้าว", "Cold Brew", 70],
  // Lemon menu
  ["Honey Lemon", "น้ำผึ้งเลมอน", "Lemon", 40],
  ["Honey Lemon Soda", "น้ำผึ้งเลมอนโซดา", "Lemon", 45],
  ["Cold Brew Honey Lemon", "โคลด์บรูว์น้ำผึ้งเลมอน", "Lemon", 70],
  ["Matcha Honey Lemon", "มัทฉะน้ำผึ้งเลมอน", "Lemon", 90, "clear"],
  ["Honey Lemon Tea", "ชาน้ำผึ้งเลมอน", "Lemon", 60],
  // Milk, tea and cocoa
  ["Strawberry Milk", "นมสตรอว์เบอร์รี่", "Tea / Cocoa / Milk", 60],
  ["Thai Tea", "ชาไทย", "Tea / Cocoa / Milk", 60],
  ["Green Tea Latte", "ชาเขียวนม", "Tea / Cocoa / Milk", 60],
  ["Cocoa", "โกโก้", "Tea / Cocoa / Milk", 70],
  // Matcha powder for sale (20 g tins)
  ["Yame Kazane 20g", "ผงมัทฉะ ยาเมะ คาซาเนะ 20 กรัม", RETAIL_CAT, 390],
  ["Kamimachi Koke 20g", "ผงมัทฉะ คามิมาจิ โคเกะ 20 กรัม", RETAIL_CAT, 390],
];

export const MENU: MenuItem[] = ROWS.map(([en, th, cat, price, powder, note], id) => ({ id, en, th, cat, price, powder, note }));

export const CATS: { en: string; th: string }[] = [
  { en: "All", th: "ทั้งหมด" }, { en: "Matcha", th: "มัทฉะ" }, { en: "Special", th: "เมนูพิเศษ" },
  { en: "Christ Matcha", th: "คริสต์มัทฉะ" }, { en: "Cold Brew", th: "โคลด์บรูว์" }, { en: "Lemon", th: "เลมอน" },
  { en: "Tea / Cocoa / Milk", th: "ชา/โกโก้/นม" }, { en: RETAIL_CAT, th: "ผงมัทฉะ (ขาย)" },
];

/** Tabs that also list another category's drinks (the Matcha tab shows the Special drinks too). */
const ALSO: Record<string, string[]> = { Matcha: ["Special"] };
export const inCat = (m: MenuItem, cat: string) => cat === "All" || m.cat === cat || (ALSO[cat] ?? []).includes(m.cat);

export const SWEET: Option[] = [
  { en: "No sugar 0%", th: "ไม่หวาน", p: 0 }, { en: "Less sweet 25%", th: "หวานน้อย", p: 0 },
  { en: "Half sweet 50%", th: "หวานครึ่ง", p: 0 }, { en: "Regular 100%", th: "หวานปกติ", p: 0 },
  { en: "Extra sweet 125%", th: "หวานมาก", p: 0 },
];
export const DEFAULT_SWEET = 3;

// Milk choice (no extra charge) for the drinks made with milk; Ray is the default.
export const MILKS: Option[] = [{ en: "Ray", th: "นมเรย์", p: 0 }, { en: "Oat", th: "นมโอ๊ต", p: 0 }];
const MILK_DRINKS = new Set([
  "Matcha Latte", "Matcha Strawberry", "Mistletoe Kiss", "Osmanthus Matcha", "Matcha Coconut Foam", "Blue Matcha Cloud",
  "Matcha Oreo", "Matcha Nutella", "Matcha Biscoff", "Cold Brew Latte", "Strawberry Milk", "Green Tea Latte", "Cocoa", "Thai Tea",
]);
export const hasMilk = (m: { en: string }) => MILK_DRINKS.has(m.en);

// Powders: Uji is the café grade (the default, no extra charge); the rest are the premium
// grades from the powder sheets and add to the price by drink type.
export const POWDERS: PowderOption[] = [
  { en: "Uji", th: "ผงเกรดคาเฟ่", note: "Café grade — no extra charge", noteTh: "ผงเกรดคาเฟ่ ไม่บวกเพิ่ม",
    add: { clear: 0, latte: 0, coldwhisk: 0 } },
  { en: "Yame Kazane", th: "นัตตี้ เข้มข้น", note: "Nutty, rich — premium grade",
    noteTh: "นัตตี้ กลิ่นถั่วชัด บอดี้แน่น อูมามิ กลมกล่อม ตัวนี้ลงนมดีมาก",
    add: { clear: 30, latte: 40, coldwhisk: 50 } },
  { en: "Kamimachi Koke", th: "ฟลอรัล นุ่ม สดใส", note: "Floral, smooth, bright — premium grade",
    noteTh: "floral อ่อน ๆ หอมอโรม่า นุ่ม อูมามิเบา ๆ ตอนท้าย",
    add: { clear: 30, latte: 40, coldwhisk: 50 } },
  { en: "Nishio Chowa", th: "ธัญพืชอ่อน ๆ นุ่มนวล", note: "Light grain, smooth — premium grade",
    noteTh: "โทนธัญพืชอ่อน ๆ อโรม่านุ่ม นุ่มนวลสมดุล ได้ทั้งนม เคลียร์",
    add: { clear: 25, latte: 35, coldwhisk: 45 } },
];

export const isRetail = (m: { cat: string }) => m.cat === RETAIL_CAT;

// Clear Matcha is made with Kamimachi / Yame only (see its sheet): just those two powders, both at the base price.
const ONLY: Record<string, string[]> = { "Clear Matcha": ["Yame Kazane", "Kamimachi Koke"] };

/** The powders offered on a drink (none for drinks without matcha). */
export const powderChoices = (m: MenuItem): PowderOption[] =>
  m.powder ? POWDERS.filter(p => !ONLY[m.en] || ONLY[m.en].includes(p.en)) : [];

/** Extra charge for a powder on a drink; 0 for drinks that are not made with matcha. */
export const powderAdd = (m: MenuItem, p: PowderOption) =>
  m.powder && !ONLY[m.en] ? p.add[m.powder] : 0;

export const PAYS: Option[] = [{ en: "Cash", th: "เงินสด", p: 0 }, { en: "Transfer / QR", th: "โอน/QR", p: 0 }];

export const DEFAULT_EVENT = "Matcha @central ลำปาง";

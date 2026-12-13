import { RETAIL_CAT } from "./menu";
export type Status = "pending" | "done" | "cancelled";

export interface Line {
  en: string; th: string; cat: string; base: number;
  sweetEn: string; sweetTh: string; upEn: string; upTh: string; upP: number; qty: number;
  milkEn?: string; milkTh?: string;   // only on drinks made with milk (older orders have none)
}

export interface Order {
  id: string;
  sessionId: string;
  no: number | null;      // shared queue number from the server; null until synced
  tempNo: number;         // per-device fallback shown as T-n while offline
  device: string;
  name: string;
  pay: string;
  status: Status;
  items: Line[];
  total: number;
  createdAt: string;
  doneAt: string | null;
  waitMin: number | null;
  synced: boolean;        // the server has issued a queue number for it
  dirty: boolean;         // a status change has not reached the server yet
}

export interface Session { id: string; eventName: string; createdAt: string }

/** A selling day runs 04:00 to 04:00 Bangkok time, so a late night stays in one round. */
const DAY_START_HOUR = 4;
const shifted = (t: string | Date) => new Date((typeof t === "string" ? Date.parse(t) : t.getTime()) - DAY_START_HOUR * 3_600_000);

/** The selling day (YYYY-MM-DD, Bangkok time) a moment belongs to. */
export const businessDay = (t: string | Date) => shifted(t).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });

/** Short Thai label for the selling day, e.g. "24 ต.ค." */
export const dayLabel = (t: string | Date) =>
  shifted(t).toLocaleDateString("th-TH", { day: "numeric", month: "short", timeZone: "Asia/Bangkok" });

/** True when the session was started on an earlier selling day than `now`. */
export const isStaleSession = (s: Session, now: Date) => businessDay(s.createdAt) < businessDay(now);

export const lineTotal = (l: Line) => (l.base + l.upP) * l.qty;
export const orderTotal = (ls: Line[]) => ls.reduce((a, l) => a + lineTotal(l), 0);
export const cups = (o: Order) => o.items.reduce((a, i) => a + (i.cat === RETAIL_CAT ? 0 : i.qty), 0);
export const label = (o: Pick<Order, "no" | "tempNo">) => (o.no != null ? `#${o.no}` : `T-${o.tempNo}`);

export function waitMinutes(fromIso: string, toIso: string): number {
  return Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60000));
}

/** Minutes this order has waited: final value when done, running value otherwise. */
export const currentWait = (o: Order, now: Date) =>
  o.status === "done" && o.waitMin != null ? o.waitMin : waitMinutes(o.createdAt, now.toISOString());

/** Queue order: real numbers first by number, then unsynced by creation time. */
export function sortQueue(os: Order[]): Order[] {
  return os.slice().sort((a, b) =>
    a.no != null && b.no != null ? a.no - b.no
      : a.no != null ? -1 : b.no != null ? 1
      : a.createdAt.localeCompare(b.createdAt));
}

export interface Summary {
  total: number; orders: number; cups: number; pending: number;
  cancelled: number; cancelledTotal: number;   // cancelled orders are kept out of every other figure
  byPay: Record<string, number>;
  avgWait: number | null; maxWait: number | null;
  byItem: { en: string; th: string; qty: number; sales: number }[];
  byUpgrade: { en: string; th: string; qty: number; sales: number }[];
}

export function summarize(all: Order[]): Summary {
  const os = all.filter(o => o.status !== "cancelled");
  const gone = all.filter(o => o.status === "cancelled");
  const byPay: Record<string, number> = {};
  const items = new Map<string, Summary["byItem"][number]>();
  const ups = new Map<string, Summary["byUpgrade"][number]>();
  const waits: number[] = [];
  for (const o of os) {
    byPay[o.pay] = (byPay[o.pay] ?? 0) + o.total;
    if (o.status === "done" && o.waitMin != null) waits.push(o.waitMin);
    for (const i of o.items) {
      const r = items.get(i.en) ?? { en: i.en, th: i.th, qty: 0, sales: 0 };
      r.qty += i.qty; r.sales += lineTotal(i); items.set(i.en, r);
      if (i.upP) {
        const u = ups.get(i.upEn) ?? { en: i.upEn, th: i.upTh, qty: 0, sales: 0 };
        u.qty += i.qty; u.sales += i.upP * i.qty; ups.set(i.upEn, u);
      }
    }
  }
  return {
    total: os.reduce((a, o) => a + o.total, 0),
    orders: os.length,
    cups: os.reduce((a, o) => a + cups(o), 0),
    pending: os.filter(o => o.status === "pending").length,
    cancelled: gone.length,
    cancelledTotal: gone.reduce((a, o) => a + o.total, 0),
    byPay,
    avgWait: waits.length ? Math.round((waits.reduce((a, b) => a + b, 0) / waits.length) * 10) / 10 : null,
    maxWait: waits.length ? Math.max(...waits) : null,
    byItem: [...items.values()].sort((a, b) => b.qty - a.qty),
    byUpgrade: [...ups.values()].sort((a, b) => b.qty - a.qty),
  };
}

const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const stamp = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleDateString("en-CA") + " " + d.toLocaleTimeString("en-GB");
};

export function csvItems(os: Order[], event: string): string {
  const rows = [["event", "queue_no", "datetime", "done_at", "wait_min", "device", "customer", "payment", "status",
    "menu_en", "menu_th", "category", "sweetness_en", "sweetness_th", "upgrade_en", "upgrade_th",
    "base_price", "upgrade_price", "qty", "line_total", "milk"].join(",")];
  for (const o of sortQueue(os)) if (o.status !== "cancelled") for (const i of o.items)
    rows.push([event, label(o), stamp(o.createdAt), stamp(o.doneAt), o.waitMin, o.device, o.name, o.pay, o.status,
      i.en, i.th, i.cat, i.sweetEn, i.sweetTh, i.upEn, i.upTh, i.base, i.upP, i.qty, lineTotal(i), i.milkEn ?? ""].map(cell).join(","));
  return rows.join("\n");
}

export function csvOrders(os: Order[], event: string): string {
  const rows = [["event", "queue_no", "datetime", "done_at", "wait_min", "device", "customer", "payment", "status",
    "items", "cups", "total", "counted_total"].join(",")];
  for (const o of sortQueue(os))
    rows.push([event, label(o), stamp(o.createdAt), stamp(o.doneAt), o.waitMin, o.device, o.name, o.pay, o.status,
      o.items.map(i => `${i.qty}x ${i.en} / ${i.th} (${[i.sweetEn, i.milkEn, i.upEn].filter(Boolean).join(", ")})`).join("; "), cups(o), o.total, o.status === "cancelled" ? 0 : o.total]
      .map(cell).join(","));
  return rows.join("\n");
}

import { DEFAULT_EVENT } from "./menu";
import { orderTotal, waitMinutes, type Line, type Order, type Session, type Status } from "./model";

export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }

interface State {
  device: string;
  lastEvent: string;
  session: Session | null;
  orders: Order[];
  tempSeq: number;
}

const KEY = "matchaPOS.v2";

/** Everything this device knows, persisted locally so the booth survives reloads and outages. */
export class Store {
  s: State;
  constructor(private kv: KV, private uuid: () => string = () => crypto.randomUUID()) {
    let saved: Partial<State> = {};
    try { saved = JSON.parse(kv.getItem(KEY) ?? "{}"); } catch { /* corrupt or blocked storage */ }
    this.s = { device: "", lastEvent: DEFAULT_EVENT, session: null, orders: [], tempSeq: 0, ...saved };
  }

  save() { try { this.kv.setItem(KEY, JSON.stringify(this.s)); } catch { /* storage full or blocked */ } }

  get orders() { return this.s.orders; }
  get session() { return this.s.session; }

  setDevice(name: string) { this.s.device = name.trim(); this.save(); }

  /** Switch to a session. Orders of other sessions that still need syncing are kept until pushed. */
  setSession(sess: Session) {
    if (this.s.session?.id !== sess.id) {
      this.s.orders = this.s.orders.filter(o => o.sessionId === sess.id || !o.synced || o.dirty);
      this.s.tempSeq = 0;
    }
    this.s.session = sess;
    this.s.lastEvent = sess.eventName;
    this.save();
  }

  /** Orders shown on screen: the current session only. */
  visible(): Order[] { return this.s.orders.filter(o => o.sessionId === this.s.session?.id); }

  place(items: Line[], name: string, pay: string, now = new Date()): Order {
    if (!this.s.session) throw new Error("no session");
    const o: Order = {
      id: this.uuid(), sessionId: this.s.session.id, no: null, tempNo: ++this.s.tempSeq,
      device: this.s.device, name, pay, status: "pending", items, total: orderTotal(items),
      createdAt: now.toISOString(), doneAt: null, waitMin: null, synced: false, dirty: false,
    };
    this.s.orders.push(o);
    this.save();
    return o;
  }

  /** Move an order between pending, done and cancelled. Only "done" carries a finish time and wait. */
  setStatus(id: string, status: Status, now = new Date()) {
    const o = this.s.orders.find(x => x.id === id);
    if (!o || o.status === status) return;
    o.status = status;
    o.doneAt = status === "done" ? now.toISOString() : null;
    o.waitMin = status === "done" ? waitMinutes(o.createdAt, o.doneAt!) : null;
    // A status change on an unsynced order travels with the place call.
    if (o.synced) o.dirty = true;
    this.save();
  }

  markPlaced(id: string, no: number) {
    const o = this.s.orders.find(x => x.id === id);
    if (o) { o.no = no; o.synced = true; this.save(); }
  }

  markClean(id: string, sent: Pick<Order, "status" | "doneAt">) {
    const o = this.s.orders.find(x => x.id === id);
    // Only clear if nothing changed while the request was in flight.
    if (o && o.status === sent.status && o.doneAt === sent.doneAt) { o.dirty = false; this.save(); }
  }

  /** Merge the server's view of a session. Local edits not yet pushed win. */
  merge(sessionId: string, remote: Order[]) {
    const byId = new Map(this.s.orders.map(o => [o.id, o]));
    for (const r of remote) {
      const l = byId.get(r.id);
      if (!l) { this.s.orders.push({ ...r, synced: true, dirty: false }); continue; }
      l.no = r.no; l.synced = true;
      if (!l.dirty) Object.assign(l, { status: r.status, doneAt: r.doneAt, waitMin: r.waitMin });
    }
    const seen = new Set(remote.map(r => r.id));
    // Synced orders that vanished on the server (deleted there) disappear here too.
    this.s.orders = this.s.orders.filter(o => o.sessionId !== sessionId || !o.synced || seen.has(o.id));
    this.save();
  }

  pendingSync(): Order[] { return this.s.orders.filter(o => !o.synced || o.dirty); }
}

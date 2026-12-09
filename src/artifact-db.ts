import { isStaleSession, type Line, type Order, type Session, type Status } from "./model";
import type { Backend } from "./sync";

/*
 * Backend on the claude.ai Artifact database (the `db` capability).
 *
 * Layout:
 *   pos/current                      { sessionId, eventName, createdAt }  — the session every device follows
 *   sessions/<sid>                   { eventName, createdAt }
 *   sessions/<sid>/orders/<queueNo>  the order; the document id IS the queue number
 *
 * The store has no transactions, so a queue number is claimed like a seat:
 * take a short lease on orders/<n>, read it, write only if nobody owns it,
 * otherwise try n+1. Two devices can never both own the same number.
 */

// Minimal shapes of the platform API this file uses (see the db type definitions).
export interface DocSnap { id: string; exists: boolean; data(): Record<string, unknown> | undefined }
export interface QuerySnap { docs: DocSnap[] }
export interface DocRef {
  get(): Promise<DocSnap>;
  set(d: Record<string, unknown>): Promise<void>;
  update(d: Record<string, unknown>): Promise<void>;
  acquire(o: { holder: string; ttlMs?: number }): Promise<{ acquired: boolean }>;
  onSnapshot(next: (s: DocSnap) => void, err?: (e: unknown) => void): () => void;
}
export interface Query {
  where(f: string, op: string, v: unknown): Query;
  orderBy(f: string, dir?: "asc" | "desc"): Query;
  limit(n: number): Query;
  get(): Promise<QuerySnap>;
  onSnapshot(next: (s: QuerySnap) => void, err?: (e: unknown) => void): () => void;
}
export interface CollRef extends Query { doc(id: string): DocRef }
export interface DB { doc(p: string): DocRef; collection(p: string): CollRef }

const LEASE_MS = 5000;
const MAX_TRIES = 50;

function toOrder(sessionId: string, d: Record<string, unknown>): Order {
  return {
    id: d.id as string, sessionId, no: d.queueNo as number, tempNo: 0,
    device: (d.device as string) ?? "", name: (d.customer as string) ?? "", pay: d.pay as string,
    status: d.status as Status, items: d.items as Line[], total: d.total as number,
    createdAt: d.createdAt as string, doneAt: (d.doneAt as string | null) ?? null,
    waitMin: (d.waitMin as number | null) ?? null, synced: true, dirty: false,
  };
}

/** A lease alone can leave an empty document behind; only bodies with an order id are orders. */
const isOrder = (s: DocSnap) => s.exists && typeof s.data()?.id === "string";

export class ArtifactDbBackend implements Backend {
  constructor(
    private db: DB, private uuid: () => string = () => crypto.randomUUID(),
    private clock: () => Date = () => new Date(),
  ) {}

  private orders(sid: string) { return this.db.collection(`sessions/${sid}/orders`); }

  async currentSession(): Promise<Session | null> {
    const s = await this.db.doc("pos/current").get();
    const d = s.data();
    return s.exists && d?.sessionId
      ? { id: d.sessionId as string, eventName: d.eventName as string, createdAt: d.createdAt as string }
      : null;
  }

  async startSession(eventName: string): Promise<Session> {
    const s: Session = { id: this.uuid(), eventName, createdAt: this.clock().toISOString() };
    await this.db.doc(`sessions/${s.id}`).set({ eventName, createdAt: s.createdAt });
    await this.db.doc("pos/current").set({ sessionId: s.id, eventName, createdAt: s.createdAt });
    return s;
  }

  async listSessions(): Promise<Session[]> {
    const snap = await this.db.collection("sessions").orderBy("createdAt", "desc").limit(14).get();
    return snap.docs.filter(d => typeof d.data()?.createdAt === "string")
      .map(d => ({ id: d.id, eventName: d.data()!.eventName as string, createdAt: d.data()!.createdAt as string }));
  }

  /** No server clock here, so a short lease on pos/current keeps two devices from both starting the day. */
  async rolloverSession(eventName: string): Promise<Session> {
    const lease = await this.db.doc("pos/current").acquire({ holder: this.uuid(), ttlMs: LEASE_MS });
    const cur = await this.currentSession();
    if (cur && !isStaleSession(cur, this.clock())) return cur;       // someone else already did
    if (!lease.acquired) return cur ?? this.startSession(eventName); // mid-rollover elsewhere: retry on the next poll
    return this.startSession(cur?.eventName ?? eventName);
  }

  async placeOrder(o: Order): Promise<number> {
    const col = this.orders(o.sessionId);
    // A retry after a lost response must not take a second number.
    const mine = await col.where("id", "==", o.id).limit(1).get();
    if (mine.docs.length) return mine.docs[0].data()!.queueNo as number;

    const top = await col.orderBy("queueNo", "desc").limit(1).get();
    let n = ((top.docs.find(isOrder)?.data()?.queueNo as number | undefined) ?? 0) + 1;
    for (let i = 0; i < MAX_TRIES; i++, n++) {
      const ref = col.doc(String(n));
      const lease = await ref.acquire({ holder: o.id, ttlMs: LEASE_MS });
      if (!lease.acquired) continue;              // another device is claiming n right now
      const cur = await ref.get();
      if (isOrder(cur)) {
        if (cur.data()!.id === o.id) return n;
        continue;                                 // already taken
      }
      await ref.set({
        id: o.id, queueNo: n, device: o.device, customer: o.name, pay: o.pay, status: o.status,
        items: o.items, total: o.total, createdAt: o.createdAt, doneAt: o.doneAt, waitMin: o.waitMin,
      });
      return n;
    }
    throw new Error("could not claim a queue number");
  }

  async updateStatus(o: Order) {
    await this.orders(o.sessionId).doc(String(o.no)).update({ status: o.status, doneAt: o.doneAt, waitMin: o.waitMin });
  }

  async listOrders(sessionId: string) {
    const snap = await this.orders(sessionId).get();
    return snap.docs.filter(isOrder).map(d => toOrder(sessionId, d.data()!));
  }

  /** Live updates: follow pos/current, and the orders of whichever session it names. */
  subscribe(onChange: () => void) {
    let sid: string | null = null;
    let unOrders: (() => void) | null = null;
    const unCurrent = this.db.doc("pos/current").onSnapshot(s => {
      const next = (s.exists && (s.data()?.sessionId as string)) || null;
      if (next !== sid) {
        unOrders?.();
        sid = next;
        unOrders = sid ? this.orders(sid).onSnapshot(() => onChange(), () => {}) : null;
      }
      onChange();
    }, () => {});
    return () => { unCurrent(); unOrders?.(); };
  }
}

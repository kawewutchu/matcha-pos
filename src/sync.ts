import { isStaleSession, type Order, type Session } from "./model";
import type { Store } from "./store";

/** What the app needs from the server. Implemented for Supabase in supabase.ts. */
export interface Backend {
  currentSession(): Promise<Session | null>;
  startSession(eventName: string): Promise<Session>;
  /**
   * Called when the open session belongs to an earlier selling day. Starts a new session
   * (same event name) unless another device already did, and returns the one to use.
   */
  rolloverSession(eventName: string): Promise<Session>;
  /** Recent sessions, newest first, so earlier days can still be looked at. */
  listSessions(): Promise<Session[]>;
  /** Returns the shared queue number. Idempotent per order id. */
  placeOrder(o: Order): Promise<number>;
  updateStatus(o: Order): Promise<void>;
  listOrders(sessionId: string): Promise<Order[]>;
  /** Calls onChange whenever another device changes something. Returns unsubscribe. */
  subscribe(onChange: () => void): () => void;
}

export type SyncState = { online: boolean; waiting: number };

/**
 * Keeps the local store and the server in step.
 * Offline: orders get a temporary T-n number and queue up; every flush retries them
 * in creation order, so real numbers follow the order customers paid in.
 */
export class Sync {
  online = false;
  private running: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private unsub: (() => void) | null = null;

  constructor(
    private store: Store, private api: Backend, private onChange: () => void, private pollMs = 10000,
    private opts: { clock?: () => Date; onSession?: (s: Session) => void } = {},
  ) {}

  listSessions() { return this.api.listSessions(); }
  ordersOf(sessionId: string) { return this.api.listOrders(sessionId); }

  state(): SyncState { return { online: this.online, waiting: this.store.pendingSync().length }; }

  start() {
    this.unsub = this.api.subscribe(() => void this.run());
    this.timer = setInterval(() => void this.run(), this.pollMs);
    return this.run();
  }

  stop() { this.unsub?.(); if (this.timer) clearInterval(this.timer); }

  /** Push then pull. Concurrent calls coalesce into one extra run. */
  run(): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      await null;                           // register as running before any callback can re-enter
      do { this.again = false; await this.once(); } while (this.again);
    })().finally(() => { this.running = null; });
    return this.running;
  }

  async startSession(eventName: string) {
    await this.push();                      // finish the old session's orders first
    const s = await this.api.startSession(eventName);
    this.store.setSession(s);
    this.onChange();
    await this.run();
  }

  private async once() {
    try {
      await this.push();
      let s = await this.api.currentSession();
      // A new selling day starts a fresh queue on every device; the server decides who creates it.
      if (s && isStaleSession(s, (this.opts.clock ?? (() => new Date()))())) s = await this.api.rolloverSession(s.eventName);
      if (s) {
        const before = this.store.session?.id;
        this.store.setSession(s);
        if (before && before !== s.id) this.opts.onSession?.(s);
      }
      if (this.store.session) this.store.merge(this.store.session.id, await this.api.listOrders(this.store.session.id));
      this.online = true;
    } catch {
      this.online = false;
    }
    this.onChange();
  }

  private async push() {
    const todo = this.store.pendingSync().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const o of todo) {
      if (!o.synced) {
        const no = await this.api.placeOrder(o);
        this.store.markPlaced(o.id, no);
      } else if (o.dirty) {
        const sent = { status: o.status, doneAt: o.doneAt };
        await this.api.updateStatus(o);
        this.store.markClean(o.id, sent);
      }
      this.onChange();
    }
  }
}

/** Resolve with the order's real number if the server answers within ms, else null. */
export async function waitForNumber(sync: Sync, store: Store, id: string, ms: number): Promise<number | null> {
  await Promise.race([sync.run(), new Promise(r => setTimeout(r, ms))]);
  return store.orders.find(o => o.id === id)?.no ?? null;
}

import { isStaleSession, type Order, type Session } from "../src/model";
import type { Backend } from "../src/sync";
import { Store, type KV } from "../src/store";

/** In-memory stand-in for Supabase, shared between simulated devices. */
export class FakeServer {
  sessions: (Session & { closed: boolean; next: number })[] = [];
  orders: Order[] = [];
  offline = false;
  /** Server clock; tests move it to simulate a new day. */
  clock: () => Date = () => new Date();
  listeners = new Set<() => void>();
  private n = 0;

  private guard() { if (this.offline) throw new Error("offline"); }
  private notify() { this.listeners.forEach(f => f()); }

  backend(): Backend {
    return {
      currentSession: async () => {
        this.guard();
        const s = [...this.sessions].reverse().find(x => !x.closed);
        return s ? { id: s.id, eventName: s.eventName, createdAt: s.createdAt } : null;
      },
      startSession: async (eventName) => {
        this.guard();
        this.sessions.forEach(s => (s.closed = true));
        const s = { id: `s${++this.n}`, eventName, createdAt: this.clock().toISOString(), closed: false, next: 0 };
        this.sessions.push(s);
        this.notify();
        return { id: s.id, eventName, createdAt: s.createdAt };
      },
      listSessions: async () => {
        this.guard();
        return [...this.sessions].reverse().map(x => ({ id: x.id, eventName: x.eventName, createdAt: x.createdAt }));
      },
      rolloverSession: async (eventName) => {
        this.guard();
        const cur = [...this.sessions].reverse().find(x => !x.closed);
        if (cur && !isStaleSession(cur, this.clock())) return { id: cur.id, eventName: cur.eventName, createdAt: cur.createdAt };
        this.sessions.forEach(x => (x.closed = true));
        const s = { id: `s${++this.n}`, eventName: cur?.eventName ?? eventName, createdAt: this.clock().toISOString(), closed: false, next: 0 };
        this.sessions.push(s);
        this.notify();
        return { id: s.id, eventName: s.eventName, createdAt: s.createdAt };
      },
      placeOrder: async (o) => {
        this.guard();
        const ex = this.orders.find(x => x.id === o.id);
        if (ex) return ex.no!;
        const s = this.sessions.find(x => x.id === o.sessionId)!;
        const no = ++s.next;
        this.orders.push({ ...structuredClone(o), no, synced: true, dirty: false });
        this.notify();
        return no;
      },
      updateStatus: async (o) => {
        this.guard();
        Object.assign(this.orders.find(x => x.id === o.id)!, { status: o.status, doneAt: o.doneAt, waitMin: o.waitMin });
        this.notify();
      },
      listOrders: async (sid) => { this.guard(); return structuredClone(this.orders.filter(o => o.sessionId === sid)); },
      subscribe: (f) => { this.listeners.add(f); return () => this.listeners.delete(f); },
    };
  }
}

export function memKV(): KV {
  const m = new Map<string, string>();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

let ids = 0;
export const newStore = (kv = memKV()) => new Store(kv, () => `o${++ids}`);

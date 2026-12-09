import type { CollRef, DB, DocRef, DocSnap, QuerySnap, Query } from "../src/artifact-db";

/** In-memory model of the Artifact db: last-writer-wins docs, leases, simple queries. Random delays expose races. */
export class FakeDb {
  docs = new Map<string, Record<string, unknown>>();
  leases = new Map<string, { holder: string; until: number }>();
  listeners = new Set<() => void>();
  offline = false;
  constructor(private maxDelay = 5) {}

  private async tick() {
    await new Promise(r => setTimeout(r, Math.random() * this.maxDelay));
    if (this.offline) throw { code: "unavailable", message: "offline" };
  }
  private notify() { this.listeners.forEach(f => f()); }
  private snap(path: string): DocSnap {
    const d = this.docs.get(path);
    return { id: path.split("/").pop()!, exists: !!d, data: () => (d ? structuredClone(d) : undefined) };
  }

  api(): DB {
    const fake = this;
    const docRef = (path: string): DocRef => ({
      async get() { await fake.tick(); return fake.snap(path); },
      async set(d) { await fake.tick(); fake.docs.set(path, structuredClone(d)); fake.notify(); },
      async update(d) {
        await fake.tick();
        const cur = fake.docs.get(path);
        if (!cur) throw { code: "invalid_argument", message: "missing" };
        fake.docs.set(path, { ...cur, ...structuredClone(d) }); fake.notify();
      },
      async acquire({ holder, ttlMs = 30000 }) {
        await fake.tick();
        const l = fake.leases.get(path), now = Date.now();
        if (l && l.until > now && l.holder !== holder) return { acquired: false };
        fake.leases.set(path, { holder, until: now + ttlMs });
        if (!fake.docs.has(path)) fake.docs.set(path, {});      // a lease can create an empty doc
        return { acquired: true };
      },
      onSnapshot(next) {
        const f = () => next(fake.snap(path));
        fake.listeners.add(f); setTimeout(f, 0);
        return () => fake.listeners.delete(f);
      },
    });
    function select(coll: string, filters: [string, unknown][], order?: [string, string], lim?: number): QuerySnap {
      const depth = coll.split("/").length + 1;
      let docs = [...fake.docs.keys()]
        .filter(p => p.startsWith(coll + "/") && p.split("/").length === depth)
        .sort()
        .map(p => fake.snap(p))
        .filter(s => filters.every(([f, v]) => s.data()![f] === v));
      if (order) {
        const [f, dir] = order;
        docs = docs.sort((a, b) => {
          const x = a.data()![f] as number | string | undefined, y = b.data()![f] as number | string | undefined;
          if (x == null) return 1; if (y == null) return -1;
          return (x < y ? -1 : x > y ? 1 : 0) * (dir === "desc" ? -1 : 1);
        });
      }
      return { docs: lim ? docs.slice(0, lim) : docs };
    }
    const queryImpl = (coll: string, filters: [string, unknown][] = [], order?: [string, string], lim?: number): Query => ({
      where: (f, _op, v) => queryImpl(coll, [...filters, [f, v]], order, lim),
      orderBy: (f, dir = "asc") => queryImpl(coll, filters, [f, dir], lim),
      limit: n => queryImpl(coll, filters, order, n),
      async get() { await fake.tick(); return select(coll, filters, order, lim); },
      onSnapshot(next) {
        const f = () => next(select(coll, filters, order, lim));
        fake.listeners.add(f); setTimeout(f, 0);
        return () => fake.listeners.delete(f);
      },
    });
    return {
      doc: docRef,
      collection: (coll: string): CollRef => Object.assign(queryImpl(coll), { doc: (id: string) => docRef(`${coll}/${id}`) }),
    };
  }
}

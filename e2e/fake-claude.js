// Stand-in for the claude.ai viewer's `window.claude` with the db, user and downloads capabilities,
// backed by the mock server so separate browser contexts share one store. Snapshots poll.
(() => {
  const call = body => fetch("/__db", { method: "POST", body: JSON.stringify(body) })
    .then(r => r.json()).then(r => { if (r.error) throw r.error; return r.result; });
  const snap = (path, d) => ({ id: path.split("/").pop(), exists: !!d, data: () => d ?? undefined, metadata: {} });
  const poll = (read, next) => {
    let stop = false;
    const tick = async () => { if (stop) return; try { next(await read()); } catch {} setTimeout(tick, 500); };
    setTimeout(tick, 0);
    return () => { stop = true; };
  };
  const docRef = path => ({
    id: path.split("/").pop(), path,
    get: async () => snap(path, await call({ op: "get", path })),
    set: data => call({ op: "set", path, data }),
    update: data => call({ op: "update", path, data }),
    acquire: o => call({ op: "acquire", path, ...o }),
    onSnapshot(next) { return poll(async () => snap(path, await call({ op: "get", path })), next); },
  });
  const query = (coll, filters = [], order = null, limit = 0) => {
    const read = async () => {
      const docs = (await call({ op: "query", coll, filters, order, limit })).map(([p, d]) => snap(p, d));
      return { docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: {} };
    };
    return {
      where: (f, _op, v) => query(coll, [...filters, [f, v]], order, limit),
      orderBy: (f, dir = "asc") => query(coll, filters, [f, dir], limit),
      limit: n => query(coll, filters, order, n),
      get: read,
      onSnapshot(next) { return poll(read, next); },
    };
  };
  const caps = {
    db: { doc: docRef, collection: c => Object.assign(query(c), { path: c, doc: id => docRef(`${c}/${id}`) }) },
    user: { can: async () => true },
    downloads: { save: async ({ filename, data }) => { window.__saved = { filename, data }; return {}; } },
  };
  window.claude = { use: async name => caps[name] ?? null };
})();

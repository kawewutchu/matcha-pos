// Minimal stand-in for Supabase's REST API (PostgREST), enough for the POS e2e tests.
// Realtime is not mocked; the app is run with VITE_REALTIME=off and a short poll.
import http from "node:http";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const PORT = Number(process.env.MOCK_PORT || 54399);
let db;
// Artifact-db stand-in: docs by path, leases (a lease may leave an empty doc, as on the platform).
let docs, leases;
const reset = () => { db = { sessions: [], orders: [] }; docs = new Map(); leases = new Map(); };
reset();

const send = (res, code, body) => {
  res.writeHead(code, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
  });
  res.end(body === undefined ? "" : JSON.stringify(body));
};
const filter = (rows, q) => rows.filter(r => [...q].every(([k, v]) => {
  if (["select", "order", "limit"].includes(k)) return true;
  if (v === "is.null") return r[k] == null;
  if (v.startsWith("eq.")) return String(r[k]) === v.slice(3);
  return true;
}));
const sortBy = (rows, order) => {
  if (!order) return rows;
  const [col, dir] = order.split(".");
  return rows.slice().sort((a, b) => (a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0) * (dir === "desc" ? -1 : 1));
};

http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return send(res, 204);
  const url = new URL(req.url, "http://x");
  let body = "";
  for await (const c of req) body += c;
  const json = body ? JSON.parse(body) : {};
  const p = url.pathname;

  if (p === "/__reset") { reset(); return send(res, 200, {}); }
  if (p === "/__state") return send(res, 200, db);
  if (p === "/__age_session") {                       // pretend the open session was started two days ago
    const open = db.sessions.find(x => !x.closed_at);
    if (open) open.created_at = new Date(Date.now() - 2 * 86400_000).toISOString();
    return send(res, 200, {});
  }
  if (p === "/__docs") return send(res, 200, Object.fromEntries(docs));
  if (p === "/artifact") {
    // Wrap the page the way the Artifact host does.
    const page = readFileSync("artifact/matcha-pos.html", "utf8");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(`<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>[hidden]{display:none!important}</style></head><body>${page}</body></html>`);
  }
  if (p === "/__db") {
    const { op, path, data, holder, ttlMs, coll, filters = [], order, limit } = json;
    const ok = result => send(res, 200, { result: result ?? null });
    if (op === "get") return ok(docs.get(path));
    if (op === "set") { docs.set(path, data); return ok(); }
    if (op === "update") {
      if (!docs.has(path)) return send(res, 200, { error: { code: "invalid_argument", message: "missing" } });
      docs.set(path, { ...docs.get(path), ...data }); return ok();
    }
    if (op === "acquire") {
      const l = leases.get(path), now = Date.now();
      if (l && l.until > now && l.holder !== holder) return ok({ acquired: false });
      leases.set(path, { holder, until: now + (ttlMs || 30000) });
      if (!docs.has(path)) docs.set(path, {});
      return ok({ acquired: true });
    }
    if (op === "query") {
      const depth = coll.split("/").length + 1;
      let rows = [...docs.entries()].filter(([k]) => k.startsWith(coll + "/") && k.split("/").length === depth)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .filter(([, d]) => filters.every(([f, v]) => d[f] === v));
      if (order) rows.sort(([, a], [, b]) => a[order[0]] == null ? 1 : b[order[0]] == null ? -1 : (a[order[0]] < b[order[0]] ? -1 : a[order[0]] > b[order[0]] ? 1 : 0) * (order[1] === "desc" ? -1 : 1));
      return ok(limit ? rows.slice(0, limit) : rows);
    }
  }

  if (p === "/rest/v1/rpc/start_session") {
    db.sessions.forEach(s => (s.closed_at ??= new Date().toISOString()));
    const s = { id: randomUUID(), event_name: json.p_event, created_at: new Date().toISOString(), closed_at: null, next_no: 0 };
    db.sessions.push(s);
    return send(res, 200, s);
  }
  if (p === "/rest/v1/rpc/ensure_day_session") {
    const day = t => new Date(new Date(t).getTime() - 4 * 3600_000).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    const open = db.sessions.filter(x => !x.closed_at).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
    if (open && day(open.created_at) >= day(Date.now())) return send(res, 200, open);
    db.sessions.forEach(x => (x.closed_at ??= new Date().toISOString()));
    const s = { id: randomUUID(), event_name: json.p_event || open?.event_name || "Matcha", created_at: new Date().toISOString(), closed_at: null, next_no: 0 };
    db.sessions.push(s);
    return send(res, 200, s);
  }
  if (p === "/rest/v1/rpc/place_order") {
    const ex = db.orders.find(o => o.id === json.p_id);
    if (ex) return send(res, 200, ex.queue_no);
    const s = db.sessions.find(x => x.id === json.p_session);
    if (!s) return send(res, 400, { message: "session not found" });
    const n = ++s.next_no;
    db.orders.push({ id: json.p_id, session_id: s.id, queue_no: n, device: json.p_device, customer: json.p_customer,
      pay: json.p_pay, status: json.p_status, items: json.p_items, total: json.p_total, created_at: json.p_created_at,
      done_at: json.p_done_at, wait_min: json.p_wait_min });
    return send(res, 200, n);
  }
  const table = p.match(/^\/rest\/v1\/(sessions|orders)$/)?.[1];
  if (table && req.method === "GET") {
    let rows = sortBy(filter(db[table], url.searchParams), url.searchParams.get("order"));
    if (url.searchParams.get("limit")) rows = rows.slice(0, +url.searchParams.get("limit"));
    return send(res, 200, rows);
  }
  if (table === "orders" && req.method === "PATCH") {
    const rows = filter(db.orders, url.searchParams);
    rows.forEach(r => Object.assign(r, json));
    return send(res, 204);
  }
  send(res, 404, { message: `no mock for ${req.method} ${p}` });
}).listen(PORT, "127.0.0.1", () => console.log(`mock supabase on ${PORT}`));

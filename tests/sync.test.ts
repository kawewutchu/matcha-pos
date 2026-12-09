import { beforeEach, describe, expect, it } from "vitest";
import type { Line } from "../src/model";
import { Sync, waitForNumber } from "../src/sync";
import { FakeServer, memKV, newStore } from "./fake";
import { Store } from "../src/store";

const item: Line = { en: "Cocoa", th: "โกโก้", cat: "Tea / Cocoa / Milk", base: 70, sweetEn: "Regular 100%", sweetTh: "หวานปกติ", upEn: "", upTh: "", upP: 0, qty: 1 };

async function device(server: FakeServer, name: string) {
  const store = newStore();
  store.setDevice(name);
  const sync = new Sync(store, server.backend(), () => {}, 60_000);
  await sync.start();
  return { store, sync };
}

describe("shared queue", () => {
  let server: FakeServer;
  beforeEach(async () => {
    server = new FakeServer();
    await server.backend().startSession("Matcha @central ลำปาง");
  });

  it("issues one sequence across devices and shows every order everywhere", async () => {
    const a = await device(server, "Front");
    const b = await device(server, "Back");
    const o1 = a.store.place([item], "", "Cash");
    expect(await waitForNumber(a.sync, a.store, o1.id, 1000)).toBe(1);
    const o2 = b.store.place([item], "", "Cash");
    expect(await waitForNumber(b.sync, b.store, o2.id, 1000)).toBe(2);
    const o3 = a.store.place([item], "", "Cash");
    expect(await waitForNumber(a.sync, a.store, o3.id, 1000)).toBe(3);
    await a.sync.run(); await b.sync.run();
    expect(a.store.visible().map(o => o.no).sort()).toEqual([1, 2, 3]);
    expect(b.store.visible().map(o => o.no).sort()).toEqual([1, 2, 3]);
    expect(b.store.visible().find(o => o.no === 1)!.device).toBe("Front");
  });

  it("realtime notification pulls another device's order", async () => {
    const a = await device(server, "Front");
    const b = await device(server, "Back");
    a.sync.stop(); b.sync.stop();
    a.sync.start(); b.sync.start();
    const o = a.store.place([item], "", "Cash");
    await a.sync.run();
    await b.sync.run(); // the fake fires listeners synchronously; this settles the triggered run
    expect(b.store.visible().map(x => x.id)).toContain(o.id);
    a.sync.stop(); b.sync.stop();
  });

  it("completing on one device updates the other with wait time", async () => {
    const a = await device(server, "Front");
    const b = await device(server, "Back");
    const o = a.store.place([item], "", "Cash", new Date(Date.now() - 4 * 60000));
    await a.sync.run(); await b.sync.run();
    b.store.setStatus(o.id, "done");
    await b.sync.run(); await a.sync.run();
    const seen = a.store.visible().find(x => x.id === o.id)!;
    expect(seen.status).toBe("done");
    expect(seen.waitMin).toBe(4);
  });
});

describe("new selling day", () => {
  const at = (iso: string) => () => new Date(iso);
  async function dayDevice(server: FakeServer, name: string, clock: () => Date) {
    const store = newStore();
    store.setDevice(name);
    const seen: string[] = [];
    const sync = new Sync(store, server.backend(), () => {}, 60_000, { clock, onSession: s => seen.push(s.id) });
    await sync.start();
    return { store, sync, seen };
  }

  it("moves every device to a fresh queue #1, keeps the event name, and leaves yesterday on the server", async () => {
    const server = new FakeServer();
    server.clock = at("2026-10-23T11:00:00Z");                    // 18:00 on the 23rd
    const day1 = await server.backend().startSession("Matcha @central ลำปาง");
    const a = await dayDevice(server, "Front", server.clock);
    const b = await dayDevice(server, "Back", server.clock);
    const o = a.store.place([item], "", "Cash");
    expect(await waitForNumber(a.sync, a.store, o.id, 1000)).toBe(1);
    await b.sync.run();
    expect(b.store.visible()).toHaveLength(1);

    server.clock = at("2026-10-24T03:00:00Z");                    // 10:00 the next day
    const aNew = new Sync(a.store, server.backend(), () => {}, 60_000, { clock: server.clock, onSession: s => a.seen.push(s.id) });
    const bNew = new Sync(b.store, server.backend(), () => {}, 60_000, { clock: server.clock, onSession: s => b.seen.push(s.id) });
    await Promise.all([aNew.run(), bNew.run()]);                  // both notice at once

    expect(server.sessions).toHaveLength(2);                      // only one new session was created
    expect(server.sessions[0].closed).toBe(true);
    const today = server.sessions[1];
    expect(today.eventName).toBe("Matcha @central ลำปาง");
    expect(a.store.session!.id).toBe(today.id);
    expect(b.store.session!.id).toBe(today.id);
    expect(a.store.visible()).toHaveLength(0);                    // yesterday's order is gone from the screen
    expect(b.store.visible()).toHaveLength(0);
    expect(a.seen).toEqual([today.id]);
    expect(server.orders.find(x => x.id === o.id)!.sessionId).toBe(day1.id);   // and still stored

    const next = b.store.place([item], "", "Cash");
    expect(await waitForNumber(bNew, b.store, next.id, 1000)).toBe(1);
  });

  it("yesterday's session and orders stay reachable for looking back", async () => {
    const server = new FakeServer();
    server.clock = at("2026-10-23T11:00:00Z");
    const day1 = await server.backend().startSession("E");
    const a = await dayDevice(server, "Front", server.clock);
    const o = a.store.place([item], "", "Cash");
    await waitForNumber(a.sync, a.store, o.id, 1000);
    server.clock = at("2026-10-24T03:00:00Z");
    const next = new Sync(a.store, server.backend(), () => {}, 60_000, { clock: server.clock });
    await next.run();
    const list = await next.listSessions();
    expect(list.map(x => x.id)).toEqual([a.store.session!.id, day1.id]);          // newest first
    expect((await next.ordersOf(day1.id)).map(x => x.id)).toEqual([o.id]);
  });

  it("does not split a late-night round: 03:59 is still the same selling day", async () => {
    const server = new FakeServer();
    server.clock = at("2026-10-23T11:00:00Z");
    await server.backend().startSession("E");
    server.clock = at("2026-10-23T20:59:00Z");                    // 03:59 the next morning
    const a = await dayDevice(server, "Front", server.clock);
    expect(server.sessions).toHaveLength(1);
    expect(a.seen).toEqual([]);
  });

  it("a device that was offline overnight sends yesterday's orders to yesterday, then joins today", async () => {
    const server = new FakeServer();
    server.clock = at("2026-10-23T11:00:00Z");
    const day1 = await server.backend().startSession("E");
    const a = await dayDevice(server, "Front", server.clock);
    server.offline = true;
    const late = a.store.place([item], "", "Cash");               // taken at 18:00, never reached the server
    server.clock = at("2026-10-24T03:00:00Z");
    server.offline = false;
    const back = new Sync(a.store, server.backend(), () => {}, 60_000, { clock: server.clock });
    await back.run();
    expect(server.orders.find(x => x.id === late.id)).toMatchObject({ sessionId: day1.id, no: 1 });
    expect(a.store.session!.id).not.toBe(day1.id);
    expect(a.store.visible()).toHaveLength(0);
    expect(a.store.pendingSync()).toHaveLength(0);
  });
});

describe("cancelling", () => {
  it("a cancel on one device reaches the other, can be undone, and never gets a wait time", async () => {
    const server = new FakeServer();
    await server.backend().startSession("E");
    const a = await device(server, "Front");
    const b = await device(server, "Back");
    const o = a.store.place([item], "", "Cash");
    await a.sync.run(); await b.sync.run();

    b.store.setStatus(o.id, "cancelled");
    await b.sync.run(); await a.sync.run();
    expect(a.store.visible()[0]).toMatchObject({ status: "cancelled", doneAt: null, waitMin: null });
    expect(server.orders[0].status).toBe("cancelled");

    a.store.setStatus(o.id, "pending");
    await a.sync.run(); await b.sync.run();
    expect(b.store.visible()[0].status).toBe("pending");
  });

  it("an order cancelled before it ever reached the server is stored as cancelled and keeps its place in the sequence", async () => {
    const server = new FakeServer();
    await server.backend().startSession("E");
    const a = await device(server, "Front");
    server.offline = true;
    const t = a.store.place([item], "", "Cash");
    a.store.setStatus(t.id, "cancelled");
    server.offline = false;
    await a.sync.run();
    expect(server.orders[0]).toMatchObject({ no: 1, status: "cancelled" });
    const next = a.store.place([item], "", "Cash");
    expect(await waitForNumber(a.sync, a.store, next.id, 1000)).toBe(2);
  });
});

describe("offline fallback", () => {
  it("uses T-n numbers offline, then gets real numbers in order when back", async () => {
    const server = new FakeServer();
    await server.backend().startSession("E");
    const a = await device(server, "Front");
    const b = await device(server, "Back");

    server.offline = true;
    const t1 = a.store.place([item], "", "Cash", new Date("2026-10-22T10:00:00Z"));
    const t2 = a.store.place([item], "", "Cash", new Date("2026-10-22T10:01:00Z"));
    expect(await waitForNumber(a.sync, a.store, t1.id, 200)).toBeNull();
    expect(a.sync.online).toBe(false);
    expect([t1.tempNo, t2.tempNo]).toEqual([1, 2]);
    a.store.setStatus(t1.id, "done", new Date("2026-10-22T10:03:00Z"));   // finished while offline
    expect(a.sync.state().waiting).toBe(2);

    server.offline = false;
    const live = b.store.place([item], "", "Cash");
    await b.sync.run();
    await a.sync.run();
    expect(a.sync.online).toBe(true);
    expect(a.sync.state().waiting).toBe(0);
    expect(live.no).toBe(1);
    const got = a.store.visible();
    expect(got.find(o => o.id === t1.id)).toMatchObject({ no: 2, status: "done", waitMin: 3 });
    expect(got.find(o => o.id === t2.id)!.no).toBe(3);
    expect(server.orders.find(o => o.id === t1.id)).toMatchObject({ status: "done", waitMin: 3 });
  });

  it("retrying a place that already succeeded does not take a second number", async () => {
    const server = new FakeServer();
    const api = server.backend();
    const s = await api.startSession("E");
    const store = newStore();
    store.setSession(s);
    const o = store.place([item], "", "Cash");
    expect(await api.placeOrder(o)).toBe(1);
    expect(await api.placeOrder(o)).toBe(1);   // response lost, device retries
    expect(server.sessions[0].next).toBe(1);
  });

  it("keeps unsynced orders across a reload", async () => {
    const kv = memKV();
    const server = new FakeServer();
    const s = await server.backend().startSession("E");
    const before = new Store(kv);
    before.setSession(s);
    const o = before.place([item], "Min", "Cash");
    const after = new Store(kv);
    expect(after.pendingSync().map(x => x.id)).toEqual([o.id]);
    const sync = new Sync(after, server.backend(), () => {}, 60_000);
    await sync.run();
    expect(after.visible()[0].no).toBe(1);
  });

  it("does not let a stale pull undo a local change that has not been pushed", async () => {
    const server = new FakeServer();
    await server.backend().startSession("E");
    const a = await device(server, "Front");
    const o = a.store.place([item], "", "Cash");
    await a.sync.run();
    server.offline = true;
    a.store.setStatus(o.id, "done");
    a.store.merge(a.store.session!.id, structuredClone(server.orders));   // server still says pending
    expect(a.store.visible()[0].status).toBe("done");
  });
});

describe("sessions", () => {
  it("new session restarts numbering at 1 on every device", async () => {
    const server = new FakeServer();
    await server.backend().startSession("Day 1");
    const a = await device(server, "Front");
    const b = await device(server, "Back");
    a.store.place([item], "", "Cash");
    await a.sync.run();
    await a.sync.startSession("Matcha @central ลำปาง");
    await b.sync.run();
    expect(b.store.session!.eventName).toBe("Matcha @central ลำปาง");
    expect(b.store.visible()).toHaveLength(0);
    const o = b.store.place([item], "", "Cash");
    expect(await waitForNumber(b.sync, b.store, o.id, 1000)).toBe(1);
    expect(a.store.s.lastEvent).toBe("Matcha @central ลำปาง");
  });

  it("an order made offline before a new session still lands in its own session", async () => {
    const server = new FakeServer();
    const day1 = await server.backend().startSession("Day 1");
    const a = await device(server, "Front");
    const b = await device(server, "Back");
    server.offline = true;
    const late = a.store.place([item], "", "Cash");
    server.offline = false;
    await b.sync.startSession("Day 2");
    await a.sync.run();
    expect(server.orders.find(o => o.id === late.id)).toMatchObject({ sessionId: day1.id, no: 1 });
    expect(a.store.session!.eventName).toBe("Day 2");
    expect(a.store.visible()).toHaveLength(0);
    expect(a.store.pendingSync()).toHaveLength(0);
  });
});

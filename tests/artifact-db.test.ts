import { describe, expect, it } from "vitest";
import { ArtifactDbBackend } from "../src/artifact-db";
import type { Line } from "../src/model";
import { Sync, waitForNumber } from "../src/sync";
import { FakeDb } from "./fake-db";
import { newStore } from "./fake";

const item: Line = { en: "Cocoa", th: "โกโก้", cat: "Tea / Cocoa / Milk", base: 70, sweetEn: "Regular 100%", sweetTh: "หวานปกติ", upEn: "", upTh: "", upP: 0, qty: 1 };

async function device(db: FakeDb, name: string) {
  const store = newStore();
  store.setDevice(name);
  const sync = new Sync(store, new ArtifactDbBackend(db.api()), () => {}, 60_000);
  await sync.start();
  return { store, sync };
}

describe("artifact db: new selling day", () => {
  it("two devices noticing the new day at once start exactly one new session", async () => {
    const db = new FakeDb(6);
    let now = new Date("2026-10-23T11:00:00Z");
    const clock = () => now;
    const mk = () => new ArtifactDbBackend(db.api(), undefined, clock);
    await mk().startSession("Matcha @central ลำปาง");
    const a = mk(), b = mk(), c = mk();
    now = new Date("2026-10-24T03:00:00Z");
    const got = await Promise.all([a, b, c].map(x => x.rolloverSession("fallback")));
    const live = await mk().currentSession();
    const ids = new Set(got.map(s => s.id));
    // Anyone who lost the race may still be holding the old session until their next poll; nobody creates a second new one.
    const sessions = [...db.docs.keys()].filter(k => /^sessions\/[^/]+$/.test(k));
    expect(sessions).toHaveLength(2);
    expect(live!.eventName).toBe("Matcha @central ลำปาง");
    expect([...ids].every(id => id === live!.id || id === got.find(s => s.id !== live!.id)?.id)).toBe(true);
    const listed = (await mk().listSessions()).map(x => x.id);
    expect(listed).toHaveLength(2);
    expect(listed[0]).toBe(live!.id);                               // newest first
    const again = await mk().rolloverSession("x");
    expect(again.id).toBe(live!.id);                                // already today's: just returned
  });
});

describe("artifact db backend", () => {
  it("devices confirming at the same moment get distinct, gap-free numbers", async () => {
    const db = new FakeDb(8);
    await new ArtifactDbBackend(db.api()).startSession("Matcha @central ลำปาง");
    const ds = await Promise.all(["A", "B", "C", "D"].map(n => device(db, n)));
    for (let round = 0; round < 3; round++) {
      const os = ds.map(d => d.store.place([item], "", "Cash"));
      await Promise.all(ds.map((d, i) => waitForNumber(d.sync, d.store, os[i].id, 5000)));
    }
    await Promise.all(ds.map(d => d.sync.run()));
    for (const d of ds) expect(d.store.visible().map(o => o.no).sort((a, b) => a! - b!)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    ds.forEach(d => d.sync.stop());
  });

  it("retrying the same order returns the number it already has", async () => {
    const db = new FakeDb(0);
    const api = new ArtifactDbBackend(db.api());
    const s = await api.startSession("E");
    const store = newStore(); store.setSession(s);
    const o = store.place([item], "", "Cash");
    expect(await api.placeOrder(o)).toBe(1);
    expect(await api.placeOrder(o)).toBe(1);
    expect((await api.listOrders(s.id)).length).toBe(1);
  });

  it("skips a number whose lease another device holds, and ignores the empty lease doc in listings", async () => {
    const db = new FakeDb(0);
    const api = new ArtifactDbBackend(db.api());
    const s = await api.startSession("E");
    await db.api().collection(`sessions/${s.id}/orders`).doc("1").acquire({ holder: "someone-else", ttlMs: 60000 });
    const store = newStore(); store.setSession(s);
    expect(await api.placeOrder(store.place([item], "", "Cash"))).toBe(2);
    expect((await api.listOrders(s.id)).map(o => o.no)).toEqual([2]);
  });

  it("offline T-n orders get real numbers after reconnecting; status and wait time sync", async () => {
    const db = new FakeDb(2);
    await new ArtifactDbBackend(db.api()).startSession("E");
    const a = await device(db, "Front");
    const b = await device(db, "Back");
    db.offline = true;
    const t = a.store.place([item], "", "Cash", new Date(Date.now() - 5 * 60000));
    expect(await waitForNumber(a.sync, a.store, t.id, 300)).toBeNull();
    a.store.setStatus(t.id, "done");
    db.offline = false;
    await a.sync.run(); await b.sync.run();
    expect(b.store.visible()[0]).toMatchObject({ no: 1, status: "done", waitMin: 5, device: "Front" });
    b.store.setStatus(t.id, "pending");
    await b.sync.run(); await a.sync.run();
    expect(a.store.visible()[0].status).toBe("pending");
    a.sync.stop(); b.sync.stop();
  });

  it("new session from one device moves everyone and restarts at #1", async () => {
    const db = new FakeDb(2);
    await new ArtifactDbBackend(db.api()).startSession("Day 1");
    const a = await device(db, "A");
    const b = await device(db, "B");
    await waitForNumber(a.sync, a.store, a.store.place([item], "", "Cash").id, 2000);
    await a.sync.startSession("Day 2");
    await b.sync.run();
    expect(b.store.session!.eventName).toBe("Day 2");
    expect(await waitForNumber(b.sync, b.store, b.store.place([item], "", "Cash").id, 2000)).toBe(1);
    a.sync.stop(); b.sync.stop();
  });
});

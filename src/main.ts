import { CATS, DEFAULT_SWEET, MENU, MILKS, hasMilk, inCat, isRetail, PAYS, SWEET, powderAdd, powderChoices, type MenuItem, type Option, type PowderOption } from "./menu";
import { businessDay, csvItems, csvOrders, currentWait, dayLabel, label, lineTotal, orderTotal, sortQueue, summarize, type Line, type Order, type Session, type Status } from "./model";
import { Store, type KV } from "./store";
import { Sync, waitForNumber, type Backend } from "./sync";

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const POLL = Number(import.meta.env.VITE_POLL_MS) || 10000;
const LATE_MIN = 10;          // queue cards turn red after this many minutes
const NUMBER_WAIT_MS = 2500;  // how long "confirm" waits for the shared number

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const $$ = (s: string, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>(s)];
const baht = (n: number) => "฿" + n.toLocaleString("th-TH");
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const bi = (en: string, th: string) => `<b>${esc(en)}</b><span class="th">${esc(th)}</span>`;
const payName = (en: string) => { const p = PAYS.find(x => x.en === en); return p ? `${p.en} / ${p.th}` : en; };

function toast(html: string, ms = 1800) {
  const el = $("#toast");
  el.innerHTML = html; el.hidden = false;
  clearTimeout((toast as any).t);
  (toast as any).t = setTimeout(() => (el.hidden = true), ms);
}

// Storage can be missing or throw (private windows, sandboxed previews): fall back to memory.
function safeKV(): KV {
  const mem = new Map<string, string>();
  try { const ls = window.localStorage; ls.getItem("x"); return {
    getItem: k => { try { return ls.getItem(k); } catch { return mem.get(k) ?? null; } },
    setItem: (k, v) => { try { ls.setItem(k, v); } catch { mem.set(k, v); } },
  }; } catch { return { getItem: k => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) }; }
}
const store = new Store(safeKV());
const claudeRt = (window as any).claude as { use(name: string): Promise<any> } | undefined;
let sync: Sync | null = null;

let cart: (Line & { key: string })[] = [];
let cat = "All", pay = PAYS[0].en, qf: Status | "all" = "pending", view = "order";

/* ---------- dialogs ---------- */
const ov = $("#overlay");
function closeSheet() { ov.hidden = true; ov.innerHTML = ""; ov.onclick = null; }
function sheet(html: string, dismissable = true) {
  $("#toast").hidden = true;
  ov.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  ov.hidden = false;
  ov.onclick = dismissable ? e => { if (e.target === ov) closeSheet(); } : null;
  return ov;
}

function askText(title: string, sub: string, value: string, ok: string, dismissable = true): Promise<string | null> {
  return new Promise(res => {
    const el = sheet(`<div><h3>${esc(title)}</h3><div class="sub">${esc(sub)}</div></div>
      <label class="field"><input id="askIn" type="text" autocomplete="off" value="${esc(value)}"></label>
      <div class="row">${dismissable ? `<button class="btn" id="askNo">ยกเลิก</button>` : ""}<button class="btn primary" id="askOk">${esc(ok)}</button></div>`, dismissable);
    const input = el.querySelector<HTMLInputElement>("#askIn")!;
    const done = (v: string | null) => { closeSheet(); res(v); };
    el.querySelector<HTMLElement>("#askOk")!.onclick = () => { if (input.value.trim()) done(input.value.trim()); };
    input.onkeydown = e => { if (e.key === "Enter" && input.value.trim()) done(input.value.trim()); };
    el.querySelector<HTMLElement>("#askNo")?.addEventListener("click", () => done(null));
    input.focus(); input.select();
  });
}

/* ---------- header / status ---------- */
function renderHeader() {
  $("#event").textContent = store.session?.eventName ?? "ยังไม่เริ่มรอบ";
  $("#day").textContent = store.session ? dayLabel(store.session.createdAt) : "";
  $("#device").textContent = store.s.device || "—";
  const net = $("#net");
  if (!sync) { net.textContent = "ยังไม่เชื่อมต่อ"; net.className = "net off"; return; }
  const { online, waiting } = sync.state();
  net.className = "net" + (online ? "" : " off");
  net.textContent = online
    ? (waiting ? `กำลังส่ง ${waiting}` : "ออนไลน์")
    : `ออฟไลน์${waiting ? ` · รอส่ง ${waiting}` : ""}`;
  const banner = $("#banner");
  banner.hidden = !!store.session;
  banner.textContent = online ? "ยังไม่มีรอบขาย — กำลังเปิดรอบใหม่" : "ต่ออินเทอร์เน็ตครั้งแรกเพื่อเริ่มรอบขาย";
  $<HTMLButtonElement>("#placeOrder").disabled = !cart.length || !store.session;
  const n = store.visible().filter(o => o.status === "pending").length;
  const b = $("#qbadge"); b.hidden = !n; b.textContent = String(n);
}

function renderAll() {
  renderHeader();
  if (view === "queue") renderQueue();
  if (view === "summary") renderSummary();
}

/* ---------- tabs ---------- */
$$(".tab").forEach(b => (b.onclick = () => show(b.dataset.view!)));
function show(v: string) {
  view = v;
  setCartOpen(false);
  $$(".tab").forEach(b => b.setAttribute("aria-selected", String(b.dataset.view === v)));
  ["order", "queue", "summary"].forEach(x => ($(`#v-${x}`).hidden = x !== v));
  renderCart();   // keeps the phone cart bar in step with the tab
  renderAll();
  if (v === "summary") void loadPast();
}

/* ---------- menu ---------- */
function renderCats() {
  $("#cats").innerHTML = CATS.map(c => `<button class="cat" aria-pressed="${c.en === cat}" data-c="${esc(c.en)}">${bi(c.en, c.th)}</button>`).join("");
  $$(".cat").forEach(b => (b.onclick = () => { cat = b.dataset.c!; renderCats(); renderMenu(); }));
}
function renderMenu() {
  const list = MENU.filter(m => inCat(m, cat));
  $("#menu").innerHTML = list.map(m => `<button class="item" data-id="${m.id}">${bi(m.en, m.th)}<span class="p num">${baht(m.price)}</span></button>`).join("");
  $$(".item").forEach(b => (b.onclick = () => openItem(MENU[+b.dataset.id!])));
}

const optBtns = (opts: Option[], sel: number) =>
  opts.map((o, i) => `<button data-i="${i}" aria-pressed="${i === sel}">${bi(o.en + (o.p ? ` +${o.p}` : ""), o.th)}</button>`).join("");
const powderBtns = (m: MenuItem, sel: number) =>
  powderChoices(m).map((p, i) => { const add = powderAdd(m, p); return `<button data-i="${i}" aria-pressed="${i === sel}">${bi(p.en + (add ? ` +${add}` : ""), p.th)}</button>`; }).join("");
const powderNote = (p: PowderOption) => `${esc(p.note)}<span class="th">${esc(p.noteTh)}</span>`;

function openItem(m: MenuItem) {
  let sw = DEFAULT_SWEET, up = 0, mk = 0, q = 1;
  const draw = () => {
    const milk = hasMilk(m) ? MILKS[mk] : null;
    const retail = isRetail(m);                            // powder sold by the tin: just a quantity
    const pw = m.powder ? powderChoices(m)[up] : null;             // only matcha drinks get a powder choice
    const add = pw ? powderAdd(m, pw) : 0;
    const unit = m.price + add;
    const el = sheet(`<div><h3>${esc(m.en)}</h3><div class="sub">${esc(m.th)} · ${baht(m.price)}${m.note ? " · " + esc(m.note) : ""}</div></div>
      ${retail ? "" : `<div><div class="lbl">Sweetness · ความหวาน</div><div class="seg" id="swSeg">${optBtns(SWEET, sw)}</div></div>`}
      ${milk ? `<div><div class="lbl">Milk · นม</div><div class="seg" id="mkSeg">${optBtns(MILKS, mk)}</div></div>` : ""}
      ${pw ? `<div><div class="lbl">Matcha powder · ผงมัทฉะ</div><div class="seg" id="upSeg">${powderBtns(m, up)}</div><div class="sub" id="upNote">${powderNote(pw)}</div></div>` : ""}
      <div><div class="lbl">จำนวน</div><div class="qty" style="gap:12px"><button id="qm" aria-label="ลด">−</button><b class="num" style="font-size:20px;min-width:24px;text-align:center">${q}</b><button id="qp" aria-label="เพิ่ม">+</button></div></div>
      <div class="row"><button class="btn" id="cancel">ยกเลิก</button><button class="btn primary" id="add">ใส่ตะกร้า · <span class="num">${baht(unit * q)}</span></button></div>`);
    $$("#swSeg button", el).forEach(b => (b.onclick = () => { sw = +b.dataset.i!; draw(); }));
    $$("#mkSeg button", el).forEach(b => (b.onclick = () => { mk = +b.dataset.i!; draw(); }));
    $$("#upSeg button", el).forEach(b => (b.onclick = () => { up = +b.dataset.i!; draw(); }));
    el.querySelector<HTMLElement>("#qm")!.onclick = () => { if (q > 1) { q--; draw(); } };
    el.querySelector<HTMLElement>("#qp")!.onclick = () => { q++; draw(); };
    el.querySelector<HTMLElement>("#cancel")!.onclick = closeSheet;
    el.querySelector<HTMLElement>("#add")!.onclick = () => {
      const key = `${m.id}|${retail ? "-" : sw}|${pw ? up : "-"}|${milk ? mk : "-"}`;
      const ex = cart.find(l => l.key === key);
      if (ex) ex.qty += q;
      else cart.push({ key, en: m.en, th: m.th, cat: m.cat, base: m.price, sweetEn: retail ? "" : SWEET[sw].en, sweetTh: retail ? "" : SWEET[sw].th,
        upEn: pw?.en ?? "", upTh: pw?.th ?? "", upP: add, qty: q,
        ...(milk ? { milkEn: milk.en, milkTh: milk.th } : {}) });
      closeSheet(); renderCart(); toast("เพิ่ม " + esc(m.en));
    };
  };
  draw();
}

/* ---------- cart ---------- */
const optsLine = (l: Line) => {
  const en = [l.sweetEn, l.milkEn, l.upEn ? l.upEn + (l.upP ? " +" + l.upP : "") : ""].filter(Boolean).join(" · ");
  const th = [l.sweetTh, l.milkTh, l.upTh].filter(Boolean).join(" · ");
  return `${esc(en)}<span class="th">${esc(th)}</span>`;
};

/* On phones the cart is a bar at the bottom that opens a sheet; on wider screens it is a column. */
function setCartOpen(open: boolean) {
  document.body.classList.toggle("cart-open", open);
  $("#cartScrim").hidden = !open;
}
$("#cartBar").onclick = () => setCartOpen(true);
$("#closeCart").onclick = () => setCartOpen(false);
$("#cartScrim").onclick = () => setCartOpen(false);

function renderCart() {
  $("#lines").innerHTML = cart.length ? cart.map((l, i) => `<div class="line">
      <div><b>${esc(l.en)}</b> <span class="num ometa">${baht(lineTotal(l))}</span><span class="th">${esc(l.th)}</span></div>
      <div class="qty"><button data-i="${i}" data-d="-1" aria-label="ลด">−</button><b class="num">${l.qty}</b><button data-i="${i}" data-d="1" aria-label="เพิ่ม">+</button></div>
      <div class="opts">${optsLine(l)}</div></div>`).join("")
    : `<div class="empty">แตะเมนูเพื่อเพิ่มรายการ</div>`;
  $$("#lines .qty button").forEach(b => (b.onclick = () => {
    const i = +b.dataset.i!; cart[i].qty += +b.dataset.d!;
    if (cart[i].qty <= 0) cart.splice(i, 1);
    renderCart();
  }));
  $("#cartTotal").textContent = baht(orderTotal(cart));
  const count = cart.reduce((a, l) => a + l.qty, 0);
  $("#cbCount").textContent = String(count);
  $("#cbTotal").textContent = baht(orderTotal(cart));
  const showBar = view === "order" && count > 0;
  $("#cartBar").hidden = !showBar;
  document.body.classList.toggle("has-bar", showBar);
  if (!count) setCartOpen(false);
  renderHeader();
}
function renderPay() {
  $("#paySeg").innerHTML = PAYS.map(p => `<button aria-pressed="${p.en === pay}" data-p="${esc(p.en)}">${bi(p.en, p.th)}</button>`).join("");
  $$("#paySeg button").forEach(b => (b.onclick = () => { pay = b.dataset.p!; renderPay(); }));
}
$("#clearCart").onclick = () => { cart = []; renderCart(); };

$("#placeOrder").onclick = async () => {
  if (!cart.length || !store.session || !sync) return;
  const btn = $<HTMLButtonElement>("#placeOrder");
  const items: Line[] = cart.map(({ key: _k, ...l }) => l);
  const name = $<HTMLInputElement>("#custName");
  const o = store.place(items, name.value.trim(), pay);
  cart = []; name.value = ""; renderCart(); setCartOpen(false);
  btn.disabled = true; btn.textContent = "กำลังขอเลขคิว…";
  const no = await waitForNumber(sync, store, o.id, NUMBER_WAIT_MS);
  btn.textContent = "ยืนยันออเดอร์"; renderCart();
  toast(no != null
    ? `คิว<big class="num">#${no}</big>`
    : `ออฟไลน์ — ใช้เลขชั่วคราว<big class="num">T-${o.tempNo}</big>เลขจริงจะขึ้นเมื่อกลับมาออนไลน์`, no != null ? 2500 : 4000);
};

/* ---------- queue ---------- */
$$("#qFilter button").forEach(b => (b.onclick = () => {
  qf = b.dataset.f as typeof qf;
  $$("#qFilter button").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
  renderQueue();
}));
const hm = (iso: string) => new Date(iso).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });

function card(o: Order, now: Date) {
  const w = currentWait(o, now);
  const pill = o.status === "done" ? `<span class="pill ok">เสร็จ · ${w} นาที</span>`
    : o.status === "cancelled" ? `<span class="pill cx">ยกเลิก</span>`
    : `<span class="pill${w >= LATE_MIN ? " late" : ""}">รอ ${w} นาที</span>`;
  const actions = o.status === "pending"
    ? `<div class="row"><button class="btn primary" data-done="${o.id}">เสร็จสิ้น</button><button class="btn danger slim" data-cancel="${o.id}">ยกเลิก</button></div>`
    : o.status === "done" ? `<button class="btn" data-undo="${o.id}">ย้อนกลับเป็นกำลังทำ</button>`
    : `<button class="btn" data-undo="${o.id}">คืนออเดอร์ (กลับเป็นกำลังทำ)</button>`;
  return `<div class="ocard ${o.status}" data-id="${o.id}">
    <div class="ohead"><span class="ono num${o.no == null ? " temp" : ""}">${label(o)}</span>${pill}</div>
    <div class="ometa num">${hm(o.createdAt)} · ${esc(o.device)} · ${esc(payName(o.pay))} · ${baht(o.total)}${o.name ? " · " + esc(o.name) : ""}${o.synced ? "" : " · ยังไม่ซิงก์"}</div>
    <div class="oitems">${o.items.map(i => `<div><b class="num">${i.qty}×</b> <b>${esc(i.en)}</b><span class="th">${esc(i.th)}</span><div class="opts">${optsLine(i)}</div></div>`).join("")}</div>
    ${actions}
  </div>`;
}

function confirmCancel(o: Order, onYes: () => void) {
  const el = sheet(`<div><h3>ยกเลิกออเดอร์ ${esc(label(o))}?</h3>
      <div class="sub">${o.items.map(i => `${i.qty}× ${esc(i.en)}`).join(", ")} · ${baht(o.total)}${o.name ? " · " + esc(o.name) : ""}</div></div>
    <div class="sub">ออเดอร์นี้จะไม่นับในยอดขาย เลขคิวยังคงถูกใช้ไปแล้ว และกดคืนออเดอร์ได้ภายหลัง</div>
    <div class="row"><button class="btn" id="keep">ไม่ยกเลิก</button><button class="btn dangerfill" id="yes">ยืนยันยกเลิก</button></div>`);
  el.querySelector<HTMLElement>("#keep")!.onclick = closeSheet;
  el.querySelector<HTMLElement>("#yes")!.onclick = () => { closeSheet(); onYes(); };
}

function renderQueue() {
  let list = sortQueue(store.visible().filter(o => qf === "all" || o.status === qf));
  if (qf !== "pending") list = list.reverse();
  const now = new Date();
  const emptyText = { pending: "ไม่มีออเดอร์ค้าง", done: "ยังไม่มีออเดอร์ที่เสร็จ", cancelled: "ไม่มีออเดอร์ที่ยกเลิก", all: "ยังไม่มีออเดอร์" }[qf];
  $("#olist").innerHTML = list.length ? list.map(o => card(o, now)).join("") : `<div class="empty">${emptyText}</div>`;
  const set = (id: string, status: Status) => {
    store.setStatus(id, status);
    const o = store.orders.find(x => x.id === id)!;
    renderAll();
    toast(status === "done" ? `${label(o)} เสร็จ · รอ ${o.waitMin} นาที`
      : status === "cancelled" ? `ยกเลิก ${label(o)} แล้ว` : `คืนออเดอร์ ${label(o)} แล้ว`);
    void sync?.run();
  };
  $$("[data-done]").forEach(b => (b.onclick = () => set(b.dataset.done!, "done")));
  $$("[data-undo]").forEach(b => (b.onclick = () => set(b.dataset.undo!, "pending")));
  $$("[data-cancel]").forEach(b => (b.onclick = () => {
    const o = store.orders.find(x => x.id === b.dataset.cancel);
    if (o) confirmCancel(o, () => set(o.id, "cancelled"));
  }));
}

/* ---------- summary ---------- */
/** An earlier round being looked at (read-only), so a past day can still be checked and exported. */
let viewSess: Session | null = null;
let viewOrders: Order[] = [];
let pastList: Session[] = [];
const summaryOrders = () => (viewSess ? viewOrders : store.visible());
const summaryEvent = () => (viewSess ? viewSess.eventName : eventName());
const summaryDay = () => (viewSess ? businessDay(viewSess.createdAt) : businessDay(new Date()));
const pastLabel = (s: Session) => `${dayLabel(s.createdAt)} · ${s.eventName}`;

function renderPastSelect() {
  const sel = $<HTMLSelectElement>("#pastSel");
  $("#pastBox").hidden = !pastList.length;
  sel.innerHTML = `<option value="">รอบปัจจุบัน${store.session ? " · " + esc(dayLabel(store.session.createdAt)) : ""}</option>`
    + pastList.map(s => `<option value="${esc(s.id)}">${esc(pastLabel(s))}</option>`).join("");
  sel.value = viewSess?.id ?? "";
  $("#pastBanner").hidden = !viewSess;
  if (viewSess) $("#pastBanner").textContent = `กำลังดูข้อมูลรอบ ${pastLabel(viewSess)} (อ่านอย่างเดียว) ยอดรอบปัจจุบันไม่เปลี่ยน`;
}
async function loadPast() {
  if (!sync) return;
  try {
    pastList = (await sync.listSessions()).filter(s => s.id !== store.session?.id && !s.eventName.startsWith("__"));
    if (viewSess && !pastList.some(s => s.id === viewSess!.id)) viewSess = null;
  } catch { /* offline: only the current round is available */ }
  renderPastSelect();
}
$("#pastSel").onchange = async () => {
  const id = $<HTMLSelectElement>("#pastSel").value;
  if (!id) viewSess = null;
  else {
    try { viewOrders = await sync!.ordersOf(id); viewSess = pastList.find(s => s.id === id) ?? null; }
    catch { toast("เปิดรอบนี้ไม่ได้ — ต้องต่ออินเทอร์เน็ต", 3000); viewSess = null; }
  }
  renderPastSelect(); renderSummary();
};

function renderSummary() {
  const os = summaryOrders(), s = summarize(os);
  const stats: [string, string | number][] = [
    ["ยอดขายรวม", baht(s.total)], ["จำนวนออเดอร์", s.orders], ["จำนวนแก้ว", s.cups],
    ...PAYS.map(p => [`${p.en} / ${p.th}`, baht(s.byPay[p.en] ?? 0)] as [string, string]),
    ["ค้างทำ", s.pending],
    ["ยกเลิก", s.cancelled ? `${s.cancelled} (${baht(s.cancelledTotal)})` : "0"],
    ["เวลารอเฉลี่ย", s.avgWait == null ? "–" : `${s.avgWait} นาที`],
    ["รอนานสุด", s.maxWait == null ? "–" : `${s.maxWait} นาที`],
  ];
  $("#stats").innerHTML = stats.map(([k, v]) => `<div class="stat"><div class="k">${esc(k)}</div><div class="v num">${esc(v)}</div></div>`).join("");
  const table = (head: string, rows: Summary_[], empty: string) =>
    `<tr><th>${head}</th><th class="r">แก้ว</th><th class="r">ยอด</th></tr>` +
    (rows.length ? rows.map(r => `<tr><td>${bi(r.en, r.th)}</td><td class="r num">${r.qty}</td><td class="r num">${baht(r.sales)}</td></tr>`).join("")
      : `<tr><td colspan="3" class="ometa">${empty}</td></tr>`);
  $("#byItem").innerHTML = table("เมนู", s.byItem, "ยังไม่มียอดขาย");
  $("#byUp").innerHTML = table("ผงมัทฉะ", s.byUpgrade, "ยังไม่มีการเปลี่ยนผงพิเศษ");
  $<HTMLTextAreaElement>("#csvBox").value = csvItems(os, summaryEvent());
}
type Summary_ = { en: string; th: string; qty: number; sales: number };

const eventName = () => store.session?.eventName ?? "";
async function download(name: string, text: string) {
  if (import.meta.env.VITE_BACKEND === "artifact") {
    const dl = await claudeRt?.use("downloads").catch(() => null);
    if (!dl) { toast("ดาวน์โหลดไม่ได้ในหน้านี้ ใช้ปุ่มคัดลอกแทน"); return; }
    try { await dl.save({ filename: name, data: "\ufeff" + text }); toast("บันทึกไฟล์แล้ว"); }
    catch (e: any) { if (e?.code !== "declined") toast("ดาวน์โหลดไม่ได้ ใช้ปุ่มคัดลอกแทน"); }
    return;
  }
  try {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/csv;charset=utf-8" }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast("กำลังดาวน์โหลด " + esc(name));
  } catch { toast("ดาวน์โหลดไม่ได้ ใช้ปุ่มคัดลอกแทน"); }
}
$("#dlItems").onclick = () => void download(`matcha-items-${summaryDay()}.csv`, csvItems(summaryOrders(), summaryEvent()));
$("#dlOrders").onclick = () => void download(`matcha-orders-${summaryDay()}.csv`, csvOrders(summaryOrders(), summaryEvent()));
$("#copyCsv").onclick = () => {
  const box = $<HTMLTextAreaElement>("#csvBox");
  box.value = csvItems(summaryOrders(), summaryEvent());
  const manual = () => { box.select(); toast("เลือกข้อความแล้ว กดคัดลอกเอง"); };
  navigator.clipboard ? navigator.clipboard.writeText(box.value).then(() => toast("คัดลอกแล้ว"), manual) : manual();
};

async function newSession(dismissable = true) {
  if (!sync) return;
  const name = await askText("เริ่มรอบขายใหม่", "ชื่องาน / อีเวนต์ — คิวจะเริ่มที่ #1 ใหม่ทุกเครื่อง", store.s.lastEvent, "เริ่มรอบ", dismissable);
  if (!name) return;
  try { await sync.startSession(name); toast(`เริ่มรอบ “${esc(name)}” แล้ว`); }
  catch { toast("เริ่มรอบไม่ได้ — ต้องต่ออินเทอร์เน็ต", 3000); if (!dismissable) void newSession(false); }
}
$("#newSession").onclick = () => void newSession();
$("#renameDevice").onclick = async () => {
  const n = await askText("ชื่อเครื่องนี้", "แสดงบนการ์ดออเดอร์ว่าใครรับ", store.s.device, "บันทึก");
  if (n) { store.setDevice(n); renderAll(); }
};

/* ---------- boot ---------- */
renderCats(); renderMenu(); renderPay(); renderCart();
setInterval(() => { if (view === "queue") renderQueue(); }, 30000);

/** The server this build talks to, or a message explaining why there is none. */
async function makeBackend(): Promise<{ api: Backend; poll: number } | string> {
  if (import.meta.env.VITE_BACKEND === "artifact") {
    const db = await claudeRt?.use("db").catch(() => null);
    if (!db) return "เปิดหน้านี้ใน claude.ai และล็อกอินก่อน เพื่อใช้คิวร่วมกันทุกเครื่อง";
    const user = await claudeRt!.use("user").catch(() => null);
    if (user && (await user.can("data.write")) === false)
      return "บัญชีนี้ดูได้อย่างเดียว — ให้เจ้าของแชร์สิทธิ์ Contributor หรือ Editor ก่อนรับออเดอร์";
    const { ArtifactDbBackend } = await import("./artifact-db");
    return { api: new ArtifactDbBackend(db), poll: 30000 };
  }
  if (!URL_ || !KEY) return "ยังไม่ได้ตั้งค่า VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY";
  const { SupabaseBackend } = await import("./supabase");
  return { api: new SupabaseBackend(URL_, KEY, import.meta.env.VITE_REALTIME !== "off"), poll: POLL };
}

(async () => {
  const backend = await makeBackend();
  if (typeof backend === "string") { renderHeader(); $("#banner").hidden = false; $("#banner").textContent = backend; return; }
  if (!store.s.device) {
    const n = await askText("ตั้งชื่อเครื่องนี้", "เช่น หน้าร้าน, iPad 2 — แสดงบนการ์ดออเดอร์", "", "บันทึก", false);
    store.setDevice(n!);
  }
  sync = new Sync(store, backend.api, renderAll, backend.poll, {
    onSession: s => toast(`เริ่มรอบใหม่ “${esc(s.eventName)}” · คิวเริ่มที่ #1`, 4000),
  });
  window.addEventListener("online", () => void sync!.run());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void sync!.run(); });
  await sync.start();
  if (!store.session && sync.online) await newSession(false);
})();

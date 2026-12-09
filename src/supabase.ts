import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Order, Session } from "./model";
import type { Backend } from "./sync";

type SessionRow = { id: string; event_name: string; created_at: string };
type OrderRow = {
  id: string; session_id: string; queue_no: number; device: string; customer: string; pay: string;
  status: Order["status"]; items: Order["items"]; total: number; created_at: string;
  done_at: string | null; wait_min: number | null;
};

const toSession = (r: SessionRow): Session => ({ id: r.id, eventName: r.event_name, createdAt: r.created_at });
const toOrder = (r: OrderRow): Order => ({
  id: r.id, sessionId: r.session_id, no: r.queue_no, tempNo: 0, device: r.device, name: r.customer, pay: r.pay,
  status: r.status, items: r.items, total: r.total, createdAt: r.created_at, doneAt: r.done_at,
  waitMin: r.wait_min, synced: true, dirty: false,
});

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export class SupabaseBackend implements Backend {
  private db: SupabaseClient;
  constructor(url: string, key: string, private realtime = true) {
    this.db = createClient(url, key, { auth: { persistSession: false } });
  }

  async currentSession() {
    const rows = check(await this.db.from("sessions").select("id,event_name,created_at")
      .is("closed_at", null).order("created_at", { ascending: false }).limit(1)) as SessionRow[];
    return rows[0] ? toSession(rows[0]) : null;
  }

  async startSession(eventName: string) {
    return toSession(check(await this.db.rpc("start_session", { p_event: eventName })) as SessionRow);
  }

  async listSessions() {
    const rows = check(await this.db.from("sessions").select("id,event_name,created_at")
      .order("created_at", { ascending: false }).limit(14)) as SessionRow[];
    return rows.map(toSession);
  }

  async rolloverSession(eventName: string) {
    return toSession(check(await this.db.rpc("ensure_day_session", { p_event: eventName })) as SessionRow);
  }

  async placeOrder(o: Order) {
    return check(await this.db.rpc("place_order", {
      p_id: o.id, p_session: o.sessionId, p_device: o.device, p_customer: o.name, p_pay: o.pay,
      p_items: o.items, p_total: o.total, p_created_at: o.createdAt,
      p_status: o.status, p_done_at: o.doneAt, p_wait_min: o.waitMin,
    })) as number;
  }

  async updateStatus(o: Order) {
    check(await this.db.from("orders").update({ status: o.status, done_at: o.doneAt, wait_min: o.waitMin }).eq("id", o.id));
  }

  async listOrders(sessionId: string) {
    const rows = check(await this.db.from("orders").select("*").eq("session_id", sessionId)
      .order("created_at", { ascending: true })) as OrderRow[];
    return rows.map(toOrder);
  }

  subscribe(onChange: () => void) {
    if (!this.realtime) return () => {};
    const ch = this.db.channel("pos")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "sessions" }, onChange)
      .subscribe();
    return () => { void this.db.removeChannel(ch); };
  }
}

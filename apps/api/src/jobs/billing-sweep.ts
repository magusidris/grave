import { sql } from "../db/client";
import { todayIn } from "../lib/dates";
import { lockOrder, recomputeInvoice, recomputeOrder } from "../services/billing";
import { expireOrderIfDue } from "../services/orders";
import { getActiveSite } from "../services/site";

export interface SweepResult {
  siteId: string;
  today: string;
  expiredBookings: number;
  overdueInvoices: number;
  touchedOrders: number;
  durationMs: number;
}

/**
 * Sapuan billing idempoten:
 * 1. Booking tanpa pembayaran terkonfirmasi yang melewati expires_at menjadi expired.
 * 2. Invoice lewat jatuh tempo menjadi overdue; jadwal dan agreement ikut dihitung ulang.
 * Aman dijalankan berulang; tidak menyentuh pesanan yang sudah memiliki pembayaran terkonfirmasi.
 */
export async function runBillingSweep(): Promise<SweepResult> {
  const startedAt = Date.now();
  const site = await getActiveSite(sql);
  const today = todayIn(site.timezone);

  const dueBookings = await sql<{ id: string }[]>`
    select id from orders
    where site_id = ${site.id} and status = 'booking' and expires_at is not null and expires_at < now()
    order by expires_at`;
  let expiredBookings = 0;
  for (const row of dueBookings) {
    try {
      if (await expireOrderIfDue(row.id)) expiredBookings += 1;
    } catch (error) {
      console.error(JSON.stringify({ level: "error", msg: "billing_sweep_expire_failed", orderId: row.id, error: String(error) }));
    }
  }

  const dueOrders = await sql<{ id: string }[]>`
    select distinct o.id
    from orders o
    join invoices i on i.order_id = o.id
    where o.site_id = ${site.id}
      and o.status in ('booking', 'active')
      and i.status in ('issued', 'partially_paid', 'overdue')
      and i.due_date < ${today}::date`;
  let overdueInvoices = 0;
  let touchedOrders = 0;
  for (const row of dueOrders) {
    try {
      const result = await sql.begin(async (tx) => {
        await lockOrder(tx, row.id);
        const invoices = await tx<{ id: string; status: string }[]>`
          select id, status from invoices
          where order_id = ${row.id} and status in ('issued', 'partially_paid', 'overdue')
            and due_date < ${today}::date
          for update`;
        let changed = 0;
        for (const invoice of invoices) {
          const updated = await recomputeInvoice(tx, invoice.id, today);
          if (updated?.status === "overdue" && invoice.status !== "overdue") changed += 1;
        }
        await recomputeOrder(tx, row.id, today);
        return changed;
      });
      overdueInvoices += result;
      touchedOrders += 1;
    } catch (error) {
      console.error(JSON.stringify({ level: "error", msg: "billing_sweep_overdue_failed", orderId: row.id, error: String(error) }));
    }
  }

  return {
    siteId: site.id,
    today,
    expiredBookings,
    overdueInvoices,
    touchedOrders,
    durationMs: Date.now() - startedAt,
  };
}

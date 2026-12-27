import { Elysia } from "elysia";
import { sql } from "../db/client";
import { addMonthsClamped, monthStart, todayIn } from "../lib/dates";
import { num } from "../lib/db-utils";
import { requireUser } from "../middleware/auth";
import { cacheGet, cacheSet } from "../services/cache";
import { getActiveSite } from "../services/site";

function monthLabel(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("id-ID", { month: "short", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, m - 1, 1)))
    .replace(".", "");
}

async function buildDashboard(siteId: string) {
  const site = await getActiveSite(sql, siteId);
  const today = todayIn(site.timezone);
  const start = monthStart(today);
  const trendStart = addMonthsClamped(start, -5);

  const [metricsRows, plotRows, clusterRows, overdueRows, pendingRows, expiringRows, requestRows, recentRows, trendRows] =
    await Promise.all([
      sql<
        {
          revenue_month: string;
          outstanding: string;
          overdue_amount: string;
          overdue_count: number;
          pending_payment_count: number;
          pending_payment_amount: string;
          new_request_count: number;
          expiring_booking_count: number;
          active_orders: number;
          total_customers: number;
        }[]
      >`
        select
          (select coalesce(sum(amount), 0)::text from payments
            where site_id = ${site.id} and status = 'confirmed' and paid_at between ${start}::date and ${today}::date) as revenue_month,
          (select coalesce(sum(total_amount - paid_amount), 0)::text from invoices
            where site_id = ${site.id} and status in ('issued', 'partially_paid', 'overdue')) as outstanding,
          (select coalesce(sum(total_amount - paid_amount), 0)::text from invoices
            where site_id = ${site.id} and status in ('issued', 'partially_paid', 'overdue') and due_date < ${today}::date) as overdue_amount,
          (select count(*)::int from invoices
            where site_id = ${site.id} and status in ('issued', 'partially_paid', 'overdue') and due_date < ${today}::date) as overdue_count,
          (select count(*)::int from payments where site_id = ${site.id} and status = 'pending') as pending_payment_count,
          (select coalesce(sum(amount), 0)::text from payments where site_id = ${site.id} and status = 'pending') as pending_payment_amount,
          (select count(*)::int from booking_requests where site_id = ${site.id} and status = 'new') as new_request_count,
          (select count(*)::int from orders
            where site_id = ${site.id} and status = 'booking' and expires_at is not null
              and expires_at <= now() + interval '24 hours') as expiring_booking_count,
          (select count(*)::int from orders where site_id = ${site.id} and status in ('booking', 'active')) as active_orders,
          (select count(*)::int from customers where site_id = ${site.id} and archived_at is null) as total_customers`,
      sql<{ status: string; count: number }[]>`
        select status, count(*)::int as count from plots where site_id = ${site.id} group by status`,
      sql<{ id: string; code: string; name: string; total: number; available: number; reserved: number; sold: number; blocked: number }[]>`
        select c.id, c.code, c.name, count(p.id)::int as total,
               count(p.id) filter (where p.status = 'available')::int as available,
               count(p.id) filter (where p.status = 'reserved')::int as reserved,
               count(p.id) filter (where p.status = 'sold')::int as sold,
               count(p.id) filter (where p.status = 'blocked')::int as blocked
        from clusters c
        left join blocks b on b.cluster_id = c.id
        left join plots p on p.block_id = b.id
        where c.site_id = ${site.id}
        group by c.id order by c.sort_order, c.name`,
      sql<
        { id: string; code: string; due_date: string; remaining: string; customer_name: string; order_code: string; plot_code: string; days_overdue: number }[]
      >`
        select i.id, i.code, i.due_date::text as due_date, (i.total_amount - i.paid_amount)::text as remaining,
               cu.full_name as customer_name, o.code as order_code, p.code as plot_code,
               (${today}::date - i.due_date)::int as days_overdue
        from invoices i
        join orders o on o.id = i.order_id
        join customers cu on cu.id = o.customer_id
        join plots p on p.id = o.plot_id
        where i.site_id = ${site.id} and i.status in ('issued', 'partially_paid', 'overdue') and i.due_date < ${today}::date
        order by i.due_date limit 5`,
      sql<
        { id: string; code: string; amount: string; created_at: Date; invoice_id: string; invoice_code: string; customer_name: string; recorded_by_name: string | null }[]
      >`
        select py.id, py.code, py.amount::text as amount, py.created_at, py.invoice_id, i.code as invoice_code,
               cu.full_name as customer_name, u.name as recorded_by_name
        from payments py
        join invoices i on i.id = py.invoice_id
        join customers cu on cu.id = py.customer_id
        left join users u on u.id = py.recorded_by
        where py.site_id = ${site.id} and py.status = 'pending'
        order by py.created_at limit 5`,
      sql<
        { id: string; code: string; expires_at: Date; customer_name: string; plot_code: string; invoice_id: string | null; invoice_code: string | null }[]
      >`
        select o.id, o.code, o.expires_at, cu.full_name as customer_name, p.code as plot_code,
               (select i.id from invoices i where i.order_id = o.id and i.kind in ('full', 'down_payment') limit 1) as invoice_id,
               (select i.code from invoices i where i.order_id = o.id and i.kind in ('full', 'down_payment') limit 1) as invoice_code
        from orders o
        join customers cu on cu.id = o.customer_id
        join plots p on p.id = o.plot_id
        where o.site_id = ${site.id} and o.status = 'booking' and o.expires_at is not null
          and o.expires_at <= now() + interval '24 hours'
        order by o.expires_at limit 5`,
      sql<{ id: string; code: string; name: string; phone: string; message: string | null; created_at: Date; plot_code: string | null }[]>`
        select r.id, r.code, r.name, r.phone, r.message, r.created_at, p.code as plot_code
        from booking_requests r
        left join plots p on p.id = r.plot_id
        where r.site_id = ${site.id} and r.status = 'new'
        order by r.created_at desc limit 5`,
      sql<{ id: string; code: string; amount: string; paid_at: string; method_name: string; customer_name: string; invoice_id: string }[]>`
        select py.id, py.code, py.amount::text as amount, py.paid_at::text as paid_at, pm.name as method_name,
               cu.full_name as customer_name, py.invoice_id
        from payments py
        join payment_methods pm on pm.id = py.payment_method_id
        join customers cu on cu.id = py.customer_id
        where py.site_id = ${site.id} and py.status = 'confirmed'
        order by py.confirmed_at desc nulls last, py.created_at desc limit 5`,
      sql<{ month: string; amount: string }[]>`
        select to_char(paid_at, 'YYYY-MM') as month, coalesce(sum(amount), 0)::text as amount
        from payments
        where site_id = ${site.id} and status = 'confirmed' and paid_at >= ${trendStart}::date and paid_at <= ${today}::date
        group by 1 order by 1`,
    ]);

  const m = metricsRows[0];
  const plotCounts = { total: 0, available: 0, reserved: 0, sold: 0, blocked: 0 };
  for (const row of plotRows) {
    plotCounts.total += row.count;
    if (row.status in plotCounts) plotCounts[row.status as keyof typeof plotCounts] += row.count;
  }

  const trendMap = new Map(trendRows.map((row) => [row.month, num(row.amount)]));
  const revenueTrend: { month: string; label: string; amount: number }[] = [];
  for (let i = 0; i < 6; i += 1) {
    const month = addMonthsClamped(start, i - 5).slice(0, 7);
    revenueTrend.push({ month, label: monthLabel(month), amount: trendMap.get(month) ?? 0 });
  }

  return {
    generatedAt: new Date().toISOString(),
    today,
    metrics: {
      revenueMonth: num(m.revenue_month),
      outstanding: num(m.outstanding),
      overdueAmount: num(m.overdue_amount),
      overdueCount: m.overdue_count,
      pendingPaymentCount: m.pending_payment_count,
      pendingPaymentAmount: num(m.pending_payment_amount),
      newRequestCount: m.new_request_count,
      expiringBookingCount: m.expiring_booking_count,
      activeOrders: m.active_orders,
      totalCustomers: m.total_customers,
      totalPlots: plotCounts.total,
      availablePlots: plotCounts.available,
      reservedPlots: plotCounts.reserved,
      soldPlots: plotCounts.sold,
      blockedPlots: plotCounts.blocked,
    },
    clusters: clusterRows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      total: row.total,
      available: row.available,
      reserved: row.reserved,
      sold: row.sold,
      blocked: row.blocked,
    })),
    followUps: {
      overdueInvoices: overdueRows.map((row) => ({
        id: row.id,
        code: row.code,
        dueDate: row.due_date,
        remaining: num(row.remaining),
        customerName: row.customer_name,
        orderCode: row.order_code,
        plotCode: row.plot_code,
        daysOverdue: row.days_overdue,
      })),
      pendingPayments: pendingRows.map((row) => ({
        id: row.id,
        code: row.code,
        amount: num(row.amount),
        createdAt: row.created_at,
        invoiceId: row.invoice_id,
        invoiceCode: row.invoice_code,
        customerName: row.customer_name,
        recordedByName: row.recorded_by_name,
      })),
      expiringBookings: expiringRows.map((row) => ({
        id: row.id,
        code: row.code,
        expiresAt: row.expires_at,
        customerName: row.customer_name,
        plotCode: row.plot_code,
        invoiceId: row.invoice_id,
        invoiceCode: row.invoice_code,
      })),
      newRequests: requestRows.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        phone: row.phone,
        message: row.message,
        createdAt: row.created_at,
        plotCode: row.plot_code,
      })),
    },
    recentPayments: recentRows.map((row) => ({
      id: row.id,
      code: row.code,
      amount: num(row.amount),
      paidAt: row.paid_at,
      methodName: row.method_name,
      customerName: row.customer_name,
      invoiceId: row.invoice_id,
    })),
    revenueTrend,
    monthRange: { from: start, to: today },
  };
}

export const dashboardRoutes = new Elysia({ tags: ["dashboard"] }).get("/dashboard", async ({ request, set }) => {
  const actor = await requireUser(request);
  const cached = await cacheGet<Awaited<ReturnType<typeof buildDashboard>>>("dashboard");
  if (cached) {
    set.headers["x-cache"] = "HIT";
    return cached;
  }
  const payload = await buildDashboard(actor.siteId);
  await cacheSet("dashboard", payload, 30);
  set.headers["x-cache"] = "MISS";
  return payload;
});

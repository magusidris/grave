import { Elysia } from "elysia";
import { sql } from "../db/client";
import { monthStart, todayIn } from "../lib/dates";
import { num } from "../lib/db-utils";
import { validationError, type FieldError } from "../lib/errors";
import { isDateOnly, queryString } from "../lib/validate";
import { requireUser } from "../middleware/auth";
import { getActiveSite } from "../services/site";

const INVOICE_STATUSES = ["issued", "partially_paid", "paid", "overdue", "void"] as const;
const PAYMENT_STATUSES = ["pending", "confirmed", "rejected", "voided"] as const;

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
}

function csvLine(values: unknown[]): string {
  return values.map(csvCell).join(",");
}

export const reportRoutes = new Elysia({ tags: ["reports"] })
  .get("/reports/summary", async ({ request, query }) => {
    const actor = await requireUser(request);
    const site = await getActiveSite(sql, actor.siteId);
    const today = todayIn(site.timezone);
    const fromRaw = queryString(query, "from");
    const toRaw = queryString(query, "to");
    const from = fromRaw ?? monthStart(today);
    const to = toRaw ?? today;
    const errors: FieldError[] = [];
    if (!isDateOnly(from)) errors.push({ path: "from", message: "Tanggal awal tidak valid." });
    if (!isDateOnly(to)) errors.push({ path: "to", message: "Tanggal akhir tidak valid." });
    if (isDateOnly(from) && isDateOnly(to) && from > to) {
      errors.push({ path: "to", message: "Tanggal akhir tidak boleh sebelum tanggal awal." });
    }
    if (errors.length > 0) throw validationError(errors);

    const [summaryRows, methodRows, clusterRows, agingRows] = await Promise.all([
      sql<
        {
          revenue: string;
          outstanding: string;
          overdue_amount: string;
          new_orders: number;
          billed_period: string;
          payment_count: number;
        }[]
      >`
        select
          coalesce((select sum(amount) from payments
            where site_id = ${site.id} and status = 'confirmed' and paid_at between ${from}::date and ${to}::date), 0)::text as revenue,
          coalesce((select sum(total_amount - paid_amount) from invoices
            where site_id = ${site.id} and status in ('issued', 'partially_paid', 'overdue')), 0)::text as outstanding,
          coalesce((select sum(total_amount - paid_amount) from invoices
            where site_id = ${site.id} and status in ('issued', 'partially_paid', 'overdue') and due_date < ${today}::date), 0)::text as overdue_amount,
          (select count(*)::int from orders
            where site_id = ${site.id}
              and created_at >= (${from}::date at time zone ${site.timezone})
              and created_at < ((${to}::date + 1) at time zone ${site.timezone})) as new_orders,
          coalesce((select sum(total_amount) from invoices
            where site_id = ${site.id} and status <> 'void' and due_date between ${from}::date and ${to}::date), 0)::text as billed_period,
          (select count(*)::int from payments
            where site_id = ${site.id} and status = 'confirmed' and paid_at between ${from}::date and ${to}::date) as payment_count`,
      sql<{ name: string; count: number; amount: string }[]>`
        select pm.name, count(*)::int as count, coalesce(sum(py.amount), 0)::text as amount
        from payments py join payment_methods pm on pm.id = py.payment_method_id
        where py.site_id = ${site.id} and py.status = 'confirmed'
          and py.paid_at between ${from}::date and ${to}::date
        group by pm.name order by sum(py.amount) desc, pm.name`,
      sql<{ cluster_id: string; cluster_code: string; cluster_name: string; plot_type_name: string; orders: number; amount: string }[]>`
        select c.id as cluster_id, c.code as cluster_code, c.name as cluster_name, o.plot_type_name,
               count(*)::int as orders, coalesce(sum(o.total_amount), 0)::text as amount
        from orders o
        join plots p on p.id = o.plot_id
        join blocks b on b.id = p.block_id
        join clusters c on c.id = b.cluster_id
        where o.site_id = ${site.id} and o.status in ('booking', 'active', 'completed')
          and o.created_at >= (${from}::date at time zone ${site.timezone})
          and o.created_at < ((${to}::date + 1) at time zone ${site.timezone})
        group by c.id, c.sort_order, o.plot_type_name
        order by c.sort_order, c.name, o.plot_type_name`,
      sql<{ current: string; d1_30: string; d31_60: string; d61_90: string; over90: string }[]>`
        select
          coalesce(sum(case when due_date >= ${today}::date then total_amount - paid_amount else 0 end), 0)::text as current,
          coalesce(sum(case when ${today}::date - due_date between 1 and 30 then total_amount - paid_amount else 0 end), 0)::text as d1_30,
          coalesce(sum(case when ${today}::date - due_date between 31 and 60 then total_amount - paid_amount else 0 end), 0)::text as d31_60,
          coalesce(sum(case when ${today}::date - due_date between 61 and 90 then total_amount - paid_amount else 0 end), 0)::text as d61_90,
          coalesce(sum(case when ${today}::date - due_date > 90 then total_amount - paid_amount else 0 end), 0)::text as over90
        from invoices
        where site_id = ${site.id} and status in ('issued', 'partially_paid', 'overdue')`,
    ]);

    const s = summaryRows[0];
    const revenue = num(s.revenue);
    const billedPeriod = num(s.billed_period);
    return {
      period: { from, to, today, timezone: site.timezone },
      summary: {
        revenue,
        outstanding: num(s.outstanding),
        overdueAmount: num(s.overdue_amount),
        newOrders: s.new_orders,
        billedPeriod,
        paymentCount: s.payment_count,
        collectionRate: billedPeriod > 0 ? Math.round((revenue / billedPeriod) * 1000) / 10 : 0,
      },
      byMethod: methodRows.map((row) => ({ methodName: row.name, count: row.count, amount: num(row.amount) })),
      byCluster: clusterRows.map((row) => ({
        clusterId: row.cluster_id,
        clusterCode: row.cluster_code,
        clusterName: row.cluster_name,
        plotTypeName: row.plot_type_name,
        orders: row.orders,
        amount: num(row.amount),
      })),
      aging: {
        current: num(agingRows[0].current),
        days1to30: num(agingRows[0].d1_30),
        days31to60: num(agingRows[0].d31_60),
        days61to90: num(agingRows[0].d61_90),
        over90: num(agingRows[0].over90),
      },
    };
  })
  .get("/reports/export", async ({ request, query, set }) => {
    const actor = await requireUser(request);
    const site = await getActiveSite(sql, actor.siteId);
    const type = queryString(query, "type") ?? "invoices";
    const from = queryString(query, "from") ?? null;
    const to = queryString(query, "to") ?? null;
    const status = queryString(query, "status") ?? null;
    const errors: FieldError[] = [];
    if (!["invoices", "payments"].includes(type)) errors.push({ path: "type", message: "Jenis ekspor harus invoices atau payments." });
    if (from && !isDateOnly(from)) errors.push({ path: "from", message: "Tanggal awal tidak valid." });
    if (to && !isDateOnly(to)) errors.push({ path: "to", message: "Tanggal akhir tidak valid." });
    if (from && to && isDateOnly(from) && isDateOnly(to) && from > to) {
      errors.push({ path: "to", message: "Tanggal akhir tidak boleh sebelum tanggal awal." });
    }
    if (status) {
      const valid = type === "payments" ? PAYMENT_STATUSES : INVOICE_STATUSES;
      if (!valid.includes(status as never)) errors.push({ path: "status", message: "Filter status tidak valid untuk jenis ekspor ini." });
    }
    if (errors.length > 0) throw validationError(errors);

    let lines: string[] = [];
    if (type === "invoices") {
      const rows = await sql<
        {
          code: string;
          order_code: string;
          customer_name: string;
          customer_phone: string;
          plot_code: string;
          kind: string;
          installment_no: number | null;
          total_amount: string;
          paid_amount: string;
          due_date: string;
          status: string;
        }[]
      >`
        select i.code, o.code as order_code, c.full_name as customer_name, c.phone as customer_phone,
               p.code as plot_code, i.kind, i.installment_no, i.total_amount::text as total_amount,
               i.paid_amount::text as paid_amount, i.due_date::text as due_date, i.status
        from invoices i
        join orders o on o.id = i.order_id
        join customers c on c.id = o.customer_id
        join plots p on p.id = o.plot_id
        where i.site_id = ${site.id}
          and (${from}::date is null or i.due_date >= ${from}::date)
          and (${to}::date is null or i.due_date <= ${to}::date)
          and (${status}::text is null or i.status = ${status}::text)
        order by i.due_date, i.code`;
      lines.push(
        csvLine(["Kode Tagihan", "Kode Pesanan", "Pelanggan", "Telepon", "Kavling", "Jenis", "Angsuran Ke", "Total", "Dibayar", "Sisa", "Jatuh Tempo", "Status"]),
      );
      for (const row of rows) {
        lines.push(
          csvLine([
            row.code,
            row.order_code,
            row.customer_name,
            row.customer_phone,
            row.plot_code,
            row.kind,
            row.installment_no ?? "",
            num(row.total_amount),
            num(row.paid_amount),
            num(row.total_amount) - num(row.paid_amount),
            row.due_date,
            row.status,
          ]),
        );
      }
    } else {
      const rows = await sql<
        {
          code: string;
          invoice_code: string;
          order_code: string;
          customer_name: string;
          paid_at: string;
          method_name: string;
          amount: string;
          status: string;
          reference: string | null;
          notes: string | null;
          recorded_by_name: string | null;
          confirmed_by_name: string | null;
        }[]
      >`
        select py.code, i.code as invoice_code, o.code as order_code, c.full_name as customer_name,
               py.paid_at::text as paid_at, pm.name as method_name, py.amount::text as amount, py.status,
               py.reference, py.notes, ru.name as recorded_by_name, cu.name as confirmed_by_name
        from payments py
        join invoices i on i.id = py.invoice_id
        join orders o on o.id = i.order_id
        join customers c on c.id = py.customer_id
        join payment_methods pm on pm.id = py.payment_method_id
        left join users ru on ru.id = py.recorded_by
        left join users cu on cu.id = py.confirmed_by
        where py.site_id = ${site.id}
          and (${from}::date is null or py.paid_at >= ${from}::date)
          and (${to}::date is null or py.paid_at <= ${to}::date)
          and (${status}::text is null or py.status = ${status}::text)
        order by py.paid_at, py.code`;
      lines.push(
        csvLine(["Kode Pembayaran", "Kode Tagihan", "Kode Pesanan", "Pelanggan", "Tanggal Bayar", "Metode", "Jumlah", "Status", "Referensi", "Catatan", "Dicatat Oleh", "Dikonfirmasi Oleh"]),
      );
      for (const row of rows) {
        lines.push(
          csvLine([
            row.code,
            row.invoice_code,
            row.order_code,
            row.customer_name,
            row.paid_at,
            row.method_name,
            num(row.amount),
            row.status,
            row.reference ?? "",
            row.notes ?? "",
            row.recorded_by_name ?? "",
            row.confirmed_by_name ?? "",
          ]),
        );
      }
    }

    const stamp = new Date().toISOString().slice(0, 10);
    const filename = `pusara-${type}-${from ?? "awal"}-${to ?? stamp}.csv`;
    set.headers["content-type"] = "text/csv; charset=utf-8";
    set.headers["content-disposition"] = `attachment; filename="${filename}"`;
    return `\uFEFF${lines.join("\r\n")}\r\n`;
  });

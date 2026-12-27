import { Elysia } from "elysia";
import { sql } from "../db/client";
import { todayIn } from "../lib/dates";
import { assertUuidParam } from "../lib/db-utils";
import { notFound, validationError, type FieldError } from "../lib/errors";
import { isDateOnly, queryString } from "../lib/validate";
import { FINANCE_ROLES, requireUser } from "../middleware/auth";
import { getActiveSite } from "../services/site";
import { parseReason, recordPayment, rejectPayment, confirmPayment, voidInvoice, voidPayment } from "../services/payments";

const INVOICE_STATUSES = ["issued", "partially_paid", "paid", "overdue", "void"] as const;

export const invoiceRoutes = new Elysia({ tags: ["billing"] })
  .get("/invoices", async ({ request, query }) => {
    const actor = await requireUser(request);
    const site = await getActiveSite(sql, actor.siteId);
    const today = todayIn(site.timezone);
    const statusRaw = queryString(query, "status") ?? null;
    const from = queryString(query, "from") ?? null;
    const to = queryString(query, "to") ?? null;
    const errors: FieldError[] = [];
    if (statusRaw && !INVOICE_STATUSES.includes(statusRaw as (typeof INVOICE_STATUSES)[number])) {
      errors.push({ path: "status", message: "Filter status tagihan tidak valid." });
    }
    if (from && !isDateOnly(from)) errors.push({ path: "from", message: "Tanggal awal tidak valid." });
    if (to && !isDateOnly(to)) errors.push({ path: "to", message: "Tanggal akhir tidak valid." });
    if (from && to && isDateOnly(from) && isDateOnly(to) && from > to) {
      errors.push({ path: "to", message: "Tanggal akhir tidak boleh sebelum tanggal awal." });
    }
    if (errors.length > 0) throw validationError(errors);

    const q = queryString(query, "q") ?? null;
    const pattern = q ? `%${q.replace(/[%_]/g, "\\$&")}%` : null;
    const rows = await sql<
      {
        id: string;
        code: string;
        kind: string;
        installment_no: number | null;
        total_amount: string;
        paid_amount: string;
        due_date: string;
        status: string;
        order_id: string;
        order_code: string;
        scheme: string;
        customer_id: string;
        customer_name: string;
        customer_phone: string;
        plot_code: string;
        days_overdue: number;
      }[]
    >`
      select i.id, i.code, i.kind, i.installment_no, i.total_amount::text as total_amount,
             i.paid_amount::text as paid_amount, i.due_date::text as due_date, i.status,
             o.id as order_id, o.code as order_code, o.scheme,
             c.id as customer_id, c.full_name as customer_name, c.phone as customer_phone,
             p.code as plot_code, (${today}::date - i.due_date)::int as days_overdue
      from invoices i
      join orders o on o.id = i.order_id
      join customers c on c.id = o.customer_id
      join plots p on p.id = o.plot_id
      where i.site_id = ${actor.siteId}
        and (${statusRaw}::text is null or i.status = ${statusRaw}::text)
        and (${from}::date is null or i.due_date >= ${from}::date)
        and (${to}::date is null or i.due_date <= ${to}::date)
        and (${pattern}::text is null or i.code ilike ${pattern}::text or o.code ilike ${pattern}::text
             or c.full_name ilike ${pattern}::text or p.code ilike ${pattern}::text)
      order by i.due_date desc, i.created_at desc
      limit 300`;
    return {
      items: rows.map((row) => ({
        id: row.id,
        code: row.code,
        kind: row.kind,
        installmentNo: row.installment_no,
        totalAmount: Number(row.total_amount),
        paidAmount: Number(row.paid_amount),
        remaining: Number(row.total_amount) - Number(row.paid_amount),
        dueDate: row.due_date,
        status: row.status,
        daysOverdue: row.days_overdue,
        order: { id: row.order_id, code: row.order_code, scheme: row.scheme },
        customer: { id: row.customer_id, fullName: row.customer_name, phone: row.customer_phone },
        plotCode: row.plot_code,
      })),
    };
  })
  .get("/invoices/:id", async ({ request, params }) => {
    const actor = await requireUser(request);
    const id = assertUuidParam(params.id, "Tagihan");
    const site = await getActiveSite(sql, actor.siteId);
    const today = todayIn(site.timezone);
    const [invoice] = await sql<
      {
        id: string;
        code: string;
        kind: string;
        installment_no: number | null;
        total_amount: string;
        paid_amount: string;
        due_date: string;
        status: string;
        issued_at: Date;
        paid_at: Date | null;
        voided_at: Date | null;
        void_reason: string | null;
        order_id: string;
        order_code: string;
        order_status: string;
        scheme: string;
        customer_id: string;
        customer_code: string;
        customer_name: string;
        customer_phone: string;
        plot_id: string;
        plot_code: string;
        cluster_name: string;
        block_name: string;
        days_overdue: number;
      }[]
    >`
      select i.id, i.code, i.kind, i.installment_no, i.total_amount::text as total_amount,
             i.paid_amount::text as paid_amount, i.due_date::text as due_date, i.status, i.issued_at,
             i.paid_at, i.voided_at, i.void_reason, o.id as order_id, o.code as order_code,
             o.status as order_status, o.scheme, c.id as customer_id, c.code as customer_code,
             c.full_name as customer_name, c.phone as customer_phone, p.id as plot_id, p.code as plot_code,
             cl.name as cluster_name, b.name as block_name, (${today}::date - i.due_date)::int as days_overdue
      from invoices i
      join orders o on o.id = i.order_id
      join customers c on c.id = o.customer_id
      join plots p on p.id = o.plot_id
      join blocks b on b.id = p.block_id
      join clusters cl on cl.id = b.cluster_id
      where i.id = ${id} and i.site_id = ${actor.siteId} limit 1`;
    if (!invoice) throw notFound("Tagihan tidak ditemukan.");

    const payments = await sql<
      {
        id: string;
        code: string;
        amount: string;
        paid_at: string;
        status: string;
        payment_method_id: number;
        payment_method_name: string;
        reference: string | null;
        notes: string | null;
        created_at: Date;
        recorded_by_name: string | null;
        confirmed_by_name: string | null;
        confirmed_at: Date | null;
        rejected_by_name: string | null;
        rejected_at: Date | null;
        reject_reason: string | null;
        voided_by_name: string | null;
        voided_at: Date | null;
        void_reason: string | null;
      }[]
    >`
      select py.id, py.code, py.amount::text as amount, py.paid_at::text as paid_at, py.status,
             pm.id as payment_method_id, pm.name as payment_method_name, py.reference, py.notes, py.created_at,
             ru.name as recorded_by_name, cu.name as confirmed_by_name, py.confirmed_at,
             rju.name as rejected_by_name, py.rejected_at, py.reject_reason,
             vu.name as voided_by_name, py.voided_at, py.void_reason
      from payments py
      join payment_methods pm on pm.id = py.payment_method_id
      left join users ru on ru.id = py.recorded_by
      left join users cu on cu.id = py.confirmed_by
      left join users rju on rju.id = py.rejected_by
      left join users vu on vu.id = py.voided_by
      where py.invoice_id = ${id}
      order by py.created_at desc`;

    return {
      invoice: {
        id: invoice.id,
        code: invoice.code,
        kind: invoice.kind,
        installmentNo: invoice.installment_no,
        totalAmount: Number(invoice.total_amount),
        paidAmount: Number(invoice.paid_amount),
        remaining: Number(invoice.total_amount) - Number(invoice.paid_amount),
        dueDate: invoice.due_date,
        status: invoice.status,
        issuedAt: invoice.issued_at,
        paidAt: invoice.paid_at,
        voidedAt: invoice.voided_at,
        voidReason: invoice.void_reason,
        daysOverdue: invoice.days_overdue,
        orderId: invoice.order_id,
        orderCode: invoice.order_code,
        orderStatus: invoice.order_status,
        scheme: invoice.scheme,
        customer: { id: invoice.customer_id, code: invoice.customer_code, fullName: invoice.customer_name, phone: invoice.customer_phone },
        plot: { id: invoice.plot_id, code: invoice.plot_code, clusterName: invoice.cluster_name, blockName: invoice.block_name },
      },
      payments: payments.map((payment) => ({
        id: payment.id,
        code: payment.code,
        amount: Number(payment.amount),
        paidAt: payment.paid_at,
        status: payment.status,
        paymentMethodId: payment.payment_method_id,
        paymentMethodName: payment.payment_method_name,
        reference: payment.reference,
        notes: payment.notes,
        createdAt: payment.created_at,
        recordedByName: payment.recorded_by_name,
        confirmedByName: payment.confirmed_by_name,
        confirmedAt: payment.confirmed_at,
        rejectedByName: payment.rejected_by_name,
        rejectedAt: payment.rejected_at,
        rejectReason: payment.reject_reason,
        voidedByName: payment.voided_by_name,
        voidedAt: payment.voided_at,
        voidReason: payment.void_reason,
      })),
    };
  })
  .post("/invoices/:id/void", async ({ request, params, body }) => {
    const actor = await requireUser(request, FINANCE_ROLES);
    const id = assertUuidParam(params.id, "Tagihan");
    const reason = parseReason(body, "Alasan void tagihan");
    await voidInvoice(id, reason, actor);
    return { ok: true, status: "void" };
  })
  .post("/invoices/:id/payments", async ({ request, params, body, set }) => {
    const actor = await requireUser(request);
    const id = assertUuidParam(params.id, "Tagihan");
    const result = await recordPayment({
      invoiceId: id,
      body,
      idempotencyKey: request.headers.get("idempotency-key"),
      actor,
    });
    set.status = result.replayed ? 200 : 201;
    return {
      id: result.paymentId,
      code: result.code,
      invoiceId: result.invoiceId,
      status: result.status,
      replayed: result.replayed,
    };
  })
  .post("/payments/:id/confirm", async ({ request, params }) => {
    const actor = await requireUser(request, FINANCE_ROLES);
    const id = assertUuidParam(params.id, "Pembayaran");
    const result = await confirmPayment(id, actor);
    return { ok: true, ...result };
  })
  .post("/payments/:id/reject", async ({ request, params, body }) => {
    const actor = await requireUser(request, FINANCE_ROLES);
    const id = assertUuidParam(params.id, "Pembayaran");
    const reason = parseReason(body, "Alasan penolakan pembayaran");
    const result = await rejectPayment(id, reason, actor);
    return { ok: true, ...result };
  })
  .post("/payments/:id/void", async ({ request, params, body }) => {
    const actor = await requireUser(request, FINANCE_ROLES);
    const id = assertUuidParam(params.id, "Pembayaran");
    const reason = parseReason(body, "Alasan void pembayaran");
    const result = await voidPayment(id, reason, actor);
    return { ok: true, ...result };
  });

import { Elysia } from "elysia";
import { sql, type Queryable } from "../db/client";
import { assertUuidParam } from "../lib/db-utils";
import { notFound, validationError } from "../lib/errors";
import { queryString } from "../lib/validate";
import { OPERATIONS_ROLES, requireUser } from "../middleware/auth";
import { cancelOrder, createOrder, parseCancelReason } from "../services/orders";

const ORDER_STATUSES = ["booking", "active", "completed", "cancelled", "expired"] as const;

async function fetchOrderDetail(db: Queryable, siteId: string, id: string) {
  const [order] = await db<
    {
      id: string;
      code: string;
      status: string;
      scheme: string;
      unit_price: string;
      admin_fee: string;
      total_amount: string;
      expires_at: Date | null;
      notes: string | null;
      created_at: Date;
      completed_at: Date | null;
      cancelled_at: Date | null;
      cancel_reason: string | null;
      request_id: string | null;
      plot_type_name: string;
      customer_id: string;
      customer_code: string;
      customer_name: string;
      customer_phone: string;
      customer_email: string | null;
      customer_identity: string | null;
      customer_address: string | null;
      plot_id: string;
      plot_code: string;
      cluster_name: string;
      cluster_code: string;
      block_name: string;
      created_by_name: string | null;
    }[]
  >`
    select o.id, o.code, o.status, o.scheme, o.unit_price::text as unit_price, o.admin_fee::text as admin_fee,
           o.total_amount::text as total_amount, o.expires_at, o.notes, o.created_at, o.completed_at,
           o.cancelled_at, o.cancel_reason, o.request_id, o.plot_type_name,
           c.id as customer_id, c.code as customer_code, c.full_name as customer_name, c.phone as customer_phone,
           c.email as customer_email, c.identity_number as customer_identity, c.address as customer_address,
           p.id as plot_id, p.code as plot_code, cl.name as cluster_name, cl.code as cluster_code, b.name as block_name,
           u.name as created_by_name
    from orders o
    join customers c on c.id = o.customer_id
    join plots p on p.id = o.plot_id
    join blocks b on b.id = p.block_id
    join clusters cl on cl.id = b.cluster_id
    left join users u on u.id = o.created_by
    where o.id = ${id} and o.site_id = ${siteId} limit 1`;
  if (!order) throw notFound("Pesanan tidak ditemukan.");

  const [agreements, invoiceRows, scheduleRows, paymentRows] = await Promise.all([
    db<
      {
        id: string;
        total_amount: string;
        down_payment: string;
        tenor: number;
        installment_amount: string;
        final_installment_amount: string;
        order_date: string;
        last_payment_date: string;
        status: string;
      }[]
    >`
      select id, total_amount::text as total_amount, down_payment::text as down_payment, tenor,
             installment_amount::text as installment_amount, final_installment_amount::text as final_installment_amount,
             order_date::text as order_date, last_payment_date::text as last_payment_date, status
      from payment_agreements where order_id = ${id} limit 1`,
    db<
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
      }[]
    >`
      select id, code, kind, installment_no, total_amount::text as total_amount, paid_amount::text as paid_amount,
             due_date::text as due_date, status, issued_at, paid_at, voided_at, void_reason
      from invoices where order_id = ${id}
      order by due_date, installment_no nulls first, created_at`,
    db<
      {
        id: string;
        installment_no: number;
        due_date: string;
        amount_due: string;
        amount_paid: string;
        status: string;
        invoice_id: string;
        invoice_code: string;
        invoice_status: string;
      }[]
    >`
      select s.id, s.installment_no, s.due_date::text as due_date, s.amount_due::text as amount_due,
             s.amount_paid::text as amount_paid, s.status, s.invoice_id, i.code as invoice_code, i.status as invoice_status
      from installment_schedules s
      join payment_agreements a on a.id = s.agreement_id
      join invoices i on i.id = s.invoice_id
      where a.order_id = ${id} order by s.installment_no`,
    db<
      {
        id: string;
        code: string;
        amount: string;
        paid_at: string;
        status: string;
        payment_method_name: string;
        invoice_id: string;
        invoice_code: string;
        reference: string | null;
        notes: string | null;
        created_at: Date;
        recorded_by_name: string | null;
        confirmed_by_name: string | null;
        confirmed_at: Date | null;
        reject_reason: string | null;
        void_reason: string | null;
      }[]
    >`
      select py.id, py.code, py.amount::text as amount, py.paid_at::text as paid_at, py.status,
             pm.name as payment_method_name, py.invoice_id, i.code as invoice_code, py.reference, py.notes,
             py.created_at, ru.name as recorded_by_name, cu.name as confirmed_by_name, py.confirmed_at,
             py.reject_reason, py.void_reason
      from payments py
      join invoices i on i.id = py.invoice_id
      join payment_methods pm on pm.id = py.payment_method_id
      left join users ru on ru.id = py.recorded_by
      left join users cu on cu.id = py.confirmed_by
      where i.order_id = ${id}
      order by py.created_at desc`,
  ]);

  const agreement = agreements[0];
  return {
    order: {
      id: order.id,
      code: order.code,
      status: order.status,
      scheme: order.scheme,
      unitPrice: Number(order.unit_price),
      adminFee: Number(order.admin_fee),
      totalAmount: Number(order.total_amount),
      expiresAt: order.expires_at,
      notes: order.notes,
      createdAt: order.created_at,
      completedAt: order.completed_at,
      cancelledAt: order.cancelled_at,
      cancelReason: order.cancel_reason,
      requestId: order.request_id,
      plotTypeName: order.plot_type_name,
      createdByName: order.created_by_name,
      customer: {
        id: order.customer_id,
        code: order.customer_code,
        fullName: order.customer_name,
        phone: order.customer_phone,
        email: order.customer_email,
        identityNumber: order.customer_identity,
        address: order.customer_address,
      },
      plot: {
        id: order.plot_id,
        code: order.plot_code,
        cluster: { code: order.cluster_code, name: order.cluster_name },
        block: { name: order.block_name },
      },
    },
    agreement: agreement
      ? {
          id: agreement.id,
          totalAmount: Number(agreement.total_amount),
          downPayment: Number(agreement.down_payment),
          tenor: agreement.tenor,
          installmentAmount: Number(agreement.installment_amount),
          finalInstallmentAmount: Number(agreement.final_installment_amount),
          orderDate: agreement.order_date,
          lastPaymentDate: agreement.last_payment_date,
          status: agreement.status,
        }
      : null,
    invoices: invoiceRows.map((invoice) => ({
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
    })),
    schedules: scheduleRows.map((schedule) => ({
      id: schedule.id,
      installmentNo: schedule.installment_no,
      dueDate: schedule.due_date,
      amountDue: Number(schedule.amount_due),
      amountPaid: Number(schedule.amount_paid),
      status: schedule.status,
      invoiceId: schedule.invoice_id,
      invoiceCode: schedule.invoice_code,
      invoiceStatus: schedule.invoice_status,
    })),
    payments: paymentRows.map((payment) => ({
      id: payment.id,
      code: payment.code,
      amount: Number(payment.amount),
      paidAt: payment.paid_at,
      status: payment.status,
      paymentMethodName: payment.payment_method_name,
      invoiceId: payment.invoice_id,
      invoiceCode: payment.invoice_code,
      reference: payment.reference,
      notes: payment.notes,
      createdAt: payment.created_at,
      recordedByName: payment.recorded_by_name,
      confirmedByName: payment.confirmed_by_name,
      confirmedAt: payment.confirmed_at,
      rejectReason: payment.reject_reason,
      voidReason: payment.void_reason,
    })),
  };
}

export const orderRoutes = new Elysia({ tags: ["orders"] })
  .get("/orders", async ({ request, query }) => {
    const actor = await requireUser(request);
    const statusRaw = queryString(query, "status") ?? null;
    if (statusRaw && !ORDER_STATUSES.includes(statusRaw as (typeof ORDER_STATUSES)[number])) {
      throw validationError([{ path: "status", message: "Filter status pesanan tidak valid." }]);
    }
    const q = queryString(query, "q") ?? null;
    const pattern = q ? `%${q.replace(/[%_]/g, "\\$&")}%` : null;
    const rows = await sql<
      {
        id: string;
        code: string;
        status: string;
        scheme: string;
        total_amount: string;
        created_at: Date;
        expires_at: Date | null;
        completed_at: Date | null;
        plot_type_name: string;
        customer_id: string;
        customer_name: string;
        customer_phone: string;
        plot_id: string;
        plot_code: string;
        invoice_count: number;
        paid_invoice_count: number;
        outstanding: string;
        next_due_date: string | null;
      }[]
    >`
      select o.id, o.code, o.status, o.scheme, o.total_amount::text as total_amount, o.created_at, o.expires_at,
             o.completed_at, o.plot_type_name, c.id as customer_id, c.full_name as customer_name, c.phone as customer_phone,
             p.id as plot_id, p.code as plot_code,
             (select count(*)::int from invoices i where i.order_id = o.id) as invoice_count,
             (select count(*)::int from invoices i where i.order_id = o.id and i.status = 'paid') as paid_invoice_count,
             (select coalesce(sum(i.total_amount - i.paid_amount), 0)::text from invoices i
               where i.order_id = o.id and i.status in ('issued', 'partially_paid', 'overdue')) as outstanding,
             (select min(i.due_date)::text from invoices i
               where i.order_id = o.id and i.status in ('issued', 'partially_paid', 'overdue')) as next_due_date
      from orders o
      join customers c on c.id = o.customer_id
      join plots p on p.id = o.plot_id
      where o.site_id = ${actor.siteId}
        and (${statusRaw}::text is null or o.status = ${statusRaw}::text)
        and (${pattern}::text is null or o.code ilike ${pattern}::text or c.full_name ilike ${pattern}::text
             or p.code ilike ${pattern}::text)
      order by o.created_at desc
      limit 300`;
    return {
      items: rows.map((row) => ({
        id: row.id,
        code: row.code,
        status: row.status,
        scheme: row.scheme,
        totalAmount: Number(row.total_amount),
        outstanding: Number(row.outstanding),
        invoiceCount: row.invoice_count,
        paidInvoiceCount: row.paid_invoice_count,
        nextDueDate: row.next_due_date,
        plotTypeName: row.plot_type_name,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        completedAt: row.completed_at,
        customer: { id: row.customer_id, fullName: row.customer_name, phone: row.customer_phone },
        plot: { id: row.plot_id, code: row.plot_code },
      })),
    };
  })
  .post("/orders", async ({ request, body, set }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const result = await createOrder({
      body,
      idempotencyKey: request.headers.get("idempotency-key"),
      actor,
    });
    set.status = result.replayed ? 200 : 201;
    return { id: result.orderId, code: result.code, replayed: result.replayed };
  })
  .get("/orders/:id", async ({ request, params }) => {
    const actor = await requireUser(request);
    const id = assertUuidParam(params.id, "Pesanan");
    return fetchOrderDetail(sql, actor.siteId, id);
  })
  .post("/orders/:id/cancel", async ({ request, params, body }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const id = assertUuidParam(params.id, "Pesanan");
    const reason = await parseCancelReason(body);
    await cancelOrder(id, reason, actor);
    return { ok: true, status: "cancelled" };
  });

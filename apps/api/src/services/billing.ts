import type { Queryable, Tx } from "../db/client";
import { todayIn } from "../lib/dates";

/**
 * Kunci advisory per pesanan. Semua mutasi keuangan (buat pesanan, catat/konfirmasi/tolak/void
 * pembayaran, batal, kedaluwarsa, sapuan) mengambil kunci ini lebih dulu sehingga urutan kunci
 * selalu konsisten: order → invoice → payment. Row lock tetap dipakai untuk integritas baris.
 */
export async function lockOrder(db: Queryable, orderId: string): Promise<void> {
  await db`select pg_advisory_xact_lock(hashtext('pusara:order'), hashtext(${orderId}::text))`;
}

export async function lockIdempotency(db: Queryable, scope: string, key: string): Promise<void> {
  await db`select pg_advisory_xact_lock(hashtext('pusara:idem'), hashtext(${`${scope}:${key}`}))`;
}

export interface InvoiceRow {
  id: string;
  site_id: string;
  order_id: string;
  code: string;
  kind: "full" | "down_payment" | "installment";
  installment_no: number | null;
  total_amount: string;
  paid_amount: string;
  due_date: string;
  status: "issued" | "partially_paid" | "paid" | "overdue" | "void";
  issued_at: Date;
  paid_at: Date | null;
  voided_at: Date | null;
  void_reason: string | null;
}

export async function recomputeInvoice(
  tx: Tx,
  invoiceId: string,
  today: string,
): Promise<InvoiceRow | null> {
  const [pre] = await tx<{ order_id: string }[]>`select order_id from invoices where id = ${invoiceId} limit 1`;
  if (!pre) return null;
  await lockOrder(tx, pre.order_id);
  const [inv] = await tx<InvoiceRow[]>`
    select id, site_id, order_id, code, kind, installment_no, total_amount::text as total_amount,
           paid_amount::text as paid_amount, due_date::text as due_date, status, issued_at, paid_at,
           voided_at, void_reason
    from invoices where id = ${invoiceId} for update`;
  if (!inv) return null;
  if (inv.status === "void") return inv;

  const [sum] = await tx<{ paid: string }[]>`
    select coalesce(sum(amount), 0)::text as paid from payments
    where invoice_id = ${invoiceId} and status = 'confirmed'`;
  const paid = Number(sum.paid);
  const total = Number(inv.total_amount);
  let nextStatus: InvoiceRow["status"];
  if (paid >= total) nextStatus = "paid";
  else if (inv.due_date < today) nextStatus = "overdue";
  else if (paid > 0) nextStatus = "partially_paid";
  else nextStatus = "issued";

  const [updated] = await tx<InvoiceRow[]>`
    update invoices
    set paid_amount = ${paid},
        status = ${nextStatus},
        paid_at = case when ${nextStatus} = 'paid' then coalesce(paid_at, now()) else null end
    where id = ${invoiceId}
    returning id, site_id, order_id, code, kind, installment_no, total_amount::text as total_amount,
              paid_amount::text as paid_amount, due_date::text as due_date, status, issued_at, paid_at,
              voided_at, void_reason`;
  return updated;
}

interface OrderForRecompute {
  id: string;
  site_id: string;
  plot_id: string;
  scheme: "full" | "installment";
  status: "booking" | "active" | "completed" | "cancelled" | "expired";
  completed_at: Date | null;
  cancelled_at: Date | null;
  cancel_reason: string | null;
}

/**
 * Hitung ulang status pesanan, kavling, agreement, dan seluruh jadwal dari ledger invoice.
 * Status invoice sendiri dihitung oleh recomputeInvoice; fungsi ini membaca status tersebut.
 */
export async function recomputeOrder(
  tx: Tx,
  orderId: string,
  today: string,
): Promise<"booking" | "active" | "completed" | "cancelled" | "expired" | null> {
  await lockOrder(tx, orderId);
  const [order] = await tx<OrderForRecompute[]>`
    select id, site_id, plot_id, scheme, status, completed_at, cancelled_at, cancel_reason
    from orders where id = ${orderId} for update`;
  if (!order) return null;

  const agreementRows = await tx<{ id: string }[]>`
    select id from payment_agreements where order_id = ${orderId} limit 1`;
  const agreement = agreementRows[0];

  if (order.status === "cancelled" || order.status === "expired") {
    if (agreement) {
      await tx`update payment_agreements set status = 'cancelled' where id = ${agreement.id}`;
      await tx`update installment_schedules set status = 'cancelled' where agreement_id = ${agreement.id}`;
    }
    return order.status;
  }

  const invoices = await tx<
    { id: string; kind: InvoiceRow["kind"]; total_amount: string; paid_amount: string; due_date: string; status: InvoiceRow["status"] }[]
  >`
    select id, kind, total_amount::text as total_amount, paid_amount::text as paid_amount,
           due_date::text as due_date, status
    from invoices where order_id = ${orderId} order by due_date, installment_no nulls first`;

  const nonVoid = invoices.filter((invoice) => invoice.status !== "void");
  const allPaid = nonVoid.length > 0 && nonVoid.every((invoice) => invoice.status === "paid");
  const confirmedTotal = invoices.reduce((sum, invoice) => sum + Number(invoice.paid_amount), 0);

  let nextStatus: "booking" | "active" | "completed";
  if (order.scheme === "full") {
    nextStatus = invoices.some((invoice) => invoice.status === "paid") ? "completed" : "booking";
  } else {
    nextStatus = allPaid ? "completed" : confirmedTotal > 0 ? "active" : "booking";
  }

  await tx`
    update orders
    set status = ${nextStatus},
        completed_at = case when ${nextStatus} = 'completed' then coalesce(completed_at, now()) else null end
    where id = ${orderId}`;

  await tx`
    update plots
    set status = ${nextStatus === "completed" ? "sold" : "reserved"}, block_reason = null, blocked_at = null
    where id = ${order.plot_id}`;

  if (agreement) {
    let agreementStatus: "active" | "completed" | "overdue" = "active";
    if (allPaid) agreementStatus = "completed";
    else if (nonVoid.some((invoice) => invoice.status !== "paid" && invoice.due_date < today)) {
      agreementStatus = "overdue";
    }
    await tx`update payment_agreements set status = ${agreementStatus} where id = ${agreement.id}`;

    await tx`
      update installment_schedules s
      set amount_paid = i.paid_amount,
          status = case
            when i.status = 'void' then 'cancelled'
            when i.status = 'paid' then 'paid'
            when s.due_date < ${today}::date then 'overdue'
            else 'pending'
          end
      from invoices i
      where s.invoice_id = i.id and s.agreement_id = ${agreement.id}`;
  }
  return nextStatus;
}

/** Versi read-only untuk tampilan: tanggal hari ini di zona waktu lokasi. */
export function siteToday(timezone: string): string {
  return todayIn(timezone);
}

import { sql, type Tx } from "../db/client";
import { nextYearCode } from "../lib/codes";
import { stableHash } from "../lib/crypto";
import { todayIn } from "../lib/dates";
import { conflict, notFound, unprocessable, validationError, type FieldError } from "../lib/errors";
import { asBody, Checker } from "../lib/validate";
import type { Actor } from "../middleware/auth";
import { writeAudit } from "./audit";
import { lockIdempotency, lockOrder, recomputeInvoice, recomputeOrder } from "./billing";
import { getActiveSite } from "./site";

type PaymentStatus = "pending" | "confirmed" | "rejected" | "voided";
type InvoiceStatus = "issued" | "partially_paid" | "paid" | "overdue" | "void";

interface InvoiceLockRow {
  id: string;
  site_id: string;
  order_id: string;
  kind: "full" | "down_payment" | "installment";
  total_amount: string;
  paid_amount: string;
  due_date: string;
  status: InvoiceStatus;
  customer_id: string;
  order_status: string;
}

interface PaymentLockRow {
  id: string;
  site_id: string;
  invoice_id: string;
  code: string;
  amount: string;
  status: PaymentStatus;
}

const PAYABLE_INVOICE: readonly InvoiceStatus[] = ["issued", "partially_paid", "overdue"];

function fieldError(path: string, message: string, summary?: string): FieldError {
  return { path, message, summary };
}

export interface RecordPaymentResult {
  paymentId: string;
  invoiceId: string;
  code: string;
  status: PaymentStatus;
  replayed: boolean;
}

export async function recordPayment(input: {
  invoiceId: string;
  body: unknown;
  idempotencyKey: string | null;
  actor: Actor;
}): Promise<RecordPaymentResult> {
  const body = asBody(input.body);
  const errors: FieldError[] = [];
  const idem = (input.idempotencyKey ?? "").trim();
  if (!idem) errors.push(fieldError("idempotency-key", "Header Idempotency-Key wajib diisi.", "wajib"));
  else if (idem.length > 120) errors.push(fieldError("idempotency-key", "Idempotency-Key maksimal 120 karakter.", "terlalu panjang"));

  const c = new Checker();
  const amount = c.int(body, "amount", "Jumlah pembayaran", { required: true, min: 1, max: 1_000_000_000_000 });
  const paidAt = c.date(body, "paidAt", "Tanggal pembayaran");
  const paymentMethodId = c.int(body, "paymentMethodId", "Metode pembayaran", { required: true, min: 1 });
  const reference = c.optionalString(body, "reference", "Referensi", 120);
  const notes = c.optionalString(body, "notes", "Catatan", 500);
  const requestedStatus = c.enum(body, "status", "Status pembayaran", ["pending", "confirmed"] as const);
  if (!c.ok) c.fail();
  if (errors.length > 0) throw validationError(errors);

  const effectiveStatus: "pending" | "confirmed" =
    input.actor.role === "manager" ? "pending" : (requestedStatus ?? "confirmed");
  const idemHash = stableHash({
    invoiceId: input.invoiceId,
    amount: amount!,
    paidAt: paidAt ?? null,
    paymentMethodId: paymentMethodId!,
    reference: reference ?? null,
    notes: notes ?? null,
    status: effectiveStatus,
  });

  return sql.begin(async (tx) => {
    const site = await getActiveSite(tx, input.actor.siteId);
    await lockIdempotency(tx, "payment", idem);

    const [existing] = await tx<{ id: string; invoice_id: string; code: string; status: PaymentStatus; idempotency_hash: string | null }[]>`
      select id, invoice_id, code, status, idempotency_hash from payments
      where site_id = ${site.id} and idempotency_key = ${idem} limit 1`;
    if (existing) {
      if (existing.idempotency_hash !== idemHash) {
        throw conflict("IDEMPOTENCY_CONFLICT", "Idempotency-Key sudah dipakai untuk pembayaran dengan data berbeda.");
      }
      return {
        paymentId: existing.id,
        invoiceId: existing.invoice_id,
        code: existing.code,
        status: existing.status,
        replayed: true,
      };
    }

    const [pre] = await tx<{ order_id: string }[]>`
      select order_id from invoices where id = ${input.invoiceId} and site_id = ${site.id} limit 1`;
    if (!pre) throw notFound("Tagihan tidak ditemukan.");
    await lockOrder(tx, pre.order_id);

    const [invoice] = await tx<InvoiceLockRow[]>`
      select i.id, i.site_id, i.order_id, i.kind, i.total_amount::text as total_amount,
             i.paid_amount::text as paid_amount, i.due_date::text as due_date, i.status,
             o.customer_id, o.status as order_status
      from invoices i join orders o on o.id = i.order_id
      where i.id = ${input.invoiceId} and i.site_id = ${site.id}
      for update of i`;
    if (!invoice) throw notFound("Tagihan tidak ditemukan.");
    if (!PAYABLE_INVOICE.includes(invoice.status)) {
      throw conflict("INVOICE_NOT_PAYABLE", "Tagihan sudah lunas atau sudah dibatalkan (void), sehingga tidak dapat menerima pembayaran.");
    }

    const today = todayIn(site.timezone);
    const resolvedPaidAt = paidAt ?? today;
    if (resolvedPaidAt > today) {
      throw unprocessable("PAYMENT_DATE_IN_FUTURE", "Tanggal pembayaran tidak boleh melewati hari ini.", [
        fieldError("paidAt", "Tanggal pembayaran tidak boleh di masa depan.", "di masa depan"),
      ]);
    }

    const [method] = await tx<{ id: number }[]>`
      select id from payment_methods where id = ${paymentMethodId!} and is_active limit 1`;
    if (!method) {
      throw validationError([fieldError("paymentMethodId", "Metode pembayaran tidak ditemukan atau nonaktif.")]);
    }

    const [pending] = await tx<{ total: string }[]>`
      select coalesce(sum(amount), 0)::text as total from payments
      where invoice_id = ${invoice.id} and status = 'pending'`;
    const total = Number(invoice.total_amount);
    const confirmedPaid = Number(invoice.paid_amount);
    const remaining = total - confirmedPaid - Number(pending.total);
    const amountValue = amount!;
    if (amountValue > remaining) {
      const message =
        remaining <= 0
          ? "Sisa tagihan sudah tertutup pembayaran lain yang menunggu konfirmasi."
          : `Jumlah melebihi sisa tagihan (Rp ${remaining.toLocaleString("id-ID")}).`;
      throw unprocessable("OVERPAYMENT", message, [fieldError("amount", message, "melebihi sisa")], {
        remaining,
      });
    }
    if (invoice.kind !== "installment" && amountValue !== remaining) {
      const message = `Tagihan ${invoice.kind === "full" ? "penuh" : "uang muka"} wajib dibayar tepat sebesar sisa tagihan (Rp ${remaining.toLocaleString("id-ID")}).`;
      throw unprocessable("PARTIAL_NOT_ALLOWED", message, [fieldError("amount", message, "harus lunas")], {
        remaining,
      });
    }

    const year = today.slice(0, 4);
    const code = await nextYearCode(tx, "payment", year);
    const isConfirmed = effectiveStatus === "confirmed";
    const [created] = await tx<{ id: string }[]>`
      insert into payments (site_id, invoice_id, customer_id, code, amount, paid_at, payment_method_id, reference,
                            notes, status, idempotency_key, idempotency_hash, recorded_by, confirmed_by, confirmed_at)
      values (${site.id}, ${invoice.id}, ${invoice.customer_id}, ${code}, ${amountValue}, ${resolvedPaidAt}::date,
              ${paymentMethodId!}, ${reference ?? null}, ${notes ?? null}, ${effectiveStatus}, ${idem}, ${idemHash},
              ${input.actor.id}, ${isConfirmed ? input.actor.id : null}, ${isConfirmed ? sql`now()` : null})
      returning id`;

    if (isConfirmed) {
      await recomputeInvoice(tx, invoice.id, today);
      await recomputeOrder(tx, invoice.order_id, today);
    }

    await writeAudit(tx, {
      siteId: site.id,
      actorId: input.actor.id,
      actorName: input.actor.name,
      action: isConfirmed ? "payment.recorded_confirmed" : "payment.recorded_pending",
      entityType: "payment",
      entityId: created.id,
      summary: `Pembayaran ${code} sebesar Rp ${amountValue.toLocaleString("id-ID")} dicatat ${isConfirmed ? "dan dikonfirmasi" : "menunggu verifikasi"}.`,
      metadata: {
        code,
        invoiceId: invoice.id,
        orderId: invoice.order_id,
        amount: amountValue,
        status: effectiveStatus,
        paidAt: resolvedPaidAt,
      },
    });

    return { paymentId: created.id, invoiceId: invoice.id, code, status: effectiveStatus, replayed: false };
  });
}

interface PaymentContext {
  payment: PaymentLockRow;
  invoice: InvoiceLockRow;
  siteId: string;
  timezone: string;
}

/** Kunci order → invoice → payment sesuai urutan baku. */
async function lockPaymentContext(tx: Tx, paymentId: string, siteId: string): Promise<PaymentContext> {
  const [pre] = await tx<{ order_id: string; invoice_id: string }[]>`
    select i.order_id, p.invoice_id from payments p join invoices i on i.id = p.invoice_id
    where p.id = ${paymentId} and p.site_id = ${siteId} limit 1`;
  if (!pre) throw notFound("Pembayaran tidak ditemukan.");
  await lockOrder(tx, pre.order_id);

  const [invoice] = await tx<InvoiceLockRow[]>`
    select i.id, i.site_id, i.order_id, i.kind, i.total_amount::text as total_amount,
           i.paid_amount::text as paid_amount, i.due_date::text as due_date, i.status,
           o.customer_id, o.status as order_status
    from invoices i join orders o on o.id = i.order_id
    where i.id = ${pre.invoice_id} for update of i`;
  const [payment] = await tx<PaymentLockRow[]>`
    select id, site_id, invoice_id, code, amount::text as amount, status
    from payments where id = ${paymentId} and site_id = ${siteId} for update`;
  if (!invoice || !payment) throw notFound("Pembayaran tidak ditemukan.");
  const [site] = await tx<{ id: string }[]>`select id from sites where id = ${siteId}`;
  return {
    payment,
    invoice,
    siteId: site.id,
    timezone: (await getActiveSite(tx, siteId)).timezone,
  };
}

export async function confirmPayment(paymentId: string, actor: Actor): Promise<{ status: "confirmed" }> {
  return sql.begin(async (tx) => {
    const ctx = await lockPaymentContext(tx, paymentId, actor.siteId);
    if (ctx.payment.status !== "pending") {
      throw conflict("PAYMENT_NOT_PENDING", "Hanya pembayaran berstatus pending yang dapat dikonfirmasi.");
    }
    if (!PAYABLE_INVOICE.includes(ctx.invoice.status)) {
      throw conflict("INVOICE_NOT_PAYABLE", "Tagihan sudah lunas atau dibatalkan (void); pembayaran tidak dapat dikonfirmasi.");
    }
    const remaining = Number(ctx.invoice.total_amount) - Number(ctx.invoice.paid_amount);
    const amount = Number(ctx.payment.amount);
    if (amount > remaining) {
      throw unprocessable(
        "OVERPAYMENT",
        `Jumlah pembayaran melebihi sisa tagihan (Rp ${remaining.toLocaleString("id-ID")}). Tolak pembayaran ini atau catat pembayaran dengan nominal yang sesuai.`,
        [fieldError("amount", "Melebihi sisa tagihan.", "melebihi sisa")],
        { remaining },
      );
    }
    const today = todayIn(ctx.timezone);
    await tx`
      update payments set status = 'confirmed', confirmed_by = ${actor.id}, confirmed_at = now()
      where id = ${paymentId}`;
    await recomputeInvoice(tx, ctx.invoice.id, today);
    await recomputeOrder(tx, ctx.invoice.order_id, today);
    await writeAudit(tx, {
      siteId: ctx.siteId,
      actorId: actor.id,
      actorName: actor.name,
      action: "payment.confirmed",
      entityType: "payment",
      entityId: paymentId,
      summary: `Pembayaran ${ctx.payment.code} dikonfirmasi.`,
      metadata: { code: ctx.payment.code, invoiceId: ctx.invoice.id, orderId: ctx.invoice.order_id, amount },
    });
    return { status: "confirmed" as const };
  });
}

export async function rejectPayment(paymentId: string, reason: string, actor: Actor): Promise<{ status: "rejected" }> {
  return sql.begin(async (tx) => {
    const ctx = await lockPaymentContext(tx, paymentId, actor.siteId);
    if (ctx.payment.status !== "pending") {
      throw conflict("PAYMENT_NOT_PENDING", "Hanya pembayaran berstatus pending yang dapat ditolak.");
    }
    await tx`
      update payments set status = 'rejected', rejected_by = ${actor.id}, rejected_at = now(), reject_reason = ${reason}
      where id = ${paymentId}`;
    await writeAudit(tx, {
      siteId: ctx.siteId,
      actorId: actor.id,
      actorName: actor.name,
      action: "payment.rejected",
      entityType: "payment",
      entityId: paymentId,
      summary: `Pembayaran ${ctx.payment.code} ditolak: ${reason}`,
      metadata: { code: ctx.payment.code, invoiceId: ctx.invoice.id, orderId: ctx.invoice.order_id, reason },
    });
    return { status: "rejected" as const };
  });
}

export async function voidPayment(paymentId: string, reason: string, actor: Actor): Promise<{ status: "voided" }> {
  return sql.begin(async (tx) => {
    const ctx = await lockPaymentContext(tx, paymentId, actor.siteId);
    if (ctx.payment.status !== "confirmed") {
      throw conflict("PAYMENT_NOT_CONFIRMED", "Hanya pembayaran terkonfirmasi yang dapat di-void.");
    }
    const [burial] = await tx<{ id: string }[]>`select id from burials where order_id = ${ctx.invoice.order_id} limit 1`;
    if (burial) {
      throw conflict("BURIAL_EXISTS", "Pembayaran tidak dapat di-void karena pemakaman sudah tercatat pada kavling pesanan ini.");
    }
    const today = todayIn(ctx.timezone);
    await tx`
      update payments set status = 'voided', voided_by = ${actor.id}, voided_at = now(), void_reason = ${reason}
      where id = ${paymentId}`;
    await recomputeInvoice(tx, ctx.invoice.id, today);
    await recomputeOrder(tx, ctx.invoice.order_id, today);
    await writeAudit(tx, {
      siteId: ctx.siteId,
      actorId: actor.id,
      actorName: actor.name,
      action: "payment.voided",
      entityType: "payment",
      entityId: paymentId,
      summary: `Pembayaran ${ctx.payment.code} di-void: ${reason}`,
      metadata: { code: ctx.payment.code, invoiceId: ctx.invoice.id, orderId: ctx.invoice.order_id, reason, amount: Number(ctx.payment.amount) },
    });
    return { status: "voided" as const };
  });
}

export async function voidInvoice(invoiceId: string, reason: string, actor: Actor): Promise<{ status: "void" }> {
  return sql.begin(async (tx) => {
    const site = await getActiveSite(tx, actor.siteId);
    const [pre] = await tx<{ order_id: string }[]>`
      select order_id from invoices where id = ${invoiceId} and site_id = ${site.id} limit 1`;
    if (!pre) throw notFound("Tagihan tidak ditemukan.");
    await lockOrder(tx, pre.order_id);
    const [invoice] = await tx<InvoiceLockRow[]>`
      select i.id, i.site_id, i.order_id, i.kind, i.total_amount::text as total_amount,
             i.paid_amount::text as paid_amount, i.due_date::text as due_date, i.status,
             o.customer_id, o.status as order_status
      from invoices i join orders o on o.id = i.order_id
      where i.id = ${invoiceId} for update of i`;
    if (!invoice) throw notFound("Tagihan tidak ditemukan.");
    if (invoice.status === "void") throw conflict("INVOICE_ALREADY_VOID", "Tagihan sudah berstatus void.");
    const [confirmed] = await tx<{ count: string }[]>`
      select count(*)::text as count from payments where invoice_id = ${invoiceId} and status = 'confirmed'`;
    if (Number(confirmed.count) > 0) {
      throw conflict("PAYMENT_EXISTS", "Tagihan memiliki pembayaran terkonfirmasi. Void pembayaran terlebih dahulu sebelum membatalkan tagihan.");
    }
    await tx`
      update payments set status = 'rejected', rejected_by = ${actor.id}, rejected_at = now(),
             reject_reason = ${`Tagihan di-void: ${reason}`}
      where invoice_id = ${invoiceId} and status = 'pending'`;
    await tx`
      update invoices set status = 'void', paid_amount = 0, paid_at = null, voided_at = now(), void_reason = ${reason}
      where id = ${invoiceId}`;
    const today = todayIn(site.timezone);
    await recomputeOrder(tx, invoice.order_id, today);
    await writeAudit(tx, {
      siteId: site.id,
      actorId: actor.id,
      actorName: actor.name,
      action: "invoice.voided",
      entityType: "invoice",
      entityId: invoiceId,
      summary: `Tagihan ${invoiceId.slice(0, 8)} di-void: ${reason}`,
      metadata: { invoiceId, orderId: invoice.order_id, reason },
    });
    return { status: "void" as const };
  });
}

export function parseReason(body: unknown, label: string, min = 3): string {
  const checker = new Checker();
  const reason = checker.string(asBody(body), "reason", label, { required: true, min, max: 500 });
  checker.assumeOk();
  return reason!;
}

import { sql, type Tx } from "../db/client";
import { nextYearCode } from "../lib/codes";
import { stableHash } from "../lib/crypto";
import { addDays, addMonthsClamped, todayIn } from "../lib/dates";
import { AppError, conflict, notFound, unprocessable, validationError, type FieldError } from "../lib/errors";
import { buildInstallmentPlan, minimumDownPayment } from "../lib/money";
import { asBody, Checker, has, type Body } from "../lib/validate";
import type { Actor } from "../middleware/auth";
import { writeAudit } from "./audit";
import { lockIdempotency, lockOrder } from "./billing";
import { assertRegionHierarchy, createCustomer, parseCustomerInput } from "./customers";
import { endOfDayTs, getActiveSite } from "./site";

export interface CreateOrderResult {
  orderId: string;
  code: string;
  replayed: boolean;
}

export async function createOrder(input: {
  body: unknown;
  idempotencyKey: string | null;
  actor: Actor;
}): Promise<CreateOrderResult> {
  const body = asBody(input.body);
  const errors: FieldError[] = [];
  const idem = (input.idempotencyKey ?? "").trim();
  if (!idem) {
    errors.push({ path: "idempotency-key", message: "Header Idempotency-Key wajib diisi.", summary: "wajib" });
  } else if (idem.length > 120) {
    errors.push({ path: "idempotency-key", message: "Idempotency-Key maksimal 120 karakter.", summary: "terlalu panjang" });
  }

  const c = new Checker();
  const plotId = c.uuid(body, "plotId", "Kavling", { required: true });
  const customerId = c.uuid(body, "customerId", "Pelanggan");
  const requestId = c.uuid(body, "requestId", "Permintaan");
  const scheme = c.enum(body, "scheme", "Skema pembayaran", ["full", "installment"] as const, { required: true });
  const adminFee = c.int(body, "adminFee", "Biaya administrasi", { min: 0, max: 1_000_000_000 }) ?? 0;
  const notes = c.optionalString(body, "notes", "Catatan", 1000);

  let downPayment: number | undefined;
  let tenor: number | undefined;
  if (scheme === "installment") {
    downPayment = c.int(body, "downPayment", "Uang muka", { required: true, min: 1, max: 1_000_000_000 });
    tenor = c.int(body, "tenor", "Tenor", { required: true, min: 1, max: 36 });
  } else if (scheme === "full") {
    // Bidang cicilan diabaikan untuk skema penuh.
    downPayment = undefined;
    tenor = undefined;
  }

  const rawCustomer = body.customer !== undefined && body.customer !== null ? body.customer : undefined;
  const hasCustomer = rawCustomer !== undefined;
  if (!customerId && !hasCustomer) {
    c.add("customerId", "Pilih pelanggan terdaftar atau isi data pelanggan baru.", "wajib");
  } else if (customerId && hasCustomer) {
    c.add("customerId", "Pilih pelanggan terdaftar atau isi pelanggan baru, bukan keduanya.", "format");
  }
  if (!c.ok) c.fail();

  let parsedCustomer: ReturnType<typeof parseCustomerInput> | undefined;
  if (hasCustomer) {
    parsedCustomer = parseCustomerInput(rawCustomer, { prefix: "customer." });
  }
  if (errors.length > 0) throw validationError(errors);

  const idemHash = stableHash({
    plotId,
    customerId: customerId ?? null,
    customer: rawCustomer ?? null,
    scheme,
    adminFee,
    downPayment: downPayment ?? null,
    tenor: tenor ?? null,
    notes: notes ?? null,
    requestId: requestId ?? null,
  });

  return sql.begin(async (tx) => {
    const site = await getActiveSite(tx, input.actor.siteId);
    await lockIdempotency(tx, "order", idem);

    const [existing] = await tx<{ id: string; code: string; idempotency_hash: string | null }[]>`
      select id, code, idempotency_hash from orders
      where site_id = ${site.id} and idempotency_key = ${idem} limit 1`;
    if (existing) {
      if (existing.idempotency_hash !== idemHash) {
        throw conflict("IDEMPOTENCY_CONFLICT", "Idempotency-Key sudah dipakai untuk pesanan dengan data berbeda.");
      }
      return { orderId: existing.id, code: existing.code, replayed: true };
    }

    const [plot] = await tx<
      {
        id: string;
        code: string;
        status: string;
        price: string;
        type_name: string;
        type_id: string;
        type_active: boolean;
      }[]
    >`
      select p.id, p.code, p.status, pt.price::text as price, pt.name as type_name,
             pt.id as type_id, pt.is_active as type_active
      from plots p join plot_types pt on pt.id = p.plot_type_id
      where p.id = ${plotId!} and p.site_id = ${site.id}
      for update of p`;
    if (!plot) throw notFound("Kavling tidak ditemukan.");
    if (plot.status !== "available") {
      throw conflict("PLOT_NOT_AVAILABLE", "Kavling sudah tidak tersedia. Pilih kavling lain atau muat ulang peta kavling.");
    }
    if (!plot.type_active) {
      throw unprocessable("PLOT_TYPE_INACTIVE", "Tipe kavling sudah nonaktif dan tidak dapat dipesan.");
    }

    let resolvedCustomerId = customerId ?? null;
    if (resolvedCustomerId) {
      const [customer] = await tx<{ id: string; archived_at: Date | null }[]>`
        select id, archived_at from customers where id = ${resolvedCustomerId} and site_id = ${site.id} limit 1`;
      if (!customer) throw notFound("Pelanggan tidak ditemukan.");
      if (customer.archived_at) throw conflict("CUSTOMER_ARCHIVED", "Pelanggan sudah diarsipkan dan tidak dapat dipesan.");
    } else if (parsedCustomer) {
      await assertRegionHierarchy(tx, {
        provinceId: parsedCustomer.provinceId ?? null,
        cityId: parsedCustomer.cityId ?? null,
        districtId: parsedCustomer.districtId ?? null,
      });
      const created = await createCustomer(tx, site.id, parsedCustomer, input.actor.id);
      resolvedCustomerId = created.id;
    }
    if (!resolvedCustomerId) throw validationError([{ path: "customerId", message: "Pelanggan wajib dipilih." }]);

    if (requestId) {
      const [request] = await tx<{ id: string; status: string }[]>`
        select id, status from booking_requests where id = ${requestId} and site_id = ${site.id} for update`;
      if (!request) throw notFound("Permintaan publik tidak ditemukan.");
      if (request.status === "converted") throw conflict("REQUEST_ALREADY_CONVERTED", "Permintaan ini sudah dikonversi menjadi pesanan.");
      if (request.status === "closed") throw conflict("REQUEST_CLOSED", "Permintaan sudah ditutup. Buka kembali atau buat pesanan tanpa menautkan permintaan.");
    }

    const today = todayIn(site.timezone);
    const year = today.slice(0, 4);
    const unitPrice = Number(plot.price);
    const totalAmount = unitPrice + adminFee;
    if (totalAmount <= 0) {
      throw unprocessable("INVALID_TOTAL", "Total pesanan harus lebih dari Rp 0.");
    }
    const firstDueDate = addDays(today, 3);
    const expiresAt = await endOfDayTs(tx, firstDueDate, site.timezone);

    let plan: ReturnType<typeof buildInstallmentPlan> | null = null;
    let lastPaymentDate = firstDueDate;
    if (scheme === "installment") {
      const minDp = minimumDownPayment(totalAmount);
      const dp = downPayment!;
      const tenorValue = tenor!;
      if (dp < minDp) {
        throw unprocessable(
          "DOWN_PAYMENT_TOO_LOW",
          `Uang muka minimal Rp ${minDp.toLocaleString("id-ID")} (10% dari total, dibulatkan ke atas ke kelipatan Rp1.000).`,
          [{ path: "downPayment", message: `DP minimal Rp ${minDp.toLocaleString("id-ID")}.`, summary: "terlalu kecil" }],
          { minimumDownPayment: minDp },
        );
      }
      if (dp >= totalAmount) {
        throw unprocessable("DOWN_PAYMENT_TOO_HIGH", "Uang muka harus lebih kecil dari total pesanan. Gunakan skema penuh bila ingin melunasi sekaligus.", [
          { path: "downPayment", message: "DP harus lebih kecil dari total pesanan.", summary: "terlalu besar" },
        ]);
      }
      plan = buildInstallmentPlan(totalAmount, dp, tenorValue);
      if (plan.installmentAmount < 1) {
        throw unprocessable("TENOR_TOO_LONG", "Tenor terlalu panjang untuk sisa pembayaran setelah DP. Kurangi tenor.", [
          { path: "tenor", message: "Tenor terlalu panjang untuk sisa pembayaran.", summary: "terlalu besar" },
        ]);
      }
      lastPaymentDate = addMonthsClamped(today, tenorValue);
    }

    const orderCode = await nextYearCode(tx, "order", year);
    const [createdOrder] = await tx<{ id: string }[]>`
      insert into orders (site_id, code, customer_id, plot_id, plot_type_id, plot_type_name, unit_price, admin_fee,
                          total_amount, scheme, status, expires_at, notes, idempotency_key, idempotency_hash,
                          request_id, created_by)
      values (${site.id}, ${orderCode}, ${resolvedCustomerId}, ${plot.id}, ${plot.type_id}, ${plot.type_name},
              ${unitPrice}, ${adminFee}, ${totalAmount}, ${scheme!}, 'booking', ${expiresAt}, ${notes ?? null},
              ${idem}, ${idemHash}, ${requestId ?? null}, ${input.actor.id})
      returning id`;
    const orderId = createdOrder.id;

    if (scheme === "full") {
      const invoiceCode = await nextYearCode(tx, "invoice", year);
      await tx`
        insert into invoices (site_id, order_id, code, kind, total_amount, due_date, status)
        values (${site.id}, ${orderId}, ${invoiceCode}, 'full', ${totalAmount}, ${firstDueDate}::date, 'issued')`;
    } else {
      const [agreement] = await tx<{ id: string }[]>`
        insert into payment_agreements (order_id, total_amount, down_payment, tenor, installment_amount,
                                        final_installment_amount, order_date, last_payment_date, status)
        values (${orderId}, ${totalAmount}, ${plan!.downPayment}, ${plan!.tenor}, ${plan!.installmentAmount},
                ${plan!.finalInstallmentAmount}, ${today}::date, ${lastPaymentDate}::date, 'active')
        returning id`;

      const dpCode = await nextYearCode(tx, "invoice", year);
      await tx`
        insert into invoices (site_id, order_id, code, kind, total_amount, due_date, status)
        values (${site.id}, ${orderId}, ${dpCode}, 'down_payment', ${plan!.downPayment}, ${firstDueDate}::date, 'issued')`;

      for (let i = 1; i <= plan!.tenor; i += 1) {
        const dueDate = addMonthsClamped(today, i);
        const amountDue = i === plan!.tenor ? plan!.finalInstallmentAmount : plan!.installmentAmount;
        const invoiceCode = await nextYearCode(tx, "invoice", year);
        const [invoice] = await tx<{ id: string }[]>`
          insert into invoices (site_id, order_id, code, kind, installment_no, total_amount, due_date, status)
          values (${site.id}, ${orderId}, ${invoiceCode}, 'installment', ${i}, ${amountDue}, ${dueDate}::date, 'issued')
          returning id`;
        await tx`
          insert into installment_schedules (agreement_id, invoice_id, installment_no, due_date, amount_due, status)
          values (${agreement.id}, ${invoice.id}, ${i}, ${dueDate}::date, ${amountDue}, 'pending')`;
      }
    }

    await tx`update plots set status = 'reserved', block_reason = null, blocked_at = null where id = ${plot.id}`;

    if (requestId) {
      await tx`update booking_requests set status = 'converted', converted_order_id = ${orderId} where id = ${requestId}`;
    }

    await writeAudit(tx, {
      siteId: site.id,
      actorId: input.actor.id,
      actorName: input.actor.name,
      action: "order.created",
      entityType: "order",
      entityId: orderId,
      summary: `Pesanan ${orderCode} dibuat untuk kavling ${plot.code} (${scheme === "full" ? "penuh" : `cicilan ${plan!.tenor} bulan`}).`,
      metadata: {
        code: orderCode,
        plotCode: plot.code,
        scheme,
        totalAmount,
        downPayment: plan?.downPayment ?? null,
        tenor: plan?.tenor ?? null,
        requestId: requestId ?? null,
      },
    });

    return { orderId, code: orderCode, replayed: false };
  });
}

async function terminateOrder(
  tx: Tx,
  orderId: string,
  target: "cancelled" | "expired",
  reason: string,
  actor: { id: string | null; name: string },
): Promise<{ changed: boolean; code?: string; status?: string }> {
  await lockOrder(tx, orderId);
  const [order] = await tx<
    {
      id: string;
      site_id: string;
      code: string;
      plot_id: string;
      status: string;
      expires_at: Date | null;
    }[]
  >`
    select id, site_id, code, plot_id, status, expires_at from orders where id = ${orderId} for update`;
  if (!order) return { changed: false };

  if (target === "cancelled" && (order.status === "cancelled" || order.status === "expired")) {
    throw conflict("ORDER_NOT_ACTIVE", "Pesanan sudah dibatalkan atau kedaluwarsa.");
  }
  if (target === "expired") {
    if (order.status !== "booking" || !order.expires_at || order.expires_at.getTime() > Date.now()) {
      return { changed: false, code: order.code, status: order.status };
    }
  }

  const [burial] = await tx<{ id: string }[]>`select id from burials where order_id = ${orderId} limit 1`;
  if (burial) throw conflict("BURIAL_EXISTS", "Pesanan tidak dapat dibatalkan karena pemakaman sudah tercatat.");

  const [paid] = await tx<{ count: string }[]>`
    select count(*)::text as count from payments p
    join invoices i on i.id = p.invoice_id
    where i.order_id = ${orderId} and p.status = 'confirmed'`;
  if (Number(paid.count) > 0) {
    if (target === "expired") return { changed: false, code: order.code, status: order.status };
    throw conflict("PAYMENT_EXISTS", "Pesanan tidak dapat dibatalkan karena sudah ada pembayaran terkonfirmasi. Gunakan void pembayaran bila perlu koreksi.");
  }

  await tx`
    update payments p
    set status = 'rejected', rejected_by = ${actor.id}, rejected_at = now(),
        reject_reason = ${`Dibatalkan otomatis: ${reason}`}
    where p.invoice_id in (select id from invoices where order_id = ${orderId}) and p.status = 'pending'`;

  await tx`
    update invoices
    set status = 'void', paid_amount = 0, voided_at = now(), void_reason = ${reason}
    where order_id = ${orderId} and status <> 'void'`;

  await tx`
    update orders
    set status = ${target}, cancelled_at = now(), cancel_reason = ${reason}
    where id = ${orderId}`;

  await tx`update payment_agreements set status = 'cancelled' where order_id = ${orderId}`;
  await tx`
    update installment_schedules s
    set status = 'cancelled'
    from payment_agreements a
    where s.agreement_id = a.id and a.order_id = ${orderId}`;

  await tx`update plots set status = 'available', block_reason = null, blocked_at = null where id = ${order.plot_id}`;

  await writeAudit(tx, {
    siteId: order.site_id,
    actorId: actor.id,
    actorName: actor.name,
    action: target === "expired" ? "order.expired" : "order.cancelled",
    entityType: "order",
    entityId: orderId,
    summary: target === "expired" ? `Pesanan ${order.code} kedaluwarsa otomatis.` : `Pesanan ${order.code} dibatalkan: ${reason}`,
    metadata: { code: order.code, reason, previousStatus: order.status },
  });
  return { changed: true, code: order.code, status: target };
}

export async function cancelOrder(orderId: string, reason: string, actor: Actor): Promise<void> {
  await sql.begin(async (tx) => {
    const [owned] = await tx<{ id: string }[]>`
      select id from orders where id = ${orderId} and site_id = ${actor.siteId} limit 1`;
    if (!owned) throw notFound("Pesanan tidak ditemukan.");
    await terminateOrder(tx, orderId, "cancelled", reason, { id: actor.id, name: actor.name });
  });
}

/** Dipanggil worker/sapuan. True jika pesanan benar-benar diubah menjadi expired. */
export async function expireOrderIfDue(orderId: string): Promise<boolean> {
  return sql.begin(async (tx) => {
    const result = await terminateOrder(tx, orderId, "expired", "Batas waktu pembayaran terlewati.", {
      id: null,
      name: "Sistem (sapuan billing)",
    });
    return result.changed;
  });
}

export async function parseCancelReason(body: unknown): Promise<string> {
  const checker = new Checker();
  const reason = checker.string(asBody(body), "reason", "Alasan pembatalan", { required: true, min: 5, max: 500 });
  checker.assumeOk();
  return reason!;
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

// Ekspor util agar route dapat memvalidasi catatan tanpa menduplikasi aturan.
export function parseNotes(body: Body): string | null | undefined {
  if (!has(body, "notes")) return undefined;
  const raw = body.notes;
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") throw validationError([{ path: "notes", message: "Catatan harus berupa teks." }]);
  const value = raw.trim();
  if (value.length > 1000) throw validationError([{ path: "notes", message: "Catatan maksimal 1000 karakter." }]);
  return value;
}

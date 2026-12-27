import { Elysia } from "elysia";
import { sql } from "../db/client";
import { todayIn } from "../lib/dates";
import { assertUuidParam, num } from "../lib/db-utils";
import { conflict, notFound, unprocessable, validationError, type FieldError } from "../lib/errors";
import { asBody, Checker, isUuid, queryString } from "../lib/validate";
import { OPERATIONS_ROLES, requireUser } from "../middleware/auth";
import { writeAudit } from "../services/audit";
import { getActiveSite } from "../services/site";

const PLOT_STATUSES = ["available", "reserved", "sold", "blocked"] as const;
type PlotStatus = (typeof PLOT_STATUSES)[number];

const PLOT_DISPLAY_STATUSES = ["available", "reserved", "payment", "paid", "blocked"] as const;
type PlotDisplayStatus = (typeof PLOT_DISPLAY_STATUSES)[number];

interface PlotQueryRow {
  id: string;
  code: string;
  sequence: number;
  status: PlotStatus;
  block_reason: string | null;
  blocked_at: Date | null;
  cluster_id: string;
  cluster_code: string;
  cluster_name: string;
  cluster_sort: number;
  block_id: string;
  block_name: string;
  block_capacity: number;
  block_sort: number;
  type_id: string;
  type_name: string;
  width_cm: number;
  height_cm: number;
  price: string;
  type_active: boolean;
  order_id: string | null;
  order_code: string | null;
  order_status: string | null;
  customer_name: string | null;
  billed_amount: string;
  paid_amount: string;
  outstanding_amount: string;
  overdue_amount: string;
  invoice_count: number;
  paid_invoice_count: number;
  pending_amount: string;
  pending_count: number;
  pending_payment_id: string | null;
  pending_payment_code: string | null;
  pending_payment_amount: string | null;
  pending_paid_at: Date | null;
  pending_created_at: Date | null;
  pending_method_name: string | null;
  pending_invoice_id: string | null;
  pending_invoice_code: string | null;
}

interface PlotOrderRow {
  id: string;
  code: string;
  status: string;
  scheme: string;
  total_amount: string;
  created_at: Date;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  billed_amount: string;
  paid_amount: string;
  outstanding_amount: string;
  overdue_amount: string;
  invoice_count: number;
  paid_invoice_count: number;
  pending_amount: string;
  pending_count: number;
}

interface PlotInvoiceRow {
  id: string;
  order_id: string;
  code: string;
  kind: string;
  installment_no: number | null;
  total_amount: string;
  paid_amount: string;
  remaining: string;
  due_date: string;
  status: string;
}

/**
 * Status tampilan petak diturunkan dari data nyata tanpa menambah status DB:
 * Tersedia, Dipesan, Proses Pembayaran (ada payment pending pada order aktif), Lunas, Diblokir.
 */
function deriveDisplayStatus(row: PlotQueryRow): PlotDisplayStatus {
  if (row.status === "blocked") return "blocked";
  if (row.status === "available") return "available";
  if (row.status === "sold" || row.order_status === "completed") return "paid";
  if (row.pending_count > 0) return "payment";
  return "reserved";
}

function deriveOrderBillingState(order: PlotOrderRow): "paid" | "payment" | "partial" | "unpaid" {
  if (order.status === "completed") return "paid";
  if (order.pending_count > 0) return "payment";
  if (num(order.paid_amount) > 0) return "partial";
  return "unpaid";
}

function mapPlot(row: PlotQueryRow) {
  return {
    id: row.id,
    code: row.code,
    sequence: row.sequence,
    status: row.status,
    displayStatus: deriveDisplayStatus(row),
    blockReason: row.block_reason,
    blockedAt: row.blocked_at,
    cluster: { id: row.cluster_id, code: row.cluster_code, name: row.cluster_name },
    block: { id: row.block_id, name: row.block_name, capacity: row.block_capacity },
    type: {
      id: row.type_id,
      name: row.type_name,
      widthCm: row.width_cm,
      heightCm: row.height_cm,
      price: num(row.price),
      isActive: row.type_active,
    },
    activeOrder: row.order_id
      ? { id: row.order_id, code: row.order_code, status: row.order_status, customerName: row.customer_name }
      : null,
    billing: row.order_id
      ? {
          billedAmount: num(row.billed_amount),
          paidAmount: num(row.paid_amount),
          outstandingAmount: num(row.outstanding_amount),
          pendingAmount: num(row.pending_amount),
          overdueAmount: num(row.overdue_amount),
          invoiceCount: row.invoice_count,
          paidInvoiceCount: row.paid_invoice_count,
        }
      : null,
    pendingPayment: row.pending_payment_id
      ? {
          id: row.pending_payment_id,
          code: row.pending_payment_code!,
          amount: num(row.pending_payment_amount),
          paidAt: row.pending_paid_at,
          createdAt: row.pending_created_at,
          methodName: row.pending_method_name,
          invoiceId: row.pending_invoice_id,
          invoiceCode: row.pending_invoice_code,
        }
      : null,
  };
}

/** Potongan SELECT kavling beserta ringkasan pembayaran order aktif; dipakai daftar dan detail. */
function plotSelect(today: string) {
  return sql`
    select p.id, p.code, p.sequence, p.status, p.block_reason, p.blocked_at,
           c.id as cluster_id, c.code as cluster_code, c.name as cluster_name, c.sort_order as cluster_sort,
           b.id as block_id, b.name as block_name, b.capacity as block_capacity, b.sort_order as block_sort,
           pt.id as type_id, pt.name as type_name, pt.width_cm, pt.height_cm, pt.price::text as price,
           pt.is_active as type_active,
           o.id as order_id, o.code as order_code, o.status as order_status, cu.full_name as customer_name,
           coalesce(ib.billed_amount, 0)::text as billed_amount,
           coalesce(ib.paid_amount, 0)::text as paid_amount,
           coalesce(ib.outstanding_amount, 0)::text as outstanding_amount,
           coalesce(ib.overdue_amount, 0)::text as overdue_amount,
           coalesce(ib.invoice_count, 0)::int as invoice_count,
           coalesce(ib.paid_invoice_count, 0)::int as paid_invoice_count,
           coalesce(pb.pending_amount, 0)::text as pending_amount,
           coalesce(pb.pending_count, 0)::int as pending_count,
           lp.id as pending_payment_id, lp.code as pending_payment_code,
           lp.amount::text as pending_payment_amount, lp.paid_at as pending_paid_at,
           lp.created_at as pending_created_at, pm.name as pending_method_name,
           lpi.id as pending_invoice_id, lpi.code as pending_invoice_code
    from plots p
    join blocks b on b.id = p.block_id
    join clusters c on c.id = b.cluster_id
    join plot_types pt on pt.id = p.plot_type_id
    left join orders o on o.plot_id = p.id and o.status in ('booking', 'active', 'completed')
    left join customers cu on cu.id = o.customer_id
    left join lateral (
      select sum(i.total_amount) as billed_amount,
             sum(i.paid_amount) as paid_amount,
             sum(case when i.status in ('paid', 'void') then 0 else i.total_amount - i.paid_amount end) as outstanding_amount,
             sum(case when i.status not in ('paid', 'void') and (i.status = 'overdue' or i.due_date < ${today}::date)
                      then i.total_amount - i.paid_amount else 0 end) as overdue_amount,
             count(*) as invoice_count,
             count(*) filter (where i.status = 'paid') as paid_invoice_count
      from invoices i
      where i.order_id = o.id and i.status <> 'void'
    ) ib on true
    left join lateral (
      select sum(pay.amount) as pending_amount,
             count(*) as pending_count,
             (array_agg(pay.id order by pay.created_at desc, pay.id desc))[1] as latest_payment_id
      from payments pay
      join invoices pi on pi.id = pay.invoice_id
      where pi.order_id = o.id and pi.status <> 'void' and pay.status = 'pending'
    ) pb on true
    left join payments lp on lp.id = pb.latest_payment_id
    left join payment_methods pm on pm.id = lp.payment_method_id
    left join invoices lpi on lpi.id = lp.invoice_id
  `;
}

async function fetchPlotDetail(db: typeof sql, siteId: string, id: string, today: string) {
  const [row] = await db<PlotQueryRow[]>`
    ${plotSelect(today)}
    where p.id = ${id} and p.site_id = ${siteId}
    limit 1`;
  if (!row) throw notFound("Kavling tidak ditemukan.");
  const [orders, invoices, burials] = await Promise.all([
    db<PlotOrderRow[]>`
      select o.id, o.code, o.status, o.scheme, o.total_amount::text as total_amount, o.created_at,
             cu.id as customer_id, cu.full_name as customer_name, cu.phone as customer_phone,
             coalesce(ib.billed_amount, 0)::text as billed_amount,
             coalesce(ib.paid_amount, 0)::text as paid_amount,
             coalesce(ib.outstanding_amount, 0)::text as outstanding_amount,
             coalesce(ib.overdue_amount, 0)::text as overdue_amount,
             coalesce(ib.invoice_count, 0)::int as invoice_count,
             coalesce(ib.paid_invoice_count, 0)::int as paid_invoice_count,
             coalesce(pb.pending_amount, 0)::text as pending_amount,
             coalesce(pb.pending_count, 0)::int as pending_count
      from orders o
      join customers cu on cu.id = o.customer_id
      left join lateral (
        select sum(i.total_amount) as billed_amount,
               sum(i.paid_amount) as paid_amount,
               sum(case when i.status in ('paid', 'void') then 0 else i.total_amount - i.paid_amount end) as outstanding_amount,
               sum(case when i.status not in ('paid', 'void') and (i.status = 'overdue' or i.due_date < ${today}::date)
                        then i.total_amount - i.paid_amount else 0 end) as overdue_amount,
               count(*) as invoice_count,
               count(*) filter (where i.status = 'paid') as paid_invoice_count
        from invoices i
        where i.order_id = o.id and i.status <> 'void'
      ) ib on true
      left join lateral (
        select sum(pay.amount) as pending_amount, count(*) as pending_count
        from payments pay
        join invoices pi on pi.id = pay.invoice_id
        where pi.order_id = o.id and pi.status <> 'void' and pay.status = 'pending'
      ) pb on true
      where o.plot_id = ${id} and o.site_id = ${siteId}
      order by o.created_at desc, o.id desc`,
    db<PlotInvoiceRow[]>`
      select i.id, i.order_id, i.code, i.kind, i.installment_no,
             i.total_amount::text as total_amount, i.paid_amount::text as paid_amount,
             (i.total_amount - i.paid_amount)::text as remaining,
             i.due_date::text as due_date, i.status
      from invoices i
      join orders o on o.id = i.order_id
      where o.plot_id = ${id} and o.site_id = ${siteId}
      order by i.due_date, i.installment_no nulls first, i.created_at, i.id`,
    db<
      { id: string; order_id: string; deceased_name: string; deceased_nik: string | null; birth_date: string | null; death_date: string; burial_date: string; notes: string | null; created_at: Date }[]
    >`
      select id, order_id, deceased_name, deceased_nik, birth_date::text as birth_date, death_date::text as death_date,
             burial_date::text as burial_date, notes, created_at
      from burials where plot_id = ${id} limit 1`,
  ]);
  return {
    plot: mapPlot(row),
    orders: orders.map((order) => ({
      id: order.id,
      code: order.code,
      status: order.status,
      scheme: order.scheme,
      totalAmount: num(order.total_amount),
      createdAt: order.created_at,
      customer: { id: order.customer_id, fullName: order.customer_name, phone: order.customer_phone },
      billing: {
        billedAmount: num(order.billed_amount),
        paidAmount: num(order.paid_amount),
        outstandingAmount: num(order.outstanding_amount),
        pendingAmount: num(order.pending_amount),
        overdueAmount: num(order.overdue_amount),
        invoiceCount: order.invoice_count,
        paidInvoiceCount: order.paid_invoice_count,
      },
      billingState: deriveOrderBillingState(order),
      invoices: invoices
        .filter((invoice) => invoice.order_id === order.id)
        .map((invoice) => ({
          id: invoice.id,
          code: invoice.code,
          kind: invoice.kind,
          installmentNo: invoice.installment_no,
          totalAmount: num(invoice.total_amount),
          paidAmount: num(invoice.paid_amount),
          remaining: num(invoice.remaining),
          dueDate: invoice.due_date,
          status: invoice.status,
        })),
    })),
    burial: burials[0]
      ? {
          id: burials[0].id,
          orderId: burials[0].order_id,
          deceasedName: burials[0].deceased_name,
          deceasedNik: burials[0].deceased_nik,
          birthDate: burials[0].birth_date,
          deathDate: burials[0].death_date,
          burialDate: burials[0].burial_date,
          notes: burials[0].notes,
          createdAt: burials[0].created_at,
        }
      : null,
  };
}

export const plotRoutes = new Elysia({ tags: ["plots"] })
  .get("/plots", async ({ request, query }) => {
    const actor = await requireUser(request);
    const clusterId = queryString(query, "clusterId") ?? null;
    const blockId = queryString(query, "blockId") ?? null;
    const typeId = queryString(query, "typeId") ?? null;
    const statusRaw = queryString(query, "status") ?? null;
    const stateRaw = queryString(query, "state") ?? null;
    const q = queryString(query, "q") ?? null;
    const errors: FieldError[] = [];
    if (clusterId && !isUuid(clusterId)) errors.push({ path: "clusterId", message: "Filter klaster tidak valid." });
    if (blockId && !isUuid(blockId)) errors.push({ path: "blockId", message: "Filter blok tidak valid." });
    if (typeId && !isUuid(typeId)) errors.push({ path: "typeId", message: "Filter tipe tidak valid." });
    if (statusRaw && !PLOT_STATUSES.includes(statusRaw as PlotStatus)) {
      errors.push({ path: "status", message: "Filter status kavling tidak valid." });
    }
    if (stateRaw && !PLOT_DISPLAY_STATUSES.includes(stateRaw as PlotDisplayStatus)) {
      errors.push({ path: "state", message: "Filter status tampilan kavling tidak valid." });
    }
    if (errors.length > 0) throw validationError(errors);
    const status = statusRaw as PlotStatus | null;
    const state = stateRaw as PlotDisplayStatus | null;
    const pattern = q ? `%${q.replace(/[%_]/g, "\\$&")}%` : null;
    const site = await getActiveSite(sql, actor.siteId);
    const today = todayIn(site.timezone);

    const rows = await sql<PlotQueryRow[]>`
      ${plotSelect(today)}
      where p.site_id = ${actor.siteId}
        and (${clusterId}::uuid is null or c.id = ${clusterId}::uuid)
        and (${blockId}::uuid is null or b.id = ${blockId}::uuid)
        and (${typeId}::uuid is null or pt.id = ${typeId}::uuid)
        and (${status}::text is null or p.status = ${status}::text)
        and (${state}::text is null or (
          case
            when p.status = 'blocked' then 'blocked'
            when p.status = 'available' then 'available'
            when p.status = 'sold' or o.status = 'completed' then 'paid'
            when coalesce(pb.pending_count, 0) > 0 then 'payment'
            else 'reserved'
          end
        ) = ${state}::text)
        and (${pattern}::text is null or p.code ilike ${pattern}::text or cu.full_name ilike ${pattern}::text)
      order by c.sort_order, c.name, b.sort_order, b.name, p.sequence`;
    return { items: rows.map(mapPlot) };
  })
  .get("/plots/:id", async ({ request, params }) => {
    const actor = await requireUser(request);
    const id = assertUuidParam(params.id, "Kavling");
    const site = await getActiveSite(sql, actor.siteId);
    return fetchPlotDetail(sql, actor.siteId, id, todayIn(site.timezone));
  })
  .post("/plots/batch", async ({ request, body, set }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const data = asBody(body);
    const c = new Checker();
    const blockId = c.uuid(data, "blockId", "Blok", { required: true });
    const plotTypeId = c.uuid(data, "plotTypeId", "Tipe kavling", { required: true });
    const count = c.int(data, "count", "Jumlah kavling", { required: true, min: 1, max: 200 });
    c.assumeOk();

    const result = await sql.begin(async (tx) => {
      const site = await getActiveSite(tx, actor.siteId);
      const [block] = await tx<
        { id: string; name: string; capacity: number; cluster_id: string; cluster_code: string; cluster_name: string }[]
      >`
        select b.id, b.name, b.capacity, c.id as cluster_id, c.code as cluster_code, c.name as cluster_name
        from blocks b join clusters c on c.id = b.cluster_id
        where b.id = ${blockId!} and c.site_id = ${site.id}
        for update of b`;
      if (!block) throw notFound("Blok tidak ditemukan.");
      const [plotType] = await tx<{ id: string; name: string; is_active: boolean }[]>`
        select id, name, is_active from plot_types where id = ${plotTypeId!} and site_id = ${site.id} limit 1`;
      if (!plotType) throw notFound("Tipe kavling tidak ditemukan.");
      if (!plotType.is_active) {
        throw unprocessable("PLOT_TYPE_INACTIVE", "Tipe kavling nonaktif tidak dapat dipakai untuk menambah kavling baru.", [
          { path: "plotTypeId", message: "Pilih tipe kavling yang aktif.", summary: "nonaktif" },
        ]);
      }
      const [stats] = await tx<{ count: number; max_seq: number }[]>`
        select count(*)::int as count, coalesce(max(sequence), 0)::int as max_seq from plots where block_id = ${block.id}`;
      const remaining = block.capacity - stats.count;
      if (count! > remaining) {
        throw unprocessable(
          "BLOCK_CAPACITY_EXCEEDED",
          remaining <= 0
            ? `Blok ${block.name} sudah penuh (${stats.count}/${block.capacity} kavling). Naikkan kapasitas blok atau pilih blok lain.`
            : `Blok ${block.name} hanya dapat menampung ${remaining} kavling lagi (${stats.count}/${block.capacity} terpakai).`,
          [{ path: "count", message: `Maksimal ${Math.max(remaining, 0)} kavling untuk blok ini.`, summary: "melebihi kapasitas" }],
          { capacity: block.capacity, used: stats.count, remaining },
        );
      }
      const created: { id: string; code: string; sequence: number }[] = [];
      for (let i = 1; i <= count!; i += 1) {
        const sequence = stats.max_seq + i;
        const code = `${site.code}-${block.cluster_code}-${block.name}-${String(sequence).padStart(3, "0")}`;
        const [row] = await tx<{ id: string; code: string; sequence: number }[]>`
          insert into plots (site_id, block_id, plot_type_id, code, sequence, status)
          values (${site.id}, ${block.id}, ${plotType.id}, ${code}, ${sequence}, 'available')
          returning id, code, sequence`;
        created.push(row);
      }
      await writeAudit(tx, {
        siteId: site.id,
        actorId: actor.id,
        actorName: actor.name,
        action: "plot.batch_created",
        entityType: "plot",
        entityId: created[0]?.id ?? null,
        summary: `${created.length} kavling ditambahkan di ${block.cluster_name} blok ${block.name} (${created[0]?.code}–${created[created.length - 1]?.code}).`,
        metadata: {
          blockId: block.id,
          plotTypeId: plotType.id,
          count: created.length,
          firstCode: created[0]?.code,
          lastCode: created[created.length - 1]?.code,
        },
      });
      return { created: created.length, plots: created };
    });
    set.status = 201;
    return result;
  })
  .patch("/plots/:id", async ({ request, params, body }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const id = assertUuidParam(params.id, "Kavling");
    const data = asBody(body);
    const c = new Checker();
    const plotTypeId = c.optionalUuid(data, "plotTypeId", "Tipe kavling");
    const action = c.enum(data, "action", "Aksi", ["block", "unblock"] as const);
    const reason = c.optionalString(data, "reason", "Alasan blokir", 300);
    if (!plotTypeId && !action) c.add("action", "Tidak ada perubahan yang dikirim.");
    if (action === "block" && (!reason || reason.length < 3)) {
      c.add("reason", "Alasan blokir wajib diisi (minimal 3 karakter).", "wajib");
    }
    c.assumeOk();

    return sql.begin(async (tx) => {
      const [current] = await tx<
        { id: string; code: string; status: PlotStatus; plot_type_id: string; block_reason: string | null; type_name: string; type_active: boolean }[]
      >`
        select p.id, p.code, p.status, p.plot_type_id, p.block_reason, pt.name as type_name, pt.is_active as type_active
        from plots p join plot_types pt on pt.id = p.plot_type_id
        where p.id = ${id} and p.site_id = ${actor.siteId}
        for update of p`;
      if (!current) throw notFound("Kavling tidak ditemukan.");

      let nextTypeId = current.plot_type_id;
      let nextTypeName = current.type_name;
      let nextTypeActive = current.type_active;
      if (plotTypeId && plotTypeId !== current.plot_type_id) {
        if (current.status === "reserved" || current.status === "sold") {
          throw conflict("PLOT_IN_USE", "Tipe kavling yang sudah dipesan atau terjual tidak dapat diubah.");
        }
        const [target] = await tx<{ id: string; name: string; is_active: boolean }[]>`
          select id, name, is_active from plot_types where id = ${plotTypeId} and site_id = ${actor.siteId} limit 1`;
        if (!target) throw notFound("Tipe kavling tidak ditemukan.");
        if (!target.is_active) {
          throw unprocessable("PLOT_TYPE_INACTIVE", "Tipe kavling tujuan nonaktif.", [
            { path: "plotTypeId", message: "Pilih tipe kavling yang aktif.", summary: "nonaktif" },
          ]);
        }
        nextTypeId = target.id;
        nextTypeName = target.name;
        nextTypeActive = target.is_active;
      }

      let nextStatus: PlotStatus = current.status;
      let nextReason: string | null = current.block_reason;
      if (action === "block") {
        if (current.status !== "available") {
          throw conflict("INVALID_PLOT_STATE", "Hanya kavling berstatus tersedia yang dapat diblokir.");
        }
        nextStatus = "blocked";
        nextReason = reason!;
      } else if (action === "unblock") {
        if (current.status !== "blocked") {
          throw conflict("INVALID_PLOT_STATE", "Hanya kavling yang sedang diblokir yang dapat dibuka blokirnya.");
        }
        if (!nextTypeActive) {
          throw unprocessable("PLOT_TYPE_INACTIVE", "Tipe kavling kavling ini nonaktif. Ganti ke tipe aktif sebelum membuka blokir.", [
            { path: "plotTypeId", message: "Ganti ke tipe aktif terlebih dahulu." },
          ]);
        }
        nextStatus = "available";
        nextReason = null;
      }

      const [updated] = await tx<{ id: string; code: string; status: PlotStatus }[]>`
        update plots set
          plot_type_id = ${nextTypeId},
          status = ${nextStatus},
          block_reason = ${nextReason},
          blocked_at = case
            when ${action === "block"} then now()
            when ${action === "unblock"} then null
            else blocked_at
          end
        where id = ${id}
        returning id, code, status`;
      const actionLabel =
        action === "block"
          ? `diblokir: ${reason}`
          : action === "unblock"
            ? "dibuka blokirnya"
            : `tipe diubah ke ${nextTypeName}`;
      await writeAudit(tx, {
        siteId: actor.siteId,
        actorId: actor.id,
        actorName: actor.name,
        action: action === "block" ? "plot.blocked" : action === "unblock" ? "plot.unblocked" : "plot.updated",
        entityType: "plot",
        entityId: id,
        summary: `Kavling ${updated.code} ${actionLabel}.`,
        metadata: {
          code: updated.code,
          previousStatus: current.status,
          status: nextStatus,
          plotTypeId: nextTypeId,
          plotTypeName: nextTypeName,
          reason: reason ?? null,
        },
      });
      return { id: updated.id, code: updated.code, status: updated.status, plotTypeId: nextTypeId, plotTypeName: nextTypeName };
    });
  })
  .post("/plots/:id/burials", async ({ request, params, body, set }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const id = assertUuidParam(params.id, "Kavling");
    const data = asBody(body);
    const c = new Checker();
    const deceasedName = c.string(data, "deceasedName", "Nama almarhum", { required: true, min: 2, max: 160 });
    const deceasedNik = c.optionalString(data, "deceasedNik", "NIK almarhum", 32);
    const birthDate = c.optionalDate(data, "birthDate", "Tanggal lahir");
    const deathDate = c.date(data, "deathDate", "Tanggal wafat", { required: true });
    const burialDate = c.date(data, "burialDate", "Tanggal pemakaman", { required: true });
    const notes = c.optionalString(data, "notes", "Catatan", 800);

    const site = await getActiveSite(sql, actor.siteId);
    const today = todayIn(site.timezone);
    if (c.ok && deathDate) {
      if (deathDate > today) c.add("deathDate", "Tanggal wafat tidak boleh di masa depan.", "di masa depan");
      if (birthDate && birthDate > deathDate) c.add("birthDate", "Tanggal lahir harus sebelum tanggal wafat.", "tidak logis");
      if (burialDate) {
        if (burialDate < deathDate) c.add("burialDate", "Tanggal pemakaman tidak boleh sebelum tanggal wafat.", "tidak logis");
        if (burialDate > today) c.add("burialDate", "Tanggal pemakaman tidak boleh di masa depan.", "di masa depan");
      }
    }
    c.assumeOk();

    const created = await sql.begin(async (tx) => {
      const [plot] = await tx<{ id: string; code: string; status: PlotStatus }[]>`
        select id, code, status from plots where id = ${id} and site_id = ${actor.siteId} for update`;
      if (!plot) throw notFound("Kavling tidak ditemukan.");
      if (plot.status !== "sold") {
        throw conflict("PLOT_NOT_SOLD", "Pemakaman hanya dapat dicatat pada kavling yang sudah lunas (sold).");
      }
      const [order] = await tx<{ id: string; code: string }[]>`
        select id, code from orders where plot_id = ${id} and status = 'completed' limit 1`;
      if (!order) throw conflict("ORDER_NOT_COMPLETED", "Pesanan kavling ini belum berstatus completed.");
      const [existing] = await tx<{ id: string }[]>`select id from burials where plot_id = ${id} limit 1`;
      if (existing) {
        throw conflict("BURIAL_EXISTS", "Kavling ini sudah memiliki catatan pemakaman. Satu kavling hanya untuk satu pemakaman pada R1.");
      }
      const [row] = await tx<{ id: string; created_at: Date }[]>`
        insert into burials (plot_id, order_id, deceased_name, deceased_nik, birth_date, death_date, burial_date, notes, created_by)
        values (${plot.id}, ${order.id}, ${deceasedName!}, ${deceasedNik ?? null}, ${birthDate ?? null}::date,
                ${deathDate!}::date, ${burialDate!}::date, ${notes ?? null}, ${actor.id})
        returning id, created_at`;
      await writeAudit(tx, {
        siteId: actor.siteId,
        actorId: actor.id,
        actorName: actor.name,
        action: "burial.created",
        entityType: "burial",
        entityId: row.id,
        summary: `Pemakaman ${deceasedName} dicatat di kavling ${plot.code}.`,
        metadata: { plotId: plot.id, plotCode: plot.code, orderId: order.id, orderCode: order.code, burialDate },
      });
      return {
        id: row.id,
        plotId: plot.id,
        orderId: order.id,
        deceasedName: deceasedName!,
        deceasedNik: deceasedNik ?? null,
        birthDate: birthDate ?? null,
        deathDate: deathDate!,
        burialDate: burialDate!,
        notes: notes ?? null,
        createdAt: row.created_at,
      };
    });
    set.status = 201;
    return created;
  });

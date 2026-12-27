import { Elysia } from "elysia";
import { sql, type Queryable } from "../db/client";
import { assertUuidParam } from "../lib/db-utils";
import { conflict, notFound, validationError } from "../lib/errors";
import { asBody, Checker, has, queryString, type Body } from "../lib/validate";
import { OPERATIONS_ROLES, requireUser } from "../middleware/auth";
import { writeAudit } from "../services/audit";
import {
  assertRegionHierarchy,
  createCustomer,
  parseCustomerInput,
  updateCustomer,
  type CustomerInput,
} from "../services/customers";

async function fetchCustomerDetail(db: Queryable, siteId: string, id: string) {
  const [row] = await db<
    {
      id: string;
      code: string;
      full_name: string;
      degree_id: number | null;
      degree_name: string | null;
      identity_type_id: number | null;
      identity_type_name: string | null;
      identity_number: string | null;
      phone: string;
      email: string | null;
      address: string | null;
      province_id: number | null;
      province_name: string | null;
      city_id: number | null;
      city_name: string | null;
      district_id: number | null;
      district_name: string | null;
      notes: string | null;
      archived_at: Date | null;
      created_at: Date;
      updated_at: Date;
    }[]
  >`
    select c.id, c.code, c.full_name, c.degree_id, d.name as degree_name, c.identity_type_id,
           it.name as identity_type_name, c.identity_number, c.phone, c.email, c.address,
           c.province_id, pr.name as province_name, c.city_id, ci.name as city_name,
           c.district_id, di.name as district_name, c.notes, c.archived_at, c.created_at, c.updated_at
    from customers c
    left join degrees d on d.id = c.degree_id
    left join identity_types it on it.id = c.identity_type_id
    left join provinces pr on pr.id = c.province_id
    left join cities ci on ci.id = c.city_id
    left join districts di on di.id = c.district_id
    where c.id = ${id} and c.site_id = ${siteId} limit 1`;
  if (!row) throw notFound("Pelanggan tidak ditemukan.");

  const [contacts, orders] = await Promise.all([
    db<
      { id: string; relationship_id: number | null; relationship_name: string | null; name: string; phone: string; email: string | null; address: string | null; is_primary: boolean }[]
    >`
      select ec.id, ec.relationship_id, r.name as relationship_name, ec.name, ec.phone, ec.email, ec.address, ec.is_primary
      from emergency_contacts ec left join relationships r on r.id = ec.relationship_id
      where ec.customer_id = ${id} order by ec.is_primary desc, ec.created_at`,
    db<{ id: string; code: string; status: string; scheme: string; total_amount: string; created_at: Date; plot_code: string }[]>`
      select o.id, o.code, o.status, o.scheme, o.total_amount::text as total_amount, o.created_at, p.code as plot_code
      from orders o join plots p on p.id = o.plot_id
      where o.customer_id = ${id} order by o.created_at desc`,
  ]);

  return {
    customer: {
      id: row.id,
      code: row.code,
      fullName: row.full_name,
      degreeId: row.degree_id,
      degreeName: row.degree_name,
      identityTypeId: row.identity_type_id,
      identityTypeName: row.identity_type_name,
      identityNumber: row.identity_number,
      phone: row.phone,
      email: row.email,
      address: row.address,
      provinceId: row.province_id,
      provinceName: row.province_name,
      cityId: row.city_id,
      cityName: row.city_name,
      districtId: row.district_id,
      districtName: row.district_name,
      notes: row.notes,
      archivedAt: row.archived_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
    emergencyContacts: contacts.map((contact) => ({
      id: contact.id,
      relationshipId: contact.relationship_id,
      relationshipName: contact.relationship_name,
      name: contact.name,
      phone: contact.phone,
      email: contact.email,
      address: contact.address,
      isPrimary: contact.is_primary,
    })),
    orders: orders.map((order) => ({
      id: order.id,
      code: order.code,
      status: order.status,
      scheme: order.scheme,
      totalAmount: Number(order.total_amount),
      plotCode: order.plot_code,
      createdAt: order.created_at,
    })),
  };
}

async function assertNoActiveOrders(tx: Queryable, customerId: string): Promise<void> {
  const [active] = await tx<{ count: number }[]>`
    select count(*)::int as count from orders
    where customer_id = ${customerId} and status in ('booking', 'active')`;
  if (active.count > 0) {
    throw conflict("CUSTOMER_HAS_ACTIVE_ORDER", "Pelanggan masih memiliki pesanan aktif (booking atau cicilan berjalan) sehingga belum dapat diarsipkan.");
  }
}

export const customerRoutes = new Elysia({ tags: ["customers"] })
  .get("/customers", async ({ request, query }) => {
    const actor = await requireUser(request);
    const archivedRaw = queryString(query, "archived") ?? "active";
    if (!["active", "archived", "all"].includes(archivedRaw)) {
      throw validationError([{ path: "archived", message: "Filter arsip harus active, archived, atau all." }]);
    }
    const q = queryString(query, "q") ?? null;
    const pattern = q ? `%${q.replace(/[%_]/g, "\\$&")}%` : null;
    const rows = await sql<
      {
        id: string;
        code: string;
        full_name: string;
        degree_name: string | null;
        identity_type_name: string | null;
        identity_number: string | null;
        phone: string;
        email: string | null;
        archived_at: Date | null;
        created_at: Date;
        order_count: number;
        active_order_count: number;
      }[]
    >`
      select c.id, c.code, c.full_name, d.name as degree_name, it.name as identity_type_name,
             c.identity_number, c.phone, c.email, c.archived_at, c.created_at,
             (select count(*)::int from orders o where o.customer_id = c.id) as order_count,
             (select count(*)::int from orders o where o.customer_id = c.id and o.status in ('booking', 'active')) as active_order_count
      from customers c
      left join degrees d on d.id = c.degree_id
      left join identity_types it on it.id = c.identity_type_id
      where c.site_id = ${actor.siteId}
        and (
          (${archivedRaw} = 'active' and c.archived_at is null)
          or (${archivedRaw} = 'archived' and c.archived_at is not null)
          or (${archivedRaw} = 'all')
        )
        and (${pattern}::text is null or c.full_name ilike ${pattern}::text or c.phone ilike ${pattern}::text
             or c.code ilike ${pattern}::text or coalesce(c.identity_number, '') ilike ${pattern}::text)
      order by c.full_name
      limit 500`;
    return {
      items: rows.map((row) => ({
        id: row.id,
        code: row.code,
        fullName: row.full_name,
        degreeName: row.degree_name,
        identityTypeName: row.identity_type_name,
        identityNumber: row.identity_number,
        phone: row.phone,
        email: row.email,
        archivedAt: row.archived_at,
        createdAt: row.created_at,
        orderCount: row.order_count,
        activeOrderCount: row.active_order_count,
      })),
    };
  })
  .post("/customers", async ({ request, body, set }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const input = parseCustomerInput(body);
    const detail = await sql.begin(async (tx) => {
      await assertRegionHierarchy(tx, {
        provinceId: input.provinceId ?? null,
        cityId: input.cityId ?? null,
        districtId: input.districtId ?? null,
      });
      const created = await createCustomer(tx, actor.siteId, input, actor.id);
      await writeAudit(tx, {
        siteId: actor.siteId,
        actorId: actor.id,
        actorName: actor.name,
        action: "customer.created",
        entityType: "customer",
        entityId: created.id,
        summary: `Pelanggan ${input.fullName} (${created.code}) ditambahkan.`,
        metadata: { code: created.code },
      });
      return fetchCustomerDetail(tx, actor.siteId, created.id);
    });
    set.status = 201;
    return detail;
  })
  .get("/customers/:id", async ({ request, params }) => {
    const actor = await requireUser(request);
    const id = assertUuidParam(params.id, "Pelanggan");
    return fetchCustomerDetail(sql, actor.siteId, id);
  })
  .patch("/customers/:id", async ({ request, params, body }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const id = assertUuidParam(params.id, "Pelanggan");
    const data = asBody(body);
    const input = parseCustomerInput(data, { partial: true });
    const archivedChecker = new Checker();
    const archived = has(data, "archived") ? archivedChecker.bool(data, "archived", "Status arsip") : undefined;
    archivedChecker.assumeOk();

    const detail = await sql.begin(async (tx) => {
      const [current] = await tx<
        {
          id: string;
          code: string;
          full_name: string;
          identity_type_id: number | null;
          identity_number: string | null;
          province_id: number | null;
          city_id: number | null;
          district_id: number | null;
          archived_at: Date | null;
        }[]
      >`
        select id, code, full_name, identity_type_id, identity_number, province_id, city_id, district_id, archived_at
        from customers where id = ${id} and site_id = ${actor.siteId} for update`;
      if (!current) throw notFound("Pelanggan tidak ditemukan.");

      const hasInput = (key: keyof CustomerInput) => has(input as Body, key);
      const mergedRegion = {
        provinceId: hasInput("provinceId") ? (input.provinceId ?? null) : current.province_id,
        cityId: hasInput("cityId") ? (input.cityId ?? null) : current.city_id,
        districtId: hasInput("districtId") ? (input.districtId ?? null) : current.district_id,
      };
      await assertRegionHierarchy(tx, mergedRegion);

      const mergedIdentityNumber = hasInput("identityNumber") ? (input.identityNumber ?? null) : current.identity_number;
      const mergedIdentityTypeId = hasInput("identityTypeId") ? (input.identityTypeId ?? null) : current.identity_type_id;
      if (mergedIdentityNumber && !mergedIdentityTypeId) {
        throw validationError([
          { path: "identityTypeId", message: "Pilih jenis identitas bila nomor identitas diisi.", summary: "wajib" },
        ]);
      }

      let archivedChanged = false;
      if (archived === true && !current.archived_at) {
        await assertNoActiveOrders(tx, id);
        await tx`update customers set archived_at = now() where id = ${id}`;
        archivedChanged = true;
      } else if (archived === false && current.archived_at) {
        await tx`update customers set archived_at = null where id = ${id}`;
        archivedChanged = true;
      }

      await updateCustomer(tx, id, input);
      const action = archivedChanged ? (archived ? "customer.archived" : "customer.restored") : "customer.updated";
      const summary = archivedChanged
        ? archived
          ? `Pelanggan ${current.full_name} (${current.code}) diarsipkan.`
          : `Pelanggan ${current.full_name} (${current.code}) dipulihkan dari arsip.`
        : `Data pelanggan ${current.full_name} (${current.code}) diperbarui.`;
      await writeAudit(tx, {
        siteId: actor.siteId,
        actorId: actor.id,
        actorName: actor.name,
        action,
        entityType: "customer",
        entityId: id,
        summary,
        metadata: { code: current.code, archived: archived ?? Boolean(current.archived_at) },
      });
      return fetchCustomerDetail(tx, actor.siteId, id);
    });
    return detail;
  })
  .delete("/customers/:id", async ({ request, params }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const id = assertUuidParam(params.id, "Pelanggan");
    return sql.begin(async (tx) => {
      const [current] = await tx<{ id: string; code: string; full_name: string; archived_at: Date | null }[]>`
        select id, code, full_name, archived_at from customers where id = ${id} and site_id = ${actor.siteId} for update`;
      if (!current) throw notFound("Pelanggan tidak ditemukan.");
      if (current.archived_at) return { ok: true, archived: true };
      await assertNoActiveOrders(tx, id);
      await tx`update customers set archived_at = now() where id = ${id}`;
      await writeAudit(tx, {
        siteId: actor.siteId,
        actorId: actor.id,
        actorName: actor.name,
        action: "customer.archived",
        entityType: "customer",
        entityId: id,
        summary: `Pelanggan ${current.full_name} (${current.code}) diarsipkan.`,
        metadata: { code: current.code },
      });
      return { ok: true, archived: true };
    });
  });

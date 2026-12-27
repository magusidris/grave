import { Elysia } from "elysia";
import { sql, type Tx } from "../db/client";
import { assertUuidParam, num } from "../lib/db-utils";
import { conflict, notFound } from "../lib/errors";
import { asBody, Checker, has } from "../lib/validate";
import { OPERATIONS_ROLES, requireUser, type Actor } from "../middleware/auth";
import { writeAudit } from "../services/audit";
import { getActiveSite } from "../services/site";

function mapType(row: {
  id: string;
  name: string;
  width_cm: number;
  height_cm: number;
  price: string;
  description: string | null;
  is_active: boolean;
  plot_count?: number;
  available_count?: number;
}) {
  return {
    id: row.id,
    name: row.name,
    widthCm: row.width_cm,
    heightCm: row.height_cm,
    price: num(row.price),
    description: row.description,
    isActive: row.is_active,
    plotCount: row.plot_count ?? 0,
    availableCount: row.available_count ?? 0,
  };
}

async function audit(tx: Tx, actor: Actor, action: string, id: string, summary: string, metadata: Record<string, unknown> = {}) {
  await writeAudit(tx, {
    siteId: actor.siteId,
    actorId: actor.id,
    actorName: actor.name,
    action,
    entityType: "plot_type",
    entityId: id,
    summary,
    metadata,
  });
}

export const plotTypeRoutes = new Elysia({ tags: ["plot-types"] })
  .get("/plot-types", async ({ request }) => {
    const actor = await requireUser(request);
    const rows = await sql<
      {
        id: string;
        name: string;
        width_cm: number;
        height_cm: number;
        price: string;
        description: string | null;
        is_active: boolean;
        plot_count: number;
        available_count: number;
      }[]
    >`
      select pt.id, pt.name, pt.width_cm, pt.height_cm, pt.price::text as price, pt.description, pt.is_active,
             count(p.id)::int as plot_count,
             count(p.id) filter (where p.status = 'available')::int as available_count
      from plot_types pt
      left join plots p on p.plot_type_id = pt.id
      where pt.site_id = ${actor.siteId}
      group by pt.id
      order by pt.is_active desc, pt.price, pt.name`;
    return { items: rows.map(mapType) };
  })
  .post("/plot-types", async ({ request, body, set }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const data = asBody(body);
    const c = new Checker();
    const name = c.string(data, "name", "Nama tipe", { required: true, min: 2, max: 80 });
    const widthCm = c.int(data, "widthCm", "Lebar (cm)", { required: true, min: 10, max: 2000 });
    const heightCm = c.int(data, "heightCm", "Panjang (cm)", { required: true, min: 10, max: 5000 });
    const price = c.int(data, "price", "Harga", { required: true, min: 1, max: 1_000_000_000_000 });
    const description = c.optionalString(data, "description", "Deskripsi", 500);
    const isActive = c.bool(data, "isActive", "Status aktif") ?? true;
    c.assumeOk();

    const created = await sql.begin(async (tx) => {
      const site = await getActiveSite(tx, actor.siteId);
      const [dup] = await tx<{ id: string }[]>`
        select id from plot_types where site_id = ${site.id} and lower(name) = lower(${name!}) limit 1`;
      if (dup) throw conflict("PLOT_TYPE_NAME_TAKEN", "Nama tipe kavling sudah dipakai di lokasi ini.");
      const [row] = await tx<{
        id: string;
        name: string;
        width_cm: number;
        height_cm: number;
        price: string;
        description: string | null;
        is_active: boolean;
      }[]>`
        insert into plot_types (site_id, name, width_cm, height_cm, price, description, is_active)
        values (${site.id}, ${name!}, ${widthCm!}, ${heightCm!}, ${price!}, ${description ?? null}, ${isActive})
        returning id, name, width_cm, height_cm, price::text as price, description, is_active`;
      await audit(tx, actor, "plot_type.created", row.id, `Tipe kavling ${row.name} ditambahkan.`, { price: num(row.price) });
      return mapType(row);
    });
    set.status = 201;
    return created;
  })
  .patch("/plot-types/:id", async ({ request, params, body }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const id = assertUuidParam(params.id, "Tipe kavling");
    const data = asBody(body);
    const c = new Checker();
    const name = has(data, "name") ? c.string(data, "name", "Nama tipe", { required: true, min: 2, max: 80 }) : undefined;
    const widthCm = has(data, "widthCm") ? c.int(data, "widthCm", "Lebar (cm)", { required: true, min: 10, max: 2000 }) : undefined;
    const heightCm = has(data, "heightCm") ? c.int(data, "heightCm", "Panjang (cm)", { required: true, min: 10, max: 5000 }) : undefined;
    const price = has(data, "price") ? c.int(data, "price", "Harga", { required: true, min: 1, max: 1_000_000_000_000 }) : undefined;
    const description = c.optionalString(data, "description", "Deskripsi", 500);
    const isActive = c.bool(data, "isActive", "Status aktif");
    if (!["name", "widthCm", "heightCm", "price", "description", "isActive"].some((key) => has(data, key))) {
      c.add("name", "Tidak ada perubahan yang dikirim.");
    }
    c.assumeOk();

    return sql.begin(async (tx) => {
      const [current] = await tx<{
        id: string;
        name: string;
        width_cm: number;
        height_cm: number;
        price: string;
        description: string | null;
        is_active: boolean;
      }[]>`
        select id, name, width_cm, height_cm, price::text as price, description, is_active
        from plot_types where id = ${id} and site_id = ${actor.siteId} for update`;
      if (!current) throw notFound("Tipe kavling tidak ditemukan.");
      if (name && name.toLowerCase() !== current.name.toLowerCase()) {
        const [dup] = await tx<{ id: string }[]>`
          select id from plot_types where site_id = ${actor.siteId} and lower(name) = lower(${name}) and id <> ${id} limit 1`;
        if (dup) throw conflict("PLOT_TYPE_NAME_TAKEN", "Nama tipe kavling sudah dipakai di lokasi ini.");
      }
      const [row] = await tx<{
        id: string;
        name: string;
        width_cm: number;
        height_cm: number;
        price: string;
        description: string | null;
        is_active: boolean;
        plot_count: number;
        available_count: number;
      }[]>`
        update plot_types set
          name = ${name ?? current.name},
          width_cm = ${widthCm ?? current.width_cm},
          height_cm = ${heightCm ?? current.height_cm},
          price = ${price ?? num(current.price)},
          description = ${description === undefined ? current.description : description},
          is_active = ${isActive ?? current.is_active}
        where id = ${id}
        returning id, name, width_cm, height_cm, price::text as price, description, is_active,
                  (select count(*)::int from plots where plot_type_id = ${id}) as plot_count,
                  (select count(*)::int from plots where plot_type_id = ${id} and status = 'available') as available_count`;
      await audit(tx, actor, "plot_type.updated", id, `Tipe kavling ${row.name} diperbarui.`, {
        price: num(row.price),
        isActive: row.is_active,
      });
      return mapType(row);
    });
  })
  .delete("/plot-types/:id", async ({ request, params }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const id = assertUuidParam(params.id, "Tipe kavling");
    return sql.begin(async (tx) => {
      const [row] = await tx<{ id: string; name: string }[]>`
        select id, name from plot_types where id = ${id} and site_id = ${actor.siteId} for update`;
      if (!row) throw notFound("Tipe kavling tidak ditemukan.");
      const [used] = await tx<{ count: number }[]>`select count(*)::int as count from plots where plot_type_id = ${id}`;
      if (used.count > 0) {
        throw conflict("PLOT_TYPE_IN_USE", "Tipe kavling masih dipakai oleh kavling. Nonaktifkan tipe ini alih-alih menghapusnya.");
      }
      await tx`delete from plot_types where id = ${id}`;
      await audit(tx, actor, "plot_type.deleted", id, `Tipe kavling ${row.name} dihapus.`);
      return { ok: true };
    });
  });

import { Elysia } from "elysia";
import { sql, type Tx } from "../db/client";
import { assertUuidParam } from "../lib/db-utils";
import { conflict, notFound, unprocessable } from "../lib/errors";
import { asBody, Checker, has } from "../lib/validate";
import { OPERATIONS_ROLES, requireUser, type Actor } from "../middleware/auth";
import { writeAudit } from "../services/audit";
import { getActiveSite } from "../services/site";

const CLUSTER_CODE_RE = /^[A-Z]{2,4}$/;
const BLOCK_NAME_RE = /^[A-Z0-9]{1,2}$/;

interface ClusterRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  sortOrder: number;
  blocks: {
    id: string;
    name: string;
    capacity: number;
    sortOrder: number;
    plotCount: number;
    counts: { available: number; reserved: number; sold: number; blocked: number };
  }[];
}

async function listClusters(siteId: string): Promise<ClusterRow[]> {
  const rows = await sql<
    {
      id: string;
      code: string;
      name: string;
      description: string | null;
      sort_order: number;
      block_id: string | null;
      block_name: string | null;
      capacity: number | null;
      block_sort_order: number | null;
      total: number;
      available: number;
      reserved: number;
      sold: number;
      blocked: number;
    }[]
  >`
    select c.id, c.code, c.name, c.description, c.sort_order,
           b.id as block_id, b.name as block_name, b.capacity, b.sort_order as block_sort_order,
           count(p.id)::int as total,
           count(p.id) filter (where p.status = 'available')::int as available,
           count(p.id) filter (where p.status = 'reserved')::int as reserved,
           count(p.id) filter (where p.status = 'sold')::int as sold,
           count(p.id) filter (where p.status = 'blocked')::int as blocked
    from clusters c
    left join blocks b on b.cluster_id = c.id
    left join plots p on p.block_id = b.id
    where c.site_id = ${siteId}
    group by c.id, b.id
    order by c.sort_order, c.name, b.sort_order, b.name`;
  const map = new Map<string, ClusterRow>();
  for (const row of rows) {
    if (!map.has(row.id)) {
      map.set(row.id, {
        id: row.id,
        code: row.code,
        name: row.name,
        description: row.description,
        sortOrder: row.sort_order,
        blocks: [],
      });
    }
    if (row.block_id) {
      map.get(row.id)!.blocks.push({
        id: row.block_id,
        name: row.block_name!,
        capacity: row.capacity!,
        sortOrder: row.block_sort_order!,
        plotCount: row.total,
        counts: { available: row.available, reserved: row.reserved, sold: row.sold, blocked: row.blocked },
      });
    }
  }
  return [...map.values()];
}

async function log(tx: Tx, actor: Actor, action: string, entityType: string, entityId: string, summary: string, metadata: Record<string, unknown> = {}) {
  await writeAudit(tx, {
    siteId: actor.siteId,
    actorId: actor.id,
    actorName: actor.name,
    action,
    entityType,
    entityId,
    summary,
    metadata,
  });
}

export const clusterRoutes = new Elysia({ tags: ["plots"] })
  .get("/clusters", async ({ request }) => {
    const actor = await requireUser(request);
    return { items: await listClusters(actor.siteId) };
  })
  .post("/clusters", async ({ request, body, set }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const data = { ...asBody(body) };
    if (typeof data.code === "string") data.code = data.code.trim().toUpperCase();
    const c = new Checker();
    const code = c.string(data, "code", "Kode klaster", {
      required: true,
      pattern: CLUSTER_CODE_RE,
      patternMessage: "Kode klaster 2–4 huruf kapital (A–Z).",
    });
    const name = c.string(data, "name", "Nama klaster", { required: true, min: 2, max: 80 });
    const description = c.optionalString(data, "description", "Deskripsi", 500);
    const sortOrder = c.int(data, "sortOrder", "Urutan", { min: 0, max: 999 });
    c.assumeOk();

    const created = await sql.begin(async (tx) => {
      const site = await getActiveSite(tx, actor.siteId);
      const [dup] = await tx<{ code: string; name: string }[]>`
        select code, name from clusters where site_id = ${site.id} and (code = ${code!} or lower(name) = lower(${name!})) limit 1`;
      if (dup) {
        throw conflict(
          dup.code === code ? "CLUSTER_CODE_TAKEN" : "CLUSTER_NAME_TAKEN",
          dup.code === code ? "Kode klaster sudah dipakai di lokasi ini." : "Nama klaster sudah dipakai di lokasi ini.",
        );
      }
      const [nextOrder] = await tx<{ next: number }[]>`
        select coalesce(max(sort_order) + 1, 1)::int as next from clusters where site_id = ${site.id}`;
      const [row] = await tx<{ id: string; code: string; name: string; description: string | null; sort_order: number }[]>`
        insert into clusters (site_id, code, name, description, sort_order)
        values (${site.id}, ${code!}, ${name!}, ${description ?? null}, ${sortOrder ?? nextOrder.next})
        returning id, code, name, description, sort_order`;
      await log(tx, actor, "cluster.created", "cluster", row.id, `Klaster ${row.name} (${row.code}) ditambahkan.`, { code: row.code });
      return { id: row.id, code: row.code, name: row.name, description: row.description, sortOrder: row.sort_order, blocks: [] };
    });
    set.status = 201;
    return created;
  })
  .patch("/clusters/:id", async ({ request, params, body }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const id = assertUuidParam(params.id, "Klaster");
    const data = { ...asBody(body) };
    if (typeof data.code === "string") data.code = data.code.trim().toUpperCase();
    const c = new Checker();
    const code = has(data, "code")
      ? c.string(data, "code", "Kode klaster", { required: true, pattern: CLUSTER_CODE_RE, patternMessage: "Kode klaster 2–4 huruf kapital (A–Z)." })
      : undefined;
    const name = has(data, "name") ? c.string(data, "name", "Nama klaster", { required: true, min: 2, max: 80 }) : undefined;
    const description = c.optionalString(data, "description", "Deskripsi", 500);
    const sortOrder = c.int(data, "sortOrder", "Urutan", { min: 0, max: 999 });
    if (!has(data, "code") && !has(data, "name") && !has(data, "description") && !has(data, "sortOrder")) {
      c.add("code", "Tidak ada perubahan yang dikirim.");
    }
    c.assumeOk();

    return sql.begin(async (tx) => {
      const [current] = await tx<{ id: string; site_id: string; code: string; name: string }[]>`
        select id, site_id, code, name from clusters where id = ${id} and site_id = ${actor.siteId} for update`;
      if (!current) throw notFound("Klaster tidak ditemukan.");
      if (code && code !== current.code) {
        const [used] = await tx<{ count: number }[]>`
          select count(p.id)::int as count from blocks b join plots p on p.block_id = b.id where b.cluster_id = ${id}`;
        if (used.count > 0) {
          throw conflict("CLUSTER_CODE_LOCKED", "Kode klaster tidak dapat diubah karena sudah dipakai pada kode kavling.");
        }
      }
      const [dup] = await tx<{ id: string; code: string }[]>`
        select id, code from clusters where site_id = ${actor.siteId} and id <> ${id}
          and ((code = ${code ?? current.code}) or lower(name) = lower(${name ?? current.name})) limit 1`;
      if (dup) {
        throw conflict(
          dup.code === (code ?? current.code) && code !== undefined ? "CLUSTER_CODE_TAKEN" : "CLUSTER_NAME_TAKEN",
          dup.code === (code ?? current.code) ? "Kode klaster sudah dipakai di lokasi ini." : "Nama klaster sudah dipakai di lokasi ini.",
        );
      }
      const [row] = await tx<{ id: string; code: string; name: string; description: string | null; sort_order: number }[]>`
        update clusters set
          code = ${code ?? current.code},
          name = ${name ?? current.name},
          description = ${description === undefined ? sql`description` : description},
          sort_order = ${sortOrder ?? sql`sort_order`}
        where id = ${id}
        returning id, code, name, description, sort_order`;
      await log(tx, actor, "cluster.updated", "cluster", id, `Klaster ${row.name} (${row.code}) diperbarui.`);
      return { id: row.id, code: row.code, name: row.name, description: row.description, sortOrder: row.sort_order };
    });
  })
  .delete("/clusters/:id", async ({ request, params }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const id = assertUuidParam(params.id, "Klaster");
    return sql.begin(async (tx) => {
      const [cluster] = await tx<{ id: string; name: string; code: string }[]>`
        select id, name, code from clusters where id = ${id} and site_id = ${actor.siteId} for update`;
      if (!cluster) throw notFound("Klaster tidak ditemukan.");
      const [used] = await tx<{ count: number }[]>`
        select count(p.id)::int as count from blocks b join plots p on p.block_id = b.id where b.cluster_id = ${id}`;
      if (used.count > 0) {
        throw conflict("CLUSTER_HAS_PLOTS", "Klaster tidak dapat dihapus karena masih memiliki kavling. Blokir atau pindahkan kavling terlebih dahulu.");
      }
      await tx`delete from clusters where id = ${id}`;
      await log(tx, actor, "cluster.deleted", "cluster", id, `Klaster ${cluster.name} (${cluster.code}) dihapus.`);
      return { ok: true };
    });
  })
  .post("/clusters/:id/blocks", async ({ request, params, body, set }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const clusterId = assertUuidParam(params.id, "Klaster");
    const data = { ...asBody(body) };
    if (typeof data.name === "string") data.name = data.name.trim().toUpperCase();
    const c = new Checker();
    const name = c.string(data, "name", "Nama blok", {
      required: true,
      pattern: BLOCK_NAME_RE,
      patternMessage: "Nama blok 1–2 karakter huruf kapital atau angka (A–Z, 0–9).",
    });
    const capacity = c.int(data, "capacity", "Kapasitas blok", { min: 1, max: 500 }) ?? 20;
    c.assumeOk();

    const created = await sql.begin(async (tx) => {
      const [cluster] = await tx<{ id: string; name: string; code: string }[]>`
        select id, name, code from clusters where id = ${clusterId} and site_id = ${actor.siteId} for update`;
      if (!cluster) throw notFound("Klaster tidak ditemukan.");
      const [dup] = await tx<{ id: string }[]>`select id from blocks where cluster_id = ${clusterId} and name = ${name!} limit 1`;
      if (dup) throw conflict("BLOCK_NAME_TAKEN", "Nama blok sudah dipakai di klaster ini.");
      const [nextOrder] = await tx<{ next: number }[]>`
        select coalesce(max(sort_order) + 1, 1)::int as next from blocks where cluster_id = ${clusterId}`;
      const [row] = await tx<{ id: string; name: string; capacity: number; sort_order: number }[]>`
        insert into blocks (cluster_id, name, capacity, sort_order)
        values (${clusterId}, ${name!}, ${capacity}, ${nextOrder.next})
        returning id, name, capacity, sort_order`;
      await log(tx, actor, "block.created", "block", row.id, `Blok ${row.name} ditambahkan di klaster ${cluster.name}.`, { clusterId, name: row.name });
      return {
        id: row.id,
        name: row.name,
        capacity: row.capacity,
        sortOrder: row.sort_order,
        plotCount: 0,
        counts: { available: 0, reserved: 0, sold: 0, blocked: 0 },
      };
    });
    set.status = 201;
    return created;
  })
  .patch("/blocks/:id", async ({ request, params, body }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const id = assertUuidParam(params.id, "Blok");
    const data = { ...asBody(body) };
    if (typeof data.name === "string") data.name = data.name.trim().toUpperCase();
    const c = new Checker();
    const name = has(data, "name")
      ? c.string(data, "name", "Nama blok", { required: true, pattern: BLOCK_NAME_RE, patternMessage: "Nama blok 1–2 karakter huruf kapital atau angka (A–Z, 0–9)." })
      : undefined;
    const capacity = c.int(data, "capacity", "Kapasitas blok", { min: 1, max: 500 });
    const sortOrder = c.int(data, "sortOrder", "Urutan", { min: 0, max: 999 });
    if (!has(data, "name") && !has(data, "capacity") && !has(data, "sortOrder")) c.add("name", "Tidak ada perubahan yang dikirim.");
    c.assumeOk();

    return sql.begin(async (tx) => {
      const [current] = await tx<{ id: string; cluster_id: string; name: string; capacity: number; sort_order: number }[]>`
        select b.id, b.cluster_id, b.name, b.capacity, b.sort_order
        from blocks b join clusters c on c.id = b.cluster_id
        where b.id = ${id} and c.site_id = ${actor.siteId} for update of b`;
      if (!current) throw notFound("Blok tidak ditemukan.");
      const [stats] = await tx<{ count: number }[]>`select count(*)::int as count from plots where block_id = ${id}`;
      if (name && name !== current.name) {
        if (stats.count > 0) throw conflict("BLOCK_NAME_LOCKED", "Nama blok tidak dapat diubah karena sudah dipakai pada kode kavling.");
        const [dup] = await tx<{ id: string }[]>`select id from blocks where cluster_id = ${current.cluster_id} and name = ${name} and id <> ${id} limit 1`;
        if (dup) throw conflict("BLOCK_NAME_TAKEN", "Nama blok sudah dipakai di klaster ini.");
      }
      if (capacity !== undefined && capacity < stats.count) {
        throw unprocessable("CAPACITY_BELOW_USED", `Kapasitas tidak dapat di bawah jumlah kavling yang sudah ada (${stats.count}).`, [
          { path: "capacity", message: `Minimal ${stats.count} karena blok sudah memiliki ${stats.count} kavling.`, summary: "terlalu kecil" },
        ], { plotCount: stats.count });
      }
      const [row] = await tx<{ id: string; name: string; capacity: number; sort_order: number }[]>`
        update blocks set
          name = ${name ?? current.name},
          capacity = ${capacity ?? current.capacity},
          sort_order = ${sortOrder ?? current.sort_order}
        where id = ${id}
        returning id, name, capacity, sort_order`;
      await log(tx, actor, "block.updated", "block", id, `Blok ${row.name} diperbarui.`, { capacity: row.capacity });
      return { id: row.id, name: row.name, capacity: row.capacity, sortOrder: row.sort_order, plotCount: stats.count };
    });
  })
  .delete("/blocks/:id", async ({ request, params }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const id = assertUuidParam(params.id, "Blok");
    return sql.begin(async (tx) => {
      const [block] = await tx<{ id: string; name: string; cluster_id: string }[]>`
        select b.id, b.name, b.cluster_id from blocks b join clusters c on c.id = b.cluster_id
        where b.id = ${id} and c.site_id = ${actor.siteId} for update of b`;
      if (!block) throw notFound("Blok tidak ditemukan.");
      const [used] = await tx<{ count: number }[]>`select count(*)::int as count from plots where block_id = ${id}`;
      if (used.count > 0) {
        throw conflict("BLOCK_HAS_PLOTS", "Blok tidak dapat dihapus karena masih memiliki kavling.");
      }
      await tx`delete from blocks where id = ${id}`;
      await log(tx, actor, "block.deleted", "block", id, `Blok ${block.name} dihapus.`, { clusterId: block.cluster_id });
      return { ok: true };
    });
  });

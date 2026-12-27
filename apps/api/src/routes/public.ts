import { Elysia } from "elysia";
import { sql } from "../db/client";
import { nextYearCode } from "../lib/codes";
import { todayIn } from "../lib/dates";
import { num } from "../lib/db-utils";
import { unprocessable, validationError, type FieldError } from "../lib/errors";
import { asBody, Checker, isUuid, queryString } from "../lib/validate";
import { requestIp } from "../middleware/auth";
import { cacheGet, cacheSet } from "../services/cache";
import { writeAudit } from "../services/audit";
import { enforceRateLimit } from "../services/rate-limit";
import { getActiveSite } from "../services/site";

const PHONE_RE = /^[0-9+()\-\s]{6,30}$/;

async function buildPublicSite() {
  const site = await getActiveSite(sql);
  const [plotTypes, clusters, blocks] = await Promise.all([
    sql<
      { id: string; name: string; width_cm: number; height_cm: number; price: string; description: string | null; available: number }[]
    >`
      select pt.id, pt.name, pt.width_cm, pt.height_cm, pt.price::text as price, pt.description,
             (select count(*)::int from plots p where p.plot_type_id = pt.id and p.status = 'available') as available
      from plot_types pt
      where pt.site_id = ${site.id} and pt.is_active = true
      order by pt.price, pt.name`,
    sql<{ id: string; code: string; name: string; description: string | null; available: number }[]>`
      select c.id, c.code, c.name, c.description,
             count(p.id) filter (where p.status = 'available' and pt.is_active = true)::int as available
      from clusters c
      left join blocks b on b.cluster_id = c.id
      left join plots p on p.block_id = b.id
      left join plot_types pt on pt.id = p.plot_type_id
      where c.site_id = ${site.id}
      group by c.id
      order by c.sort_order, c.name`,
    sql<{ id: string; cluster_id: string; name: string; available: number }[]>`
      select b.id, b.cluster_id, b.name,
             count(p.id) filter (where p.status = 'available' and pt.is_active = true)::int as available
      from blocks b
      join clusters c on c.id = b.cluster_id
      left join plots p on p.block_id = b.id
      left join plot_types pt on pt.id = p.plot_type_id
      where c.site_id = ${site.id}
      group by b.id
      order by b.sort_order, b.name`,
  ]);

  const typeItems = plotTypes.map((row) => ({
    id: row.id,
    name: row.name,
    widthCm: row.width_cm,
    heightCm: row.height_cm,
    price: num(row.price),
    description: row.description,
    available: row.available,
  }));

  return {
    site: {
      name: site.name,
      address: site.address,
      phone: site.phone,
      email: site.email,
      website: site.website,
      description: site.description,
      timezone: site.timezone,
    },
    plotTypes: typeItems,
    clusters: clusters.map((cluster) => ({
      id: cluster.id,
      code: cluster.code,
      name: cluster.name,
      description: cluster.description,
      available: cluster.available,
      blocks: blocks
        .filter((block) => block.cluster_id === cluster.id)
        .map((block) => ({ id: block.id, name: block.name, available: block.available })),
    })),
    availability: {
      total: typeItems.reduce((sum, item) => sum + item.available, 0),
      byType: typeItems.map((item) => ({ typeId: item.id, name: item.name, price: item.price, available: item.available })),
    },
  };
}

export const publicRoutes = new Elysia({ tags: ["public"] })
  .get("/public/site", async ({ set }) => {
    const cached = await cacheGet<Awaited<ReturnType<typeof buildPublicSite>>>("public:site");
    if (cached) {
      set.headers["x-cache"] = "HIT";
      return cached;
    }
    const payload = await buildPublicSite();
    await cacheSet("public:site", payload, 60);
    set.headers["x-cache"] = "MISS";
    return payload;
  })
  .get("/public/plots", async ({ query }) => {
    const site = await getActiveSite(sql);
    const clusterId = queryString(query, "clusterId") ?? null;
    const blockId = queryString(query, "blockId") ?? null;
    const typeId = queryString(query, "typeId") ?? null;
    const errors: FieldError[] = [];
    if (clusterId && !isUuid(clusterId)) errors.push({ path: "clusterId", message: "Filter klaster tidak valid." });
    if (blockId && !isUuid(blockId)) errors.push({ path: "blockId", message: "Filter blok tidak valid." });
    if (typeId && !isUuid(typeId)) errors.push({ path: "typeId", message: "Filter tipe tidak valid." });
    if (errors.length > 0) throw validationError(errors);

    const rows = await sql<
      {
        id: string;
        code: string;
        cluster_id: string;
        cluster_name: string;
        cluster_code: string;
        block_id: string;
        block_name: string;
        type_id: string;
        type_name: string;
        width_cm: number;
        height_cm: number;
        price: string;
      }[]
    >`
      select p.id, p.code, c.id as cluster_id, c.name as cluster_name, c.code as cluster_code,
             b.id as block_id, b.name as block_name, pt.id as type_id, pt.name as type_name,
             pt.width_cm, pt.height_cm, pt.price::text as price
      from plots p
      join blocks b on b.id = p.block_id
      join clusters c on c.id = b.cluster_id
      join plot_types pt on pt.id = p.plot_type_id
      where p.site_id = ${site.id} and p.status = 'available' and pt.is_active = true
        and (${clusterId}::uuid is null or c.id = ${clusterId}::uuid)
        and (${blockId}::uuid is null or b.id = ${blockId}::uuid)
        and (${typeId}::uuid is null or pt.id = ${typeId}::uuid)
      order by c.sort_order, c.name, b.sort_order, b.name, p.sequence
      limit 500`;

    return {
      items: rows.map((row) => ({
        id: row.id,
        code: row.code,
        cluster: { id: row.cluster_id, code: row.cluster_code, name: row.cluster_name },
        block: { id: row.block_id, name: row.block_name },
        type: { id: row.type_id, name: row.type_name, widthCm: row.width_cm, heightCm: row.height_cm, price: num(row.price) },
      })),
    };
  })
  .post("/public/booking-requests", async ({ body, request, set, server }) => {
    const checker = new Checker();
    const data = asBody(body);
    const name = checker.string(data, "name", "Nama", { required: true, min: 2, max: 120 });
    const phone = checker.string(data, "phone", "Nomor telepon", {
      required: true,
      pattern: PHONE_RE,
      patternMessage: "Nomor telepon 6–30 karakter, hanya angka, spasi, +, -, atau tanda kurung.",
    });
    const email = checker.email(data, "email", "Email");
    const plotId = checker.optionalUuid(data, "plotId", "Kavling");
    const message = checker.optionalString(data, "message", "Pesan", 1000);
    checker.assumeOk();

    const ip = requestIp(request, server as never);
    await enforceRateLimit("public-request", ip, 10, 60 * 60);

    const site = await getActiveSite(sql);
    const today = todayIn(site.timezone);
    const result = await sql.begin(async (tx) => {
      if (plotId) {
        const [plot] = await tx<{ id: string }[]>`
          select p.id from plots p join plot_types pt on pt.id = p.plot_type_id
          where p.id = ${plotId} and p.site_id = ${site.id} and p.status = 'available' and pt.is_active = true
          limit 1`;
        if (!plot) {
          throw unprocessable("PLOT_NOT_AVAILABLE", "Kavling yang dipilih sudah tidak tersedia. Pilih kavling lain.", [
            { path: "plotId", message: "Kavling sudah tidak tersedia.", summary: "tidak tersedia" },
          ]);
        }
      }
      const code = await nextYearCode(tx, "request", today.slice(0, 4));
      const [row] = await tx<{ id: string; created_at: Date }[]>`
        insert into booking_requests (site_id, code, name, phone, email, plot_id, message, status)
        values (${site.id}, ${code}, ${name!}, ${phone!}, ${email ?? null}, ${plotId ?? null}, ${message ?? null}, 'new')
        returning id, created_at`;
      await writeAudit(tx, {
        siteId: site.id,
        actorId: null,
        actorName: "Pengunjung",
        action: "request.created_public",
        entityType: "request",
        entityId: row.id,
        summary: `Permintaan publik ${code} dari ${name}.`,
        metadata: { code, plotId: plotId ?? null },
      });
      return { id: row.id, code, status: "new" as const, createdAt: row.created_at };
    });
    set.status = 201;
    return result;
  });

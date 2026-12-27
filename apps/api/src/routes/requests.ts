import { Elysia } from "elysia";
import { sql } from "../db/client";
import { assertUuidParam } from "../lib/db-utils";
import { conflict, notFound, validationError } from "../lib/errors";
import { asBody, Checker, queryString } from "../lib/validate";
import { OPERATIONS_ROLES, requireUser } from "../middleware/auth";
import { writeAudit } from "../services/audit";

const REQUEST_STATUSES = ["new", "contacted", "closed", "converted"] as const;

export const requestRoutes = new Elysia({ tags: ["requests"] })
  .get("/requests", async ({ request, query }) => {
    const actor = await requireUser(request);
    const statusRaw = queryString(query, "status") ?? "all";
    if (statusRaw !== "all" && !REQUEST_STATUSES.includes(statusRaw as (typeof REQUEST_STATUSES)[number])) {
      throw validationError([{ path: "status", message: "Filter status permintaan tidak valid." }]);
    }
    const status = statusRaw === "all" ? null : statusRaw;

    const [rows, counts] = await Promise.all([
      sql<
        {
          id: string;
          code: string;
          name: string;
          phone: string;
          email: string | null;
          message: string | null;
          status: string;
          created_at: Date;
          updated_at: Date;
          plot_id: string | null;
          plot_code: string | null;
          converted_order_id: string | null;
          converted_order_code: string | null;
        }[]
      >`
        select r.id, r.code, r.name, r.phone, r.email, r.message, r.status, r.created_at, r.updated_at,
               r.plot_id, p.code as plot_code, r.converted_order_id, o.code as converted_order_code
        from booking_requests r
        left join plots p on p.id = r.plot_id
        left join orders o on o.id = r.converted_order_id
        where r.site_id = ${actor.siteId}
          and (${status}::text is null or r.status = ${status}::text)
        order by r.created_at desc
        limit 300`,
      sql<{ status: string; count: number }[]>`
        select status, count(*)::int as count from booking_requests where site_id = ${actor.siteId} group by status`,
    ]);

    const countMap: Record<string, number> = { new: 0, contacted: 0, closed: 0, converted: 0 };
    for (const row of counts) countMap[row.status] = row.count;
    return {
      items: rows.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        phone: row.phone,
        email: row.email,
        message: row.message,
        status: row.status,
        plot: row.plot_id ? { id: row.plot_id, code: row.plot_code } : null,
        convertedOrder: row.converted_order_id ? { id: row.converted_order_id, code: row.converted_order_code } : null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
      counts: {
        all: Object.values(countMap).reduce((sum, value) => sum + value, 0),
        ...countMap,
      },
    };
  })
  .patch("/requests/:id", async ({ request, params, body }) => {
    const actor = await requireUser(request, OPERATIONS_ROLES);
    const id = assertUuidParam(params.id, "Permintaan");
    const checker = new Checker();
    const status = checker.enum(asBody(body), "status", "Status permintaan", ["contacted", "closed"] as const, { required: true });
    checker.assumeOk();

    return sql.begin(async (tx) => {
      const [current] = await tx<{ id: string; code: string; status: string; name: string }[]>`
        select id, code, status, name from booking_requests where id = ${id} and site_id = ${actor.siteId} for update`;
      if (!current) throw notFound("Permintaan tidak ditemukan.");
      if (current.status === "converted") {
        throw conflict("REQUEST_ALREADY_CONVERTED", "Permintaan sudah dikonversi menjadi pesanan dan statusnya tidak dapat diubah.");
      }
      await tx`update booking_requests set status = ${status!} where id = ${id}`;
      await writeAudit(tx, {
        siteId: actor.siteId,
        actorId: actor.id,
        actorName: actor.name,
        action: "request.status_updated",
        entityType: "request",
        entityId: id,
        summary: `Permintaan ${current.code} (${current.name}) diubah menjadi ${status}.`,
        metadata: { code: current.code, from: current.status, to: status },
      });
      return { id, code: current.code, status };
    });
  });

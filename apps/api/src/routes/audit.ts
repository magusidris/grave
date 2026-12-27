import { Elysia } from "elysia";
import { sql } from "../db/client";
import { validationError } from "../lib/errors";
import { queryString } from "../lib/validate";
import { FINANCE_ROLES, requireUser } from "../middleware/auth";

export const auditRoutes = new Elysia({ tags: ["audit"] })
  .get("/audit-logs", async ({ request, query }) => {
    const actor = await requireUser(request, FINANCE_ROLES);
    const entityType = queryString(query, "entityType") ?? null;
    const limitRaw = queryString(query, "limit");
    let limit = 50;
    if (limitRaw !== undefined) {
      if (!/^\d+$/.test(limitRaw) || Number(limitRaw) < 1 || Number(limitRaw) > 200) {
        throw validationError([{ path: "limit", message: "Limit harus bilangan bulat 1–200." }]);
      }
      limit = Number(limitRaw);
    }
    const rows = await sql<
      {
        id: string;
        actor_name: string;
        action: string;
        entity_type: string;
        entity_id: string | null;
        summary: string;
        metadata: Record<string, unknown>;
        created_at: Date;
      }[]
    >`
      select id, actor_name, action, entity_type, entity_id, summary, metadata, created_at
      from audit_logs
      where site_id = ${actor.siteId}
        and (${entityType}::text is null or entity_type = ${entityType}::text)
      order by created_at desc, id desc
      limit ${limit}`;
    return {
      items: rows.map((row) => ({
        id: String(row.id),
        actorName: row.actor_name,
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id,
        summary: row.summary,
        metadata: row.metadata,
        createdAt: row.created_at,
      })),
    };
  });

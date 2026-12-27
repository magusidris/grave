import type { Queryable } from "../db/client";

export interface AuditInput {
  siteId?: string | null;
  actorId?: string | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
}

export async function writeAudit(db: Queryable, entry: AuditInput): Promise<void> {
  const metadata = JSON.stringify(entry.metadata ?? {});
  await db`
    insert into audit_logs (site_id, actor_id, actor_name, action, entity_type, entity_id, summary, metadata)
    values (${entry.siteId ?? null}, ${entry.actorId ?? null}, ${entry.actorName}, ${entry.action},
            ${entry.entityType}, ${entry.entityId ?? null}, ${entry.summary}, ${metadata}::jsonb)
  `;
}

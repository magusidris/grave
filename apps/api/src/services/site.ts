import { env } from "../env";
import type { Queryable } from "../db/client";

export interface SiteRow {
  id: string;
  code: string;
  name: string;
  address: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  description: string | null;
  timezone: string;
}

export async function getActiveSite(db: Queryable, siteId?: string): Promise<SiteRow> {
  const rows = siteId
    ? await db<SiteRow[]>`
        select id, code, name, address, phone, email, website, description, timezone
        from sites where id = ${siteId} and is_active limit 1`
    : await db<SiteRow[]>`
        select id, code, name, address, phone, email, website, description, timezone
        from sites where code = ${env.defaultSiteCode} and is_active limit 1`;
  const site = rows[0];
  if (!site) throw new Error("Lokasi aktif tidak ditemukan. Jalankan db:seed terlebih dahulu.");
  return site;
}

/** Akhir hari (23:59:59) pada tanggal dan zona waktu lokasi, dikembalikan sebagai timestamptz. */
export async function endOfDayTs(db: Queryable, date: string, timezone: string): Promise<Date> {
  const [row] = await db<{ ts: Date }[]>`
    select ((${date}::date + time '23:59:59') at time zone ${timezone}) as ts`;
  return row.ts;
}

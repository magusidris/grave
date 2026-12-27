import { Elysia } from "elysia";
import { sql, type Queryable } from "../db/client";
import { assertUuidParam } from "../lib/db-utils";
import { notFound, validationError } from "../lib/errors";
import { asBody, Checker, has } from "../lib/validate";
import { ADMIN_ROLES, requireUser } from "../middleware/auth";
import { writeAudit } from "../services/audit";
import { getActiveSite } from "../services/site";

async function fetchSitePayload(db: Queryable, siteId: string) {
  const site = await getActiveSite(db, siteId);
  const banks = await db<
    { id: string; bank_id: number; bank_name: string; short_name: string; account_number: string; account_holder: string; is_primary: boolean }[]
  >`
    select sba.id, sba.bank_id, b.name as bank_name, b.short_name, sba.account_number, sba.account_holder, sba.is_primary
    from site_bank_accounts sba join banks b on b.id = sba.bank_id
    where sba.site_id = ${siteId}
    order by sba.is_primary desc, sba.created_at`;
  return {
    site: {
      id: site.id,
      code: site.code,
      name: site.name,
      address: site.address,
      phone: site.phone,
      email: site.email,
      website: site.website,
      description: site.description,
      timezone: site.timezone,
    },
    banks: banks.map((bank) => ({
      id: bank.id,
      bankId: bank.bank_id,
      bankName: bank.bank_name,
      shortName: bank.short_name,
      accountNumber: bank.account_number,
      accountHolder: bank.account_holder,
      isPrimary: bank.is_primary,
    })),
  };
}

function validTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export const settingsRoutes = new Elysia({ tags: ["settings"] })
  .get("/site", async ({ request }) => {
    const actor = await requireUser(request);
    return fetchSitePayload(sql, actor.siteId);
  })
  .put("/site", async ({ request, body }) => {
    const actor = await requireUser(request, ADMIN_ROLES);
    const data = asBody(body);
    const c = new Checker();
    const name = c.string(data, "name", "Nama lokasi", { required: true, min: 2, max: 160 });
    const address = c.string(data, "address", "Alamat", { required: true, min: 5, max: 500 });
    const phone = c.optionalString(data, "phone", "Telepon", 40);
    const email = c.email(data, "email", "Email");
    const website = c.optionalString(data, "website", "Situs web", 200);
    const description = c.optionalString(data, "description", "Deskripsi", 1500);
    const timezone = c.optionalString(data, "timezone", "Zona waktu", 64);
    if (website && !/^https?:\/\/[^\s]+$/i.test(website)) {
      c.add("website", "Situs web harus diawali http:// atau https://.", "format");
    }
    if (timezone && !validTimezone(timezone)) {
      c.add("timezone", "Zona waktu tidak dikenali. Contoh: Asia/Makassar.", "format");
    }
    c.assumeOk();

    return sql.begin(async (tx) => {
      const site = await getActiveSite(tx, actor.siteId);
      const [updated] = await tx<{ name: string }[]>`
        update sites set
          name = ${name!},
          address = ${address!},
          phone = ${phone === undefined ? site.phone : phone},
          email = ${email === undefined ? site.email : email},
          website = ${website === undefined ? site.website : website},
          description = ${description === undefined ? site.description : description},
          timezone = ${timezone ?? site.timezone}
        where id = ${site.id}
        returning name`;
      await writeAudit(tx, {
        siteId: site.id,
        actorId: actor.id,
        actorName: actor.name,
        action: "site.updated",
        entityType: "site",
        entityId: site.id,
        summary: `Profil lokasi ${updated.name} diperbarui.`,
        metadata: { name: updated.name },
      });
      return fetchSitePayload(tx, actor.siteId);
    });
  })
  .post("/site/banks", async ({ request, body, set }) => {
    const actor = await requireUser(request, ADMIN_ROLES);
    const data = asBody(body);
    const c = new Checker();
    const bankId = c.int(data, "bankId", "Bank", { required: true, min: 1 });
    const accountNumber = c.string(data, "accountNumber", "Nomor rekening", {
      required: true,
      pattern: /^[0-9\-\s]{4,40}$/,
      patternMessage: "Nomor rekening 4–40 karakter, hanya angka, spasi, atau tanda hubung.",
    });
    const accountHolder = c.string(data, "accountHolder", "Nama pemilik rekening", { required: true, min: 2, max: 120 });
    const isPrimaryInput = has(data, "isPrimary") ? c.bool(data, "isPrimary", "Rekening utama") : undefined;
    c.assumeOk();

    const created = await sql.begin(async (tx) => {
      const site = await getActiveSite(tx, actor.siteId);
      const [bank] = await tx<{ id: number; name: string; short_name: string }[]>`
        select id, name, short_name from banks where id = ${bankId!} limit 1`;
      if (!bank) throw validationError([{ path: "bankId", message: "Bank tidak ditemukan di data referensi." }]);
      const [count] = await tx<{ count: number }[]>`
        select count(*)::int as count from site_bank_accounts where site_id = ${site.id}`;
      const isPrimary = count.count === 0 ? true : (isPrimaryInput ?? false);
      if (isPrimary) {
        await tx`update site_bank_accounts set is_primary = false where site_id = ${site.id}`;
      }
      const [row] = await tx<{ id: string; created_at: Date }[]>`
        insert into site_bank_accounts (site_id, bank_id, account_number, account_holder, is_primary)
        values (${site.id}, ${bank.id}, ${accountNumber!}, ${accountHolder!}, ${isPrimary})
        returning id, created_at`;
      await writeAudit(tx, {
        siteId: site.id,
        actorId: actor.id,
        actorName: actor.name,
        action: "bank.created",
        entityType: "bank",
        entityId: row.id,
        summary: `Rekening ${bank.name} ${accountNumber} atas nama ${accountHolder} ditambahkan.`,
        metadata: { bankId: bank.id, isPrimary },
      });
      set.status = 201;
      return {
        id: row.id,
        bankId: bank.id,
        bankName: bank.name,
        shortName: bank.short_name,
        accountNumber: accountNumber!,
        accountHolder: accountHolder!,
        isPrimary,
      };
    });
    return created;
  })
  .delete("/site/banks/:id", async ({ request, params }) => {
    const actor = await requireUser(request, ADMIN_ROLES);
    const id = assertUuidParam(params.id, "Rekening");
    return sql.begin(async (tx) => {
      const [bank] = await tx<{ id: string; account_number: string; is_primary: boolean; bank_name: string }[]>`
        select sba.id, sba.account_number, sba.is_primary, b.name as bank_name
        from site_bank_accounts sba join banks b on b.id = sba.bank_id
        where sba.id = ${id} and sba.site_id = ${actor.siteId} for update of sba`;
      if (!bank) throw notFound("Rekening tidak ditemukan.");
      await tx`delete from site_bank_accounts where id = ${id}`;
      if (bank.is_primary) {
        await tx`
          update site_bank_accounts set is_primary = true
          where id = (select id from site_bank_accounts where site_id = ${actor.siteId} order by created_at limit 1)`;
      }
      await writeAudit(tx, {
        siteId: actor.siteId,
        actorId: actor.id,
        actorName: actor.name,
        action: "bank.deleted",
        entityType: "bank",
        entityId: id,
        summary: `Rekening ${bank.bank_name} ${bank.account_number} dihapus.`,
        metadata: { wasPrimary: bank.is_primary },
      });
      return { ok: true };
    });
  });

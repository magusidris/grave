import type { CustomerInput } from "../services/customers";
import { addDays, addMonthsClamped, todayIn } from "../lib/dates";
import { hashPassword } from "../lib/crypto";
import { nextYearCode } from "../lib/codes";
import { closeRedis } from "../redis";
import { invalidateCaches } from "../services/cache";
import { recomputeInvoice, recomputeOrder } from "../services/billing";
import { createCustomer } from "../services/customers";
import { createOrder } from "../services/orders";
import { confirmPayment, recordPayment, rejectPayment } from "../services/payments";
import { getActiveSite } from "../services/site";
import type { Actor, Role } from "../middleware/auth";
import { closeDb, sql, type Tx } from "./client";
import { runMigrations } from "./migrate";

const SITE_CODE = "TPS";
export const DEMO_PASSWORD = "Pusara2026!";
const DEMO_DEVELOPER_PASSWORD = "Tidaktau";

interface SeedContext {
  siteId: string;
  timezone: string;
  today: string;
  users: Record<Role, Actor>;
  types: Map<string, { id: string; price: number }>;
  customers: { id: string; code: string }[];
}

async function seedReferenceData(): Promise<void> {
  for (const name of ["SMA/SMK", "D3", "S1", "S2", "S3"]) {
    await sql`insert into degrees (name) values (${name}) on conflict (name) do nothing`;
  }
  for (const name of ["KTP", "KK", "Paspor", "SIM"]) {
    await sql`insert into identity_types (name) values (${name}) on conflict (name) do nothing`;
  }
  for (const name of ["Suami", "Istri", "Anak", "Orang Tua", "Saudara Kandung", "Wali"]) {
    await sql`insert into relationships (name) values (${name}) on conflict (name) do nothing`;
  }
  for (const [name, shortName] of [
    ["Bank Central Asia", "BCA"],
    ["Bank Rakyat Indonesia", "BRI"],
    ["Bank Negara Indonesia", "BNI"],
    ["Bank Mandiri", "Mandiri"],
    ["Bank Syariah Indonesia", "BSI"],
    ["Bank Sulselbar", "Sulselbar"],
  ]) {
    await sql`insert into banks (name, short_name) values (${name}, ${shortName}) on conflict (name) do nothing`;
  }
  for (const [code, name] of [
    ["CASH", "Tunai"],
    ["TRANSFER", "Transfer Bank"],
    ["QRIS", "QRIS"],
    ["DEBIT", "Kartu Debit"],
  ]) {
    await sql`insert into payment_methods (code, name) values (${code}, ${name}) on conflict (code) do nothing`;
  }

  const provinces: [number, string][] = [[73, "Sulawesi Selatan"]];
  const cities: [number, number, string][] = [
    [7371, 73, "Kota Makassar"],
    [7306, 73, "Kabupaten Gowa"],
    [7308, 73, "Kabupaten Maros"],
  ];
  const districts: [number, number, string][] = [
    [7371100, 7371, "Panakkukang"],
    [7371120, 7371, "Rappocini"],
    [7371130, 7371, "Tamalanrea"],
    [7371140, 7371, "Biringkanaya"],
    [7371070, 7371, "Tallo"],
    [7306030, 7306, "Somba Opu"],
    [7306040, 7306, "Pallangga"],
    [7306060, 7306, "Bontomarannu"],
    [7308020, 7308, "Turikale"],
    [7308030, 7308, "Mandai"],
  ];
  for (const [id, name] of provinces) {
    await sql`insert into provinces (id, name) values (${id}, ${name}) on conflict (id) do nothing`;
  }
  for (const [id, provinceId, name] of cities) {
    await sql`insert into cities (id, province_id, name) values (${id}, ${provinceId}, ${name}) on conflict (id) do nothing`;
  }
  for (const [id, cityId, name] of districts) {
    await sql`insert into districts (id, city_id, name) values (${id}, ${cityId}, ${name}) on conflict (id) do nothing`;
  }
}

async function seedSiteAndUsers(): Promise<{
  siteId: string;
  timezone: string;
  users: Record<Role, Actor>;
}> {
  let [site] = await sql<{ id: string; timezone: string }[]>`select id, timezone from sites where code = ${SITE_CODE} limit 1`;
  if (!site) {
    const [created] = await sql<{ id: string; timezone: string }[]>`
      insert into sites (code, name, address, phone, email, website, description, timezone)
      values (
        ${SITE_CODE},
        'Taman Pemakaman Pusara Sejahtera',
        'Jl. Hertasning Baru No. 18, Panakkukang, Kota Makassar, Sulawesi Selatan',
        '0411-8899-210',
        'layanan@pusarasejahtera.id',
        'https://pusarasejahtera.id',
        'Taman pemakaman umum dengan tata kelola kavling, pemesanan, dan pembayaran yang transparan untuk keluarga di Makassar dan sekitarnya.',
        'Asia/Makassar'
      )
      returning id, timezone`;
    site = created;
  }

  const [bankCount] = await sql<{ count: number }[]>`
    select count(*)::int as count from site_bank_accounts where site_id = ${site.id}`;
  if (bankCount.count === 0) {
    const banks = await sql<{ id: string; short_name: string }[]>`select id, short_name from banks`;
    const bca = banks.find((bank) => bank.short_name === "BCA");
    const bri = banks.find((bank) => bank.short_name === "BRI");
    if (bca) {
      await sql`
        insert into site_bank_accounts (site_id, bank_id, account_number, account_holder, is_primary)
        values (${site.id}, ${bca.id}, '8830-1122-4455', 'Yayasan Pusara Sejahtera', true)`;
    }
    if (bri) {
      await sql`
        insert into site_bank_accounts (site_id, bank_id, account_number, account_holder, is_primary)
        values (${site.id}, ${bri.id}, '0411-01-009988-30-1', 'Yayasan Pusara Sejahtera', false)`;
    }
  }

  const userDefs: { name: string; email: string; role: Role; password: string }[] = [
    { name: "Mochammad Agus Idris", email: "nuxtcraft@gmail.com", role: "developer", password: DEMO_DEVELOPER_PASSWORD },
    { name: "Andi Rahmat Saleh", email: "pemilik@pusarasejahtera.id", role: "owner", password: DEMO_PASSWORD },
    { name: "Nurul Fadhilah", email: "manajer@pusarasejahtera.id", role: "manager", password: DEMO_PASSWORD },
    { name: "Rahmawati Hidayah", email: "keuangan@pusarasejahtera.id", role: "finance", password: DEMO_PASSWORD },
  ];
  const users = {} as Record<Role, Actor>;
  for (const def of userDefs) {
    let [user] = await sql<{ id: string; name: string; email: string; role: Role }[]>`
      select id, name, email, role from users where lower(email) = lower(${def.email}) limit 1`;
    if (!user) {
      const passwordHash = await hashPassword(def.password);
      const [created] = await sql<{ id: string; name: string; email: string; role: Role }[]>`
        insert into users (site_id, name, email, password_hash, role)
        values (${site.id}, ${def.name}, ${def.email}, ${passwordHash}, ${def.role})
        returning id, name, email, role`;
      user = created;
    }
    users[user.role] = { id: user.id, siteId: site.id, name: user.name, email: user.email, role: user.role };
  }

  return { siteId: site.id, timezone: site.timezone, users };
}

async function seedPlots(siteId: string): Promise<Map<string, { id: string; price: number }>> {
  const typeDefs: { name: string; widthCm: number; heightCm: number; price: number; description: string }[] = [
    {
      name: "Medium",
      widthCm: 120,
      heightCm: 200,
      price: 7_500_000,
      description: "Kavling standar untuk satu petak makam dewasa, termasuk biaya penggalian dan papan nama.",
    },
    {
      name: "Large",
      widthCm: 150,
      heightCm: 200,
      price: 9_000_000,
      description: "Kavling lebih luas untuk makam keluarga inti dengan ruang kunjungan di sisi kaki.",
    },
  ];
  const types = new Map<string, { id: string; price: number }>();
  for (const def of typeDefs) {
    let [row] = await sql<{ id: string }[]>`
      select id from plot_types where site_id = ${siteId} and name = ${def.name} limit 1`;
    if (!row) {
      const [created] = await sql<{ id: string }[]>`
        insert into plot_types (site_id, name, width_cm, height_cm, price, description)
        values (${siteId}, ${def.name}, ${def.widthCm}, ${def.heightCm}, ${def.price}, ${def.description})
        returning id`;
      row = created;
    } else {
      await sql`
        update plot_types
        set width_cm = ${def.widthCm}, height_cm = ${def.heightCm}, price = ${def.price},
            description = ${def.description}, updated_at = now()
        where id = ${row.id}`;
    }
    types.set(def.name, { id: row.id, price: def.price });
  }
  // Tipe Family dari data lama tidak dipakai lagi; nonaktifkan tanpa menghapus agar snapshot pesanan tetap valid.
  await sql`
    update plot_types set is_active = false, updated_at = now()
    where site_id = ${siteId} and name = 'Family' and is_active`;

  const clusterDefs = [
    { code: "ASK", name: "Asoka", description: "Klaster dekat gerbang utama dan ruang doa.", sortOrder: 1 },
    { code: "CMP", name: "Cempaka", description: "Klaster di sisi timur dengan lintasan kendaraan pengantar.", sortOrder: 2 },
    { code: "KNG", name: "Kenanga", description: "Klaster tengah dengan taman doa bersama.", sortOrder: 3 },
    { code: "AGR", name: "Anggrek", description: "Klaster terbaru di sisi barat dekat area pengembangan.", sortOrder: 4 },
  ];
  // Tiap blok seragam satu tipe: Blok A 20 kavling Medium (001-020), Blok B 20 kavling Large (001-020).
  const blockDefs = [
    { name: "A", plotType: "Medium" },
    { name: "B", plotType: "Large" },
  ] as const;
  const blockCapacity = 20;

  for (const clusterDef of clusterDefs) {
    let [cluster] = await sql<{ id: string }[]>`
      select id from clusters where site_id = ${siteId} and code = ${clusterDef.code} limit 1`;
    if (!cluster) {
      const [created] = await sql<{ id: string }[]>`
        insert into clusters (site_id, code, name, description, sort_order)
        values (${siteId}, ${clusterDef.code}, ${clusterDef.name}, ${clusterDef.description}, ${clusterDef.sortOrder})
        returning id`;
      cluster = created;
    }
    for (let b = 0; b < blockDefs.length; b += 1) {
      const blockName = blockDefs[b].name;
      const type = types.get(blockDefs[b].plotType)!;
      let [block] = await sql<{ id: string; capacity: number }[]>`
        select id, capacity from blocks where cluster_id = ${cluster.id} and name = ${blockName} limit 1`;
      if (!block) {
        const [created] = await sql<{ id: string; capacity: number }[]>`
          insert into blocks (cluster_id, name, capacity, sort_order)
          values (${cluster.id}, ${blockName}, ${blockCapacity}, ${b + 1})
          returning id, capacity`;
        block = created;
      } else if (block.capacity < blockCapacity) {
        await sql`update blocks set capacity = ${blockCapacity}, updated_at = now() where id = ${block.id}`;
      } else {
        await sql`update blocks set sort_order = ${b + 1}, updated_at = now() where id = ${block.id} and sort_order <> ${b + 1}`;
      }
      for (let i = 0; i < blockCapacity; i += 1) {
        const sequence = i + 1;
        const code = `${SITE_CODE}-${clusterDef.code}-${blockName}-${String(sequence).padStart(3, "0")}`;
        const [existing] = await sql<{ id: string; status: string; plot_type_id: string }[]>`
          select id, status, plot_type_id from plots where block_id = ${block.id} and sequence = ${sequence} limit 1`;
        if (!existing) {
          await sql`
            insert into plots (site_id, block_id, plot_type_id, code, sequence, status)
            values (${siteId}, ${block.id}, ${type.id}, ${code}, ${sequence}, 'available')`;
        } else if (existing.plot_type_id !== type.id && existing.status !== "reserved" && existing.status !== "sold") {
          await sql`update plots set plot_type_id = ${type.id}, updated_at = now() where id = ${existing.id}`;
        }
      }
    }
  }
  return types;
}

function timestamp(date: string, time: string, timezone: string) {
  return sql`(${`${date} ${time}`}::timestamp at time zone ${timezone})`;
}

async function seedDemoCustomers(ctx: Omit<SeedContext, "users" | "types" | "customers">, actorId: string) {
  const [degree] = await sql<{ id: string }[]>`select id from degrees where name = 'S1' limit 1`;
  const [ktp] = await sql<{ id: string }[]>`select id from identity_types where name = 'KTP' limit 1`;
  const relationships = await sql<{ id: string; name: string }[]>`select id, name from relationships`;
  const rel = (name: string) => relationships.find((row) => row.name === name)?.id ?? null;

  const region = {
    makassar: { provinceId: 73, cityId: 7371, districtId: 7371100 },
    rappocini: { provinceId: 73, cityId: 7371, districtId: 7371120 },
    tamalanrea: { provinceId: 73, cityId: 7371, districtId: 7371130 },
    biringkanaya: { provinceId: 73, cityId: 7371, districtId: 7371140 },
    tallo: { provinceId: 73, cityId: 7371, districtId: 7371070 },
    sombaOpu: { provinceId: 73, cityId: 7306, districtId: 7306030 },
    pallangga: { provinceId: 73, cityId: 7306, districtId: 7306040 },
    bontomarannu: { provinceId: 73, cityId: 7306, districtId: 7306060 },
    turikale: { provinceId: 73, cityId: 7308, districtId: 7308020 },
    mandai: { provinceId: 73, cityId: 7308, districtId: 7308030 },
  };

  const defs: { input: CustomerInput }[] = [
    {
      input: {
        fullName: "H. Muhammad Yusuf Rahman",
        degreeId: degree?.id ? Number(degree.id) : null,
        identityTypeId: ktp?.id ? Number(ktp.id) : null,
        identityNumber: "7371010101650001",
        phone: "081141000101",
        email: "yusuf.rahman@contoh.id",
        address: "Jl. Andi Mappanyukki No. 12",
        ...region.makassar,
        notes: "Pembelian untuk keluarga besar Rahman.",
        emergencyContacts: [
          { relationshipId: rel("Istri") ? Number(rel("Istri")) : null, name: "Sitti Rahmawati", phone: "081141000201", email: null, address: null, isPrimary: true },
          { relationshipId: rel("Anak") ? Number(rel("Anak")) : null, name: "Ilham Rahman", phone: "081141000202", email: null, address: null, isPrimary: false },
        ],
      },
    },
    {
      input: {
        fullName: "Sitti Aminah",
        degreeId: degree?.id ? Number(degree.id) : null,
        identityTypeId: ktp?.id ? Number(ktp.id) : null,
        identityNumber: "7371014202750002",
        phone: "081141000102",
        email: "sitti.aminah@contoh.id",
        address: "Jl. Rappocini Raya No. 45",
        ...region.rappocini,
        emergencyContacts: [
          { relationshipId: rel("Suami") ? Number(rel("Suami")) : null, name: "Abdul Muis", phone: "081141000203", email: null, address: null, isPrimary: true },
        ],
      },
    },
    {
      input: {
        fullName: "Andi Baso Mappatoba",
        identityTypeId: ktp?.id ? Number(ktp.id) : null,
        identityNumber: "7371021503680003",
        phone: "081141000103",
        email: "andi.baso@contoh.id",
        address: "Jl. Sultan Hasanuddin No. 7, Somba Opu",
        ...region.sombaOpu,
        emergencyContacts: [
          { relationshipId: rel("Istri") ? Number(rel("Istri")) : null, name: "Andi Nurhidayah", phone: "081141000204", email: null, address: null, isPrimary: true },
        ],
      },
    },
    {
      input: {
        fullName: "Nurhayati Sari",
        identityTypeId: ktp?.id ? Number(ktp.id) : null,
        identityNumber: "7371035604800004",
        phone: "081141000104",
        email: "nurhayati.sari@contoh.id",
        address: "Perumahan Bumi Tamalanrea Permai Blok C5",
        ...region.tamalanrea,
        emergencyContacts: [
          { relationshipId: rel("Anak") ? Number(rel("Anak")) : null, name: "Fitriani Sari", phone: "081141000205", email: null, address: null, isPrimary: true },
        ],
      },
    },
    {
      input: {
        fullName: "Rahmat Hidayat",
        identityTypeId: ktp?.id ? Number(ktp.id) : null,
        identityNumber: "7371042007850005",
        phone: "081141000105",
        email: "rahmat.hidayat@contoh.id",
        address: "Jl. Letjen Hertasning Blok 9",
        ...region.biringkanaya,
        emergencyContacts: [
          { relationshipId: rel("Istri") ? Number(rel("Istri")) : null, name: "Indah Permata Sari", phone: "081141000206", email: null, address: null, isPrimary: true },
        ],
      },
    },
    {
      input: {
        fullName: "Dewi Kartika Sari",
        identityTypeId: ktp?.id ? Number(ktp.id) : null,
        identityNumber: "7371054109880006",
        phone: "081141000106",
        email: "dewi.kartika@contoh.id",
        address: "Jl. Jenderal Sudirman No. 21, Turikale",
        ...region.turikale,
        emergencyContacts: [
          { relationshipId: rel("Suami") ? Number(rel("Suami")) : null, name: "Ahmad Fauzan", phone: "081141000207", email: null, address: null, isPrimary: true },
        ],
      },
    },
    {
      input: {
        fullName: "Hasanuddin Latif",
        identityTypeId: ktp?.id ? Number(ktp.id) : null,
        identityNumber: "7371061210700007",
        phone: "081141000107",
        email: "hasanuddin.latif@contoh.id",
        address: "Jl. Rappocini Raya No. 88",
        ...region.rappocini,
        emergencyContacts: [
          { relationshipId: rel("Istri") ? Number(rel("Istri")) : null, name: "Rosmiati", phone: "081141000208", email: null, address: null, isPrimary: true },
        ],
      },
    },
    {
      input: {
        fullName: "Besse Tenriawaru",
        identityTypeId: ktp?.id ? Number(ktp.id) : null,
        identityNumber: "7371075809920008",
        phone: "081141000108",
        email: "besse.tenri@contoh.id",
        address: "Jl. Poros Malino Km. 5, Pallangga",
        ...region.pallangga,
        emergencyContacts: [
          { relationshipId: rel("Suami") ? Number(rel("Suami")) : null, name: "Daeng Ngitung", phone: "081141000209", email: null, address: null, isPrimary: true },
        ],
      },
    },
    {
      input: {
        fullName: "Yohanes Paulus Lumban",
        identityTypeId: ktp?.id ? Number(ktp.id) : null,
        identityNumber: "7371082511830009",
        phone: "081141000109",
        email: "yohanes.lumban@contoh.id",
        address: "Jl. Poros Maros No. 33, Mandai",
        ...region.mandai,
        emergencyContacts: [
          { relationshipId: rel("Istri") ? Number(rel("Istri")) : null, name: "Maria Simbolon", phone: "081141000210", email: null, address: null, isPrimary: true },
        ],
      },
    },
    {
      input: {
        fullName: "Made Wirawan Saputra",
        identityTypeId: ktp?.id ? Number(ktp.id) : null,
        identityNumber: "7371093012860010",
        phone: "081141000110",
        email: "made.wirawan@contoh.id",
        address: "Jl. Tamalanrea Raya No. 17",
        ...region.tamalanrea,
        emergencyContacts: [
          { relationshipId: rel("Istri") ? Number(rel("Istri")) : null, name: "Ni Luh Putu Ariani", phone: "081141000211", email: null, address: null, isPrimary: true },
        ],
      },
    },
    {
      input: {
        fullName: "Fatimah Az-Zahra",
        identityTypeId: ktp?.id ? Number(ktp.id) : null,
        identityNumber: "7371100703950011",
        phone: "081141000111",
        email: "fatimah.azzahra@contoh.id",
        address: "Jl. Boulevard Panakkukang No. 5",
        ...region.makassar,
        emergencyContacts: [
          { relationshipId: rel("Orang Tua") ? Number(rel("Orang Tua")) : null, name: "Sultan Alamsyah", phone: "081141000212", email: null, address: null, isPrimary: true },
        ],
      },
    },
    {
      input: {
        fullName: "Abdul Karim Wijaya",
        identityTypeId: ktp?.id ? Number(ktp.id) : null,
        identityNumber: "7371111911900012",
        phone: "081141000112",
        email: "abdul.karim@contoh.id",
        address: "Jl. Poros Bontomarannu No. 4",
        ...region.bontomarannu,
        emergencyContacts: [
          { relationshipId: rel("Saudara Kandung") ? Number(rel("Saudara Kandung")) : null, name: "Muhammad Rizal Wijaya", phone: "081141000213", email: null, address: null, isPrimary: true },
        ],
      },
    },
  ];

  const created: { id: string; code: string }[] = [];
  for (const def of defs) {
    const row = await sql.begin(async (tx) => createCustomer(tx, ctx.siteId, def.input, actorId));
    created.push(row);
  }
  return created;
}

interface PlotInfo {
  id: string;
  code: string;
  price: number;
  typeId: string;
  typeName: string;
}

async function plotByCode(siteId: string, code: string): Promise<PlotInfo> {
  const [row] = await sql<{ id: string; code: string; price: string; type_id: string; type_name: string }[]>`
    select p.id, p.code, pt.price::text as price, pt.id as type_id, pt.name as type_name
    from plots p join plot_types pt on pt.id = p.plot_type_id
    where p.site_id = ${siteId} and p.code = ${code} limit 1`;
  if (!row) throw new Error(`Kavling seed ${code} tidak ditemukan.`);
  return { id: row.id, code: row.code, price: Number(row.price), typeId: row.type_id, typeName: row.type_name };
}

async function invoicesOf(orderId: string) {
  return sql<
    { id: string; code: string; kind: string; installment_no: number | null; status: string; due_date: string; total_amount: string }[]
  >`
    select id, code, kind, installment_no, status, due_date::text as due_date, total_amount::text as total_amount
    from invoices where order_id = ${orderId}
    order by due_date, kind = 'down_payment' desc, installment_no nulls first`;
}

async function backdatePayment(ctx: SeedContext, paymentId: string, date: string, status: string) {
  const created = timestamp(date, "10:00:00", ctx.timezone);
  const confirmed = timestamp(date, "10:15:00", ctx.timezone);
  const rejected = timestamp(date, "11:00:00", ctx.timezone);
  await sql`
    update payments set
      paid_at = ${date}::date,
      created_at = ${created},
      confirmed_at = case when ${status} = 'confirmed' then ${confirmed} else confirmed_at end,
      rejected_at = case when ${status} = 'rejected' then ${rejected} else rejected_at end
    where id = ${paymentId}`;
}

async function backdateOrder(ctx: SeedContext, orderId: string, createdDate: string, paidDate?: string) {
  const created = timestamp(createdDate, "09:00:00", ctx.timezone);
  const done = timestamp(paidDate ?? createdDate, "10:20:00", ctx.timezone);
  await sql`
    update orders set
      created_at = ${created},
      completed_at = case when completed_at is null then null else ${done} end
    where id = ${orderId}`;
  await sql`
    update invoices set
      issued_at = ${created},
      paid_at = case when paid_at is null then null else ${done} end
    where order_id = ${orderId}`;
}

async function payInvoice(
  ctx: SeedContext,
  actor: Actor,
  invoiceId: string,
  amount: number,
  paymentMethodId: number,
  reference: string | null,
  seedKey: string,
) {
  return recordPayment({
    invoiceId,
    body: { amount, paymentMethodId, reference, notes: null },
    idempotencyKey: seedKey,
    actor,
  });
}

async function createDemoOrder(
  ctx: SeedContext,
  actor: Actor,
  input: {
    key: string;
    plotCode: string;
    customerIndex: number;
    scheme: "full" | "installment";
    adminFee?: number;
    downPayment?: number;
    tenor?: number;
    requestId?: string;
    notes?: string;
  },
): Promise<string> {
  const plot = await plotByCode(ctx.siteId, input.plotCode);
  const customer = ctx.customers[input.customerIndex];
  const body: Record<string, unknown> = {
    plotId: plot.id,
    customerId: customer.id,
    scheme: input.scheme,
    adminFee: input.adminFee ?? 0,
    notes: input.notes ?? null,
    requestId: input.requestId ?? null,
  };
  if (input.scheme === "installment") {
    body.downPayment = input.downPayment;
    body.tenor = input.tenor;
  }
  const result = await createOrder({ body, idempotencyKey: `seed:order:${input.key}`, actor });
  return result.orderId;
}

export async function runSeed(): Promise<void> {
  await seedReferenceData();
  const base = await seedSiteAndUsers();
  const types = await seedPlots(base.siteId);
  const site = await getActiveSite(sql, base.siteId);
  const ctx = {
    siteId: base.siteId,
    timezone: base.timezone,
    today: todayIn(site.timezone),
    users: base.users,
    types,
    customers: [] as { id: string; code: string }[],
  } satisfies SeedContext;

  // Data contoh (pelanggan, pesanan, pembayaran, pemakaman) default hanya untuk non-produksi.
  // Di produksi aktifkan eksplisit dengan SEED_DEMO_DATA=true bila memang diinginkan.
  const seedDemoData =
    process.env.SEED_DEMO_DATA === "true" ||
    (process.env.NODE_ENV !== "production" && process.env.SEED_DEMO_DATA !== "false");
  if (!seedDemoData) {
    console.log("Data master siap. Data contoh dilewati (produksi; set SEED_DEMO_DATA=true bila diperlukan).");
    return;
  }

  const [orderCount] = await sql<{ count: number }[]>`
    select count(*)::int as count from orders where site_id = ${ctx.siteId}`;
  if (orderCount.count > 0) {
    console.log("Data master sudah ada dan transaksi demo sudah pernah diisi. Seed dilewati (gunakan db:reset untuk mulai bersih).");
    return;
  }

  ctx.customers = await seedDemoCustomers(ctx, ctx.users.developer.id);
  console.log(`Pelanggan contoh dibuat: ${ctx.customers.length}`);

  const owner = ctx.users.owner;
  const manager = ctx.users.manager;
  const finance = ctx.users.finance;
  const [transferMethod] = await sql<{ id: string }[]>`select id from payment_methods where code = 'TRANSFER' limit 1`;
  const [cashMethod] = await sql<{ id: string }[]>`select id from payment_methods where code = 'CASH' limit 1`;
  const transferId = Number(transferMethod.id);
  const cashId = Number(cashMethod.id);
  const today = ctx.today;
  const year = today.slice(0, 4);

  // 1. Lunas + pemakaman (Medium, ASK-A-001), dibayar 43 hari lalu.
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "lunas-pemakaman",
      plotCode: "TPS-ASK-A-001",
      customerIndex: 0,
      scheme: "full",
      adminFee: 250_000,
      notes: "Termasuk pengurusan pemakaman dan papan nama.",
    });
    const [invoice] = await invoicesOf(orderId);
    const payment = await payInvoice(ctx, finance, invoice.id, Number(invoice.total_amount), transferId, "TRF-ASK-A-001", "seed:pay:lunas-pemakaman");
    const paidDate = addDays(today, -43);
    const createdDate = addDays(today, -45);
    await backdatePayment(ctx, payment.paymentId, paidDate, payment.status);
    await backdateOrder(ctx, orderId, createdDate, paidDate);
    const plot = await plotByCode(ctx.siteId, "TPS-ASK-A-001");
    await sql`
      insert into burials (plot_id, order_id, deceased_name, deceased_nik, birth_date, death_date, burial_date, notes, created_by)
      values (
        ${plot.id}, ${orderId}, 'Hj. Siti Maryam', '7371014501500001', '1950-03-12',
        ${addDays(today, -40)}::date, ${addDays(today, -38)}::date,
        'Dimakamkan di petak keluarga sesuai permintaan ahli waris.', ${manager.id}
      )`;
  }

  // 2. Riwayat lunas 4 bulan lalu (Large, CMP-B-011) untuk tren penerimaan.
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "lunas-cempaka",
      plotCode: "TPS-CMP-B-011",
      customerIndex: 6,
      scheme: "full",
      notes: "Pembelian kavling untuk kebutuhan masa depan keluarga.",
    });
    const [invoice] = await invoicesOf(orderId);
    const payment = await payInvoice(ctx, finance, invoice.id, Number(invoice.total_amount), transferId, "TRF-CMP-B-011", "seed:pay:lunas-cempaka");
    const paidDate = addMonthsClamped(today, -4);
    await backdatePayment(ctx, payment.paymentId, paidDate, payment.status);
    await backdateOrder(ctx, orderId, addDays(paidDate, -3), paidDate);
  }

  // 3. Riwayat lunas 3 bulan lalu (Medium, KNG-A-002).
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "lunas-kenanga",
      plotCode: "TPS-KNG-A-002",
      customerIndex: 7,
      scheme: "full",
      notes: "Kavling Medium untuk keluarga besar di klaster Kenanga.",
    });
    const [invoice] = await invoicesOf(orderId);
    const payment = await payInvoice(ctx, finance, invoice.id, Number(invoice.total_amount), cashId, null, "seed:pay:lunas-kenanga");
    const paidDate = addMonthsClamped(today, -3);
    await backdatePayment(ctx, payment.paymentId, paidDate, payment.status);
    await backdateOrder(ctx, orderId, addDays(paidDate, -2), paidDate);
  }

  // 4. Lunas bulan ini + pemakaman (Medium, AGR-A-003), dibayar 12 hari lalu.
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "lunas-anggrek",
      plotCode: "TPS-AGR-A-003",
      customerIndex: 8,
      scheme: "full",
      adminFee: 150_000,
      notes: "Pembayaran lunas melalui transfer bank.",
    });
    const [invoice] = await invoicesOf(orderId);
    const payment = await payInvoice(ctx, finance, invoice.id, Number(invoice.total_amount), transferId, "TRF-AGR-A-003", "seed:pay:lunas-anggrek");
    const paidDate = addDays(today, -12);
    await backdatePayment(ctx, payment.paymentId, paidDate, payment.status);
    await backdateOrder(ctx, orderId, addDays(today, -14), paidDate);
    const plot = await plotByCode(ctx.siteId, "TPS-AGR-A-003");
    await sql`
      insert into burials (plot_id, order_id, deceased_name, deceased_nik, birth_date, death_date, burial_date, notes, created_by)
      values (
        ${plot.id}, ${orderId}, 'Marthen Lumban', '7371081205580002', '1958-05-12',
        ${addDays(today, -10)}::date, ${addDays(today, -9)}::date,
        'Upacara dilaksanakan pagi hari.', ${manager.id}
      )`;
  }

  // 5. Riwayat lunas 5 bulan lalu (Medium, CMP-A-003).
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "lunas-cempaka-a3",
      plotCode: "TPS-CMP-A-003",
      customerIndex: 9,
      scheme: "full",
      notes: "Pembayaran tunai di kantor pemasaran.",
    });
    const [invoice] = await invoicesOf(orderId);
    const payment = await payInvoice(ctx, finance, invoice.id, Number(invoice.total_amount), cashId, null, "seed:pay:lunas-cempaka-a3");
    const paidDate = addMonthsClamped(today, -5);
    await backdatePayment(ctx, payment.paymentId, paidDate, payment.status);
    await backdateOrder(ctx, orderId, addDays(paidDate, -4), paidDate);
  }

  // 6. Lunas bulan ini (Large, AGR-B-011), dibayar 6 hari lalu.
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "lunas-anggrek-b11",
      plotCode: "TPS-AGR-B-011",
      customerIndex: 11,
      scheme: "full",
      notes: "Pelunasan penuh melalui transfer bank.",
    });
    const [invoice] = await invoicesOf(orderId);
    const payment = await payInvoice(ctx, finance, invoice.id, Number(invoice.total_amount), transferId, "TRF-AGR-B-011", "seed:pay:lunas-anggrek-b11");
    const paidDate = addDays(today, -6);
    await backdatePayment(ctx, payment.paymentId, paidDate, payment.status);
    await backdateOrder(ctx, orderId, addDays(today, -8), paidDate);
  }

  // 7. Lunas bulan ini (Large, KNG-B-012), dibayar 24 hari lalu.
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "lunas-kenanga-b12",
      plotCode: "TPS-KNG-B-012",
      customerIndex: 10,
      scheme: "full",
      notes: "Kavling Large untuk keluarga besar.",
    });
    const [invoice] = await invoicesOf(orderId);
    const payment = await payInvoice(ctx, finance, invoice.id, Number(invoice.total_amount), transferId, "TRF-KNG-B-012", "seed:pay:lunas-kenanga-b12");
    const paidDate = addDays(today, -24);
    await backdatePayment(ctx, payment.paymentId, paidDate, payment.status);
    await backdateOrder(ctx, orderId, addDays(today, -26), paidDate);
  }

  // 8. Cicilan aktif (Large, ASK-B-011): DP Rp 3.000.000 + 2 angsuran @Rp 500.000 sudah dibayar.
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "cicilan-aktif",
      plotCode: "TPS-ASK-B-011",
      customerIndex: 1,
      scheme: "installment",
      downPayment: 3_000_000,
      tenor: 12,
      notes: "Cicilan 12 bulan tanpa bunga.",
    });
    const invoices = await invoicesOf(orderId);
    const dp = invoices.find((invoice) => invoice.kind === "down_payment")!;
    const installments = invoices
      .filter((invoice) => invoice.kind === "installment")
      .sort((a, b) => (a.installment_no ?? 0) - (b.installment_no ?? 0));
    const createdAt = addDays(today, -20);
    const dpPayment = await payInvoice(ctx, finance, dp.id, Number(dp.total_amount), transferId, "TRF-ASK-B-011-DP", "seed:pay:cicilan-aktif-dp");
    await backdatePayment(ctx, dpPayment.paymentId, createdAt, dpPayment.status);
    for (const invoice of installments.slice(0, 2)) {
      const payment = await payInvoice(
        ctx,
        finance,
        invoice.id,
        Number(invoice.total_amount),
        transferId,
        `TRF-ASK-B-011-${invoice.installment_no}`,
        `seed:pay:cicilan-aktif-${invoice.installment_no}`,
      );
      await backdatePayment(ctx, payment.paymentId, addDays(today, invoice.installment_no === 1 ? -9 : -2), payment.status);
    }
    await backdateOrder(ctx, orderId, createdAt, addDays(today, -2));
  }

  // 9. Booking penuh belum dibayar (Medium, CMP-A-005).
  await createDemoOrder(ctx, owner, {
    key: "booking-penuh",
    plotCode: "TPS-CMP-A-005",
    customerIndex: 2,
    scheme: "full",
    notes: "Menunggu pelunasan sebelum jatuh tempo booking.",
  });

  // 10. Booking cicilan belum dibayar + pembayaran DP ditolak finance (Medium, KNG-A-006).
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "booking-cicilan",
      plotCode: "TPS-KNG-A-006",
      customerIndex: 3,
      scheme: "installment",
      downPayment: 1_000_000,
      tenor: 12,
      notes: "Calon pembeli masih menyesuaikan nominal DP.",
    });
    const invoices = await invoicesOf(orderId);
    const dp = invoices.find((invoice) => invoice.kind === "down_payment")!;
    const pending = await payInvoice(ctx, manager, dp.id, Number(dp.total_amount), transferId, "TRF-KNG-A-006-DP", "seed:pay:booking-cicilan-dp");
    await rejectPayment(pending.paymentId, "Nominal DP belum sesuai kesepakatan; mohon konfirmasi ulang ke calon pembeli.", finance);
  }

  // 11. Overdue (Large, AGR-B-012): DP + angsuran ke-1 dibayar, angsuran ke-2 dan ke-3 lewat jatuh tempo.
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "cicilan-overdue",
      plotCode: "TPS-AGR-B-012",
      customerIndex: 4,
      scheme: "installment",
      downPayment: 3_000_000,
      tenor: 6,
      notes: "Pembayaran angsuran ke-2 dan ke-3 belum diterima.",
    });
    const invoices = await invoicesOf(orderId);
    const dp = invoices.find((invoice) => invoice.kind === "down_payment")!;
    const installments = invoices
      .filter((invoice) => invoice.kind === "installment")
      .sort((a, b) => (a.installment_no ?? 0) - (b.installment_no ?? 0));

    const m4 = addMonthsClamped(today, -4);
    const dpPayment = await payInvoice(ctx, finance, dp.id, Number(dp.total_amount), transferId, "TRF-AGR-B-012-DP", "seed:pay:cicilan-overdue-dp");
    await backdatePayment(ctx, dpPayment.paymentId, m4, dpPayment.status);
    const first = installments[0];
    const firstPayment = await payInvoice(ctx, finance, first.id, Number(first.total_amount), transferId, "TRF-AGR-B-012-1", "seed:pay:cicilan-overdue-1");
    await backdatePayment(ctx, firstPayment.paymentId, addDays(m4, 4), firstPayment.status);

    // Geser seluruh jadwal 4 bulan ke belakang agar angsuran ke-2 dan ke-3 lewat jatuh tempo.
    await sql`update invoices set due_date = (due_date - interval '4 months')::date where order_id = ${orderId}`;
    await sql`update payment_agreements set order_date = (order_date - interval '4 months')::date, last_payment_date = (last_payment_date - interval '4 months')::date where order_id = ${orderId}`;
    await sql`
      update installment_schedules s
      set due_date = (s.due_date - interval '4 months')::date
      from payment_agreements a
      where s.agreement_id = a.id and a.order_id = ${orderId}`;
    await sql`
      update orders set created_at = ${timestamp(addDays(m4, -5), "09:00:00", ctx.timezone)}
      where id = ${orderId}`;
    await sql`
      update invoices set issued_at = ${timestamp(addDays(m4, -5), "09:00:00", ctx.timezone)}
      where order_id = ${orderId}`;
    await sql.begin(async (tx) => {
      const rows = await tx<{ id: string }[]>`select id from invoices where order_id = ${orderId} order by due_date`;
      for (const row of rows) await recomputeInvoice(tx, row.id, today);
      await recomputeOrder(tx, orderId, today);
    });
  }

  // 12-15. Permintaan publik: 2 baru, 1 contacted, 1 dikonversi lewat pesanan dengan pembayaran pending.
  const insertRequest = async (data: {
    name: string;
    phone: string;
    email: string | null;
    plotCode: string | null;
    message: string;
    status: "new" | "contacted";
    daysAgo?: number;
  }): Promise<{ id: string; code: string }> => {
    let plotId: string | null = null;
    if (data.plotCode) plotId = (await plotByCode(ctx.siteId, data.plotCode)).id;
    return sql.begin(async (tx) => {
      const code = await nextYearCode(tx, "request", year);
      const createdAt = timestamp(addDays(today, -(data.daysAgo ?? 0)), "08:30:00", ctx.timezone);
      const [row] = await tx<{ id: string }[]>`
        insert into booking_requests (site_id, code, name, phone, email, plot_id, message, status, created_at)
        values (${ctx.siteId}, ${code}, ${data.name}, ${data.phone}, ${data.email}, ${plotId}, ${data.message}, ${data.status}, ${createdAt})
        returning id`;
      const [plot] = plotId ? await tx<{ code: string }[]>`select code from plots where id = ${plotId}` : [undefined];
      await tx`
        insert into audit_logs (site_id, actor_id, actor_name, action, entity_type, entity_id, summary, metadata)
        values (${ctx.siteId}, null, 'Pengunjung', 'request.created_public', 'request', ${row.id},
                ${`Permintaan publik ${code} dari ${data.name}.`}, ${JSON.stringify({ code, plotCode: plot?.code ?? null })}::jsonb)`;
      return { id: row.id, code };
    });
  };

  await insertRequest({
    name: "Ibrahim Saleh",
    phone: "081242001001",
    email: "ibrahim.saleh@contoh.id",
    plotCode: "TPS-AGR-A-004",
    message: "Menanyakan ketersediaan kavling Medium untuk keluarga. Mohon dihubungi melalui WhatsApp.",
    status: "new",
    daysAgo: 1,
  });
  await insertRequest({
    name: "Christina Wulandari",
    phone: "081242001002",
    email: "christina.w@contoh.id",
    plotCode: null,
    message: "Ingin menjadwalkan survei lokasi pada hari Sabtu pagi.",
    status: "new",
  });
  await insertRequest({
    name: "Muhammad Fadli",
    phone: "081242001003",
    email: "muhammad.fadli@contoh.id",
    plotCode: "TPS-CMP-A-008",
    message: "Menanyakan kavling Medium di klaster Cempaka untuk keluarga kecil.",
    status: "contacted",
    daysAgo: 3,
  });
  const convertedRequest = await insertRequest({
    name: "Dewi Kartika Sari",
    phone: "081141000106",
    email: "dewi.kartika@contoh.id",
    plotCode: "TPS-AGR-A-007",
    message: "Sudah survei lokasi, ingin mengunci kavling Medium dan membayar penuh.",
    status: "new",
  });

  // 12. Proses pembayaran: pelunasan penuh Medium (AGR-A-007) hasil konversi permintaan, menunggu verifikasi finance.
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "pending-penuh",
      plotCode: "TPS-AGR-A-007",
      customerIndex: 5,
      scheme: "full",
      requestId: convertedRequest.id,
      notes: "Pembayaran penuh sudah disetor, menunggu verifikasi finance.",
    });
    const [invoice] = await invoicesOf(orderId);
    const pending = await payInvoice(ctx, manager, invoice.id, Number(invoice.total_amount), transferId, "TRF-AGR-A-007", "seed:pay:pending-penuh");
    await backdatePayment(ctx, pending.paymentId, today, pending.status);
  }

  // 13. Proses pembayaran: DP cicilan Large (ASK-B-013), menunggu verifikasi finance.
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "pending-dp-ask",
      plotCode: "TPS-ASK-B-013",
      customerIndex: 0,
      scheme: "installment",
      downPayment: 3_000_000,
      tenor: 12,
      notes: "Transfer DP sudah diterima, menunggu verifikasi finance.",
    });
    const dp = (await invoicesOf(orderId)).find((invoice) => invoice.kind === "down_payment")!;
    const pending = await payInvoice(ctx, manager, dp.id, Number(dp.total_amount), transferId, "TRF-ASK-B-013-DP", "seed:pay:pending-dp-ask");
    await backdatePayment(ctx, pending.paymentId, today, pending.status);
  }

  // 14. Proses pembayaran: pelunasan penuh Large (CMP-B-014), menunggu verifikasi finance.
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "pending-penuh-cmp",
      plotCode: "TPS-CMP-B-014",
      customerIndex: 9,
      scheme: "full",
      notes: "Pelunasan penuh disetor melalui transfer bank, menunggu verifikasi finance.",
    });
    const [invoice] = await invoicesOf(orderId);
    const pending = await payInvoice(ctx, manager, invoice.id, Number(invoice.total_amount), transferId, "TRF-CMP-B-014", "seed:pay:pending-penuh-cmp");
    await backdatePayment(ctx, pending.paymentId, today, pending.status);
  }

  // 15. Proses pembayaran: DP cicilan Large (KNG-B-015), menunggu verifikasi finance.
  {
    const orderId = await createDemoOrder(ctx, owner, {
      key: "pending-dp-kng",
      plotCode: "TPS-KNG-B-015",
      customerIndex: 10,
      scheme: "installment",
      downPayment: 3_000_000,
      tenor: 12,
      notes: "Transfer DP sudah diterima, menunggu verifikasi finance.",
    });
    const dp = (await invoicesOf(orderId)).find((invoice) => invoice.kind === "down_payment")!;
    const pending = await payInvoice(ctx, manager, dp.id, Number(dp.total_amount), transferId, "TRF-KNG-B-015-DP", "seed:pay:pending-dp-kng");
    await backdatePayment(ctx, pending.paymentId, today, pending.status);
  }

  // Kavling diblokir untuk perawatan dan penataan.
  const blockedPlots = [
    { code: "TPS-ASK-B-020", reason: "Perbaikan saluran drainase", days: 2 },
    { code: "TPS-CMP-B-020", reason: "Area dalam penataan lansekap", days: 5 },
    { code: "TPS-KNG-A-010", reason: "Perbaikan patok batas", days: 3 },
    { code: "TPS-AGR-A-006", reason: "Perbaikan saluran air", days: 4 },
  ];
  for (const blocked of blockedPlots) {
    await sql`
      update plots set status = 'blocked', block_reason = ${blocked.reason},
                        blocked_at = now() - (${blocked.days}::int * interval '1 day')
      where site_id = ${ctx.siteId} and code = ${blocked.code} and status = 'available'`;
  }

  await sql`
    insert into audit_logs (site_id, actor_id, actor_name, action, entity_type, entity_id, summary, metadata)
    values (${ctx.siteId}, ${ctx.users.developer.id}, ${ctx.users.developer.name}, 'system.seeded', 'system', null,
            'Data contoh Pusara diisi untuk lingkungan pengembangan.', '{"demo": true}'::jsonb)`;
}

async function printSummary(): Promise<void> {
  const [site] = await sql<{ id: string; name: string }[]>`select id, name from sites where code = ${SITE_CODE} limit 1`;
  if (!site) return;
  const [plots] = await sql<
    { total: number; available: number; reserved: number; payment: number; paid: number; blocked: number }[]
  >`
    select count(*)::int as total,
           count(*) filter (where p.status = 'available')::int as available,
           count(*) filter (where p.status = 'reserved' and not exists (
             select 1 from orders o
             join invoices i on i.order_id = o.id
             join payments pay on pay.invoice_id = i.id
             where o.plot_id = p.id and o.status in ('booking', 'active', 'completed')
               and i.status <> 'void' and pay.status = 'pending'
           ))::int as reserved,
           count(*) filter (where p.status = 'reserved' and exists (
             select 1 from orders o
             join invoices i on i.order_id = o.id
             join payments pay on pay.invoice_id = i.id
             where o.plot_id = p.id and o.status in ('booking', 'active', 'completed')
               and i.status <> 'void' and pay.status = 'pending'
           ))::int as payment,
           count(*) filter (where p.status = 'sold')::int as paid,
           count(*) filter (where p.status = 'blocked')::int as blocked
    from plots p where p.site_id = ${site.id}`;
  const [orders] = await sql<{ total: number }[]>`select count(*)::int as total from orders where site_id = ${site.id}`;
  const [requests] = await sql<{ total: number }[]>`select count(*)::int as total from booking_requests where site_id = ${site.id}`;
  const [customers] = await sql<{ total: number }[]>`select count(*)::int as total from customers where site_id = ${site.id}`;
  console.log(`Seed selesai untuk ${site.name}.`);
  console.log(
    `  Kavling : ${plots.total} (tersedia ${plots.available}, dipesan ${plots.reserved}, proses pembayaran ${plots.payment}, lunas ${plots.paid}, diblokir ${plots.blocked})`,
  );
  console.log(`  Pesanan : ${orders.total} | Permintaan: ${requests.total} | Pelanggan: ${customers.total}`);
  // Password akun tidak dicetak ke log; kredensial awal terdokumentasi di AGENTS.md.
  console.log("  Akun:");
  console.log("    developer  nuxtcraft@gmail.com");
  console.log("    owner      pemilik@pusarasejahtera.id");
  console.log("    manager    manajer@pusarasejahtera.id");
  console.log("    finance    keuangan@pusarasejahtera.id");
}

if (import.meta.main) {
  try {
    const applied = await runMigrations();
    if (applied.length > 0) console.log(`Migrasi diterapkan: ${applied.join(", ")}`);
    await runSeed();
    await printSummary();
    await invalidateCaches();
  } catch (error) {
    console.error("Seed gagal:", error);
    process.exitCode = 1;
  } finally {
    await Promise.allSettled([closeDb(), closeRedis()]);
  }
  process.exit(process.exitCode ?? 0);
}

// Pastikan helper tipe tetap terpakai oleh editor/typecheck.
export type { Tx };

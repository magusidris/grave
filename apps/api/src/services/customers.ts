import type { Queryable, Tx } from "../db/client";
import { nextCustomerCode } from "../lib/codes";
import { unprocessable } from "../lib/errors";
import { asBody, Checker, has, type Body } from "../lib/validate";

export interface EmergencyContactInput {
  relationshipId: number | null;
  name: string;
  phone: string;
  email: string | null;
  address: string | null;
  isPrimary: boolean;
}

export interface CustomerInput {
  fullName?: string;
  degreeId?: number | null;
  identityTypeId?: number | null;
  identityNumber?: string | null;
  phone?: string;
  email?: string | null;
  address?: string | null;
  provinceId?: number | null;
  cityId?: number | null;
  districtId?: number | null;
  notes?: string | null;
  emergencyContacts?: EmergencyContactInput[];
}

const PHONE_RE = /^[0-9+()\-\s]{6,30}$/;
const PHONE_MESSAGE = "Nomor telepon 6–30 karakter, hanya angka, spasi, +, -, atau tanda kurung.";

function parseContacts(raw: unknown, prefix: string): EmergencyContactInput[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw unprocessable("VALIDATION_ERROR", "Periksa kembali isian Anda.", [
      { path: `${prefix}emergency_contacts`, message: "Kontak darurat harus berupa daftar." },
    ]);
  }
  if (raw.length > 10) {
    throw unprocessable("VALIDATION_ERROR", "Periksa kembali isian Anda.", [
      { path: `${prefix}emergency_contacts`, message: "Maksimal 10 kontak darurat." },
    ]);
  }
  const contacts: EmergencyContactInput[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = asBody(raw[i]);
    const c = new Checker(`${prefix}emergency_contacts.${i}.`);
    const name = c.string(item, "name", "Nama kontak darurat", { required: true, min: 2, max: 120 });
    const phone = c.string(item, "phone", "Telepon kontak darurat", {
      required: true,
      pattern: PHONE_RE,
      patternMessage: PHONE_MESSAGE,
    });
    const relationshipId = c.optionalInt(item, "relationshipId", "Hubungan", { min: 1 });
    const email = c.email(item, "email", "Email kontak darurat");
    const address = c.optionalString(item, "address", "Alamat kontak darurat", 300);
    const isPrimary = c.bool(item, "isPrimary", "Kontak utama") ?? false;
    if (!c.ok) c.fail();
    contacts.push({
      relationshipId: relationshipId ?? null,
      name: name!,
      phone: phone!,
      email: email ?? null,
      address: address ?? null,
      isPrimary,
    });
  }
  let primarySeen = false;
  for (const contact of contacts) {
    if (contact.isPrimary) {
      if (primarySeen) contact.isPrimary = false;
      primarySeen = true;
    }
  }
  if (!primarySeen && contacts.length > 0) contacts[0].isPrimary = true;
  return contacts;
}

export function parseCustomerInput(raw: unknown, opts: { partial?: boolean; prefix?: string } = {}): CustomerInput {
  const body = asBody(raw);
  const prefix = opts.prefix ?? "";
  const partial = Boolean(opts.partial);
  const c = new Checker(prefix);

  const fullName = c.string(body, "fullName", "Nama lengkap", {
    required: !partial,
    min: 2,
    max: 160,
  });
  const phone = c.string(body, "phone", "Nomor telepon", {
    required: !partial,
    pattern: PHONE_RE,
    patternMessage: PHONE_MESSAGE,
  });
  const degreeId = c.optionalInt(body, "degreeId", "Gelar", { min: 1 });
  const identityTypeId = c.optionalInt(body, "identityTypeId", "Jenis identitas", { min: 1 });
  const identityNumber = c.optionalString(body, "identityNumber", "Nomor identitas", 40);
  const email = c.email(body, "email", "Email");
  const address = c.optionalString(body, "address", "Alamat", 500);
  const provinceId = c.optionalInt(body, "provinceId", "Provinsi", { min: 1 });
  const cityId = c.optionalInt(body, "cityId", "Kota/kabupaten", { min: 1 });
  const districtId = c.optionalInt(body, "districtId", "Kecamatan", { min: 1 });
  const notes = c.optionalString(body, "notes", "Catatan", 1000);
  const contacts = parseContacts(body.emergencyContacts, prefix);

  if (identityNumber && identityTypeId === null) {
    c.add("identityTypeId", "Pilih jenis identitas bila nomor identitas diisi.", "wajib");
  }
  if (!c.ok) c.fail();

  const out: CustomerInput = {};
  if (fullName !== undefined) out.fullName = fullName;
  if (has(body, "degreeId")) out.degreeId = degreeId ?? null;
  if (has(body, "identityTypeId")) out.identityTypeId = identityTypeId ?? null;
  if (identityNumber !== undefined) out.identityNumber = identityNumber;
  if (phone !== undefined) out.phone = phone;
  if (has(body, "email")) out.email = email ?? null;
  if (has(body, "address")) out.address = address ?? null;
  if (has(body, "provinceId")) out.provinceId = provinceId ?? null;
  if (has(body, "cityId")) out.cityId = cityId ?? null;
  if (has(body, "districtId")) out.districtId = districtId ?? null;
  if (has(body, "notes")) out.notes = notes ?? null;
  if (contacts !== undefined) out.emergencyContacts = contacts;
  return out;
}

/** Pastikan wilayah saling konsisten (kecamatan → kota → provinsi). */
export async function assertRegionHierarchy(
  db: Queryable,
  region: { provinceId: number | null; cityId: number | null; districtId: number | null },
): Promise<void> {
  let { provinceId, cityId, districtId } = region;
  if (districtId !== null) {
    const [district] = await db<{ city_id: number; province_id: number }[]>`
      select d.city_id, c.province_id from districts d join cities c on c.id = d.city_id where d.id = ${districtId} limit 1`;
    if (!district) {
      throw unprocessable("VALIDATION_ERROR", "Kecamatan tidak ditemukan di data referensi.", [
        { path: "districtId", message: "Kecamatan tidak ditemukan." },
      ]);
    }
    if (cityId !== null && cityId !== district.city_id) {
      throw unprocessable("VALIDATION_ERROR", "Kota tidak sesuai dengan kecamatan yang dipilih.", [
        { path: "cityId", message: "Kota tidak sesuai dengan kecamatan." },
      ]);
    }
    if (provinceId !== null && provinceId !== district.province_id) {
      throw unprocessable("VALIDATION_ERROR", "Provinsi tidak sesuai dengan kecamatan yang dipilih.", [
        { path: "provinceId", message: "Provinsi tidak sesuai dengan kecamatan." },
      ]);
    }
    cityId = district.city_id;
    provinceId = district.province_id;
  } else if (cityId !== null) {
    const [city] = await db<{ province_id: number }[]>`select province_id from cities where id = ${cityId} limit 1`;
    if (!city) {
      throw unprocessable("VALIDATION_ERROR", "Kota/kabupaten tidak ditemukan di data referensi.", [
        { path: "cityId", message: "Kota/kabupaten tidak ditemukan." },
      ]);
    }
    if (provinceId !== null && provinceId !== city.province_id) {
      throw unprocessable("VALIDATION_ERROR", "Provinsi tidak sesuai dengan kota yang dipilih.", [
        { path: "provinceId", message: "Provinsi tidak sesuai dengan kota." },
      ]);
    }
  } else if (provinceId !== null) {
    const [province] = await db<{ id: number }[]>`select id from provinces where id = ${provinceId} limit 1`;
    if (!province) {
      throw unprocessable("VALIDATION_ERROR", "Provinsi tidak ditemukan di data referensi.", [
        { path: "provinceId", message: "Provinsi tidak ditemukan." },
      ]);
    }
  }
}

async function insertContacts(tx: Tx, customerId: string, contacts: EmergencyContactInput[]): Promise<void> {
  for (const contact of contacts) {
    await tx`
      insert into emergency_contacts (customer_id, relationship_id, name, phone, email, address, is_primary)
      values (${customerId}, ${contact.relationshipId}, ${contact.name}, ${contact.phone}, ${contact.email},
              ${contact.address}, ${contact.isPrimary})`;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "23505");
}

export async function createCustomer(
  tx: Tx,
  siteId: string,
  input: CustomerInput,
  actorId: string | null,
): Promise<{ id: string; code: string }> {
  const identityNumber = input.identityNumber ?? null;
  const code = await nextCustomerCode(tx);
  let row: { id: string; code: string } | undefined;
  try {
    [row] = await tx<{ id: string; code: string }[]>`
      insert into customers (site_id, code, full_name, degree_id, identity_type_id, identity_number, phone, email,
                             address, province_id, city_id, district_id, notes, created_by)
      values (${siteId}, ${code}, ${input.fullName!}, ${input.degreeId ?? null}, ${input.identityTypeId ?? null},
              ${identityNumber}, ${input.phone!}, ${input.email ?? null}, ${input.address ?? null},
              ${input.provinceId ?? null}, ${input.cityId ?? null}, ${input.districtId ?? null},
              ${input.notes ?? null}, ${actorId})
      returning id, code`;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw unprocessable("DUPLICATE_IDENTITY", "Nomor identitas sudah terdaftar pada pelanggan lain.", [
        { path: "identityNumber", message: "Nomor identitas sudah dipakai pelanggan lain." },
      ]);
    }
    throw error;
  }
  if (input.emergencyContacts && input.emergencyContacts.length > 0) {
    await insertContacts(tx, row.id, input.emergencyContacts);
  }
  return row;
}

export async function updateCustomer(
  tx: Tx,
  customerId: string,
  input: CustomerInput,
): Promise<void> {
  const sets: string[] = [];
  // Query dibangun sebagai parameter binding lewat tx(array) agar tetap aman.
  const updates: Record<string, unknown> = {};
  const map: Record<string, string> = {
    fullName: "full_name",
    degreeId: "degree_id",
    identityTypeId: "identity_type_id",
    identityNumber: "identity_number",
    phone: "phone",
    email: "email",
    address: "address",
    provinceId: "province_id",
    cityId: "city_id",
    districtId: "district_id",
    notes: "notes",
  };
  for (const [key, column] of Object.entries(map)) {
    if (has(input as Body, key)) {
      sets.push(`${column} = $${sets.length + 1}`);
      updates[key] = (input as Record<string, unknown>)[key];
    }
  }
  if (sets.length > 0) {
    const values = sets.map((entry) => {
      const key = entry.split(" = ")[0];
      const camel = Object.entries(map).find(([, column]) => column === key)![0];
      return updates[camel] ?? null;
    });
    try {
      await tx.unsafe(`update customers set ${sets.join(", ")} where id = $${sets.length + 1}`, [...values, customerId]);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw unprocessable("DUPLICATE_IDENTITY", "Nomor identitas sudah terdaftar pada pelanggan lain.", [
          { path: "identityNumber", message: "Nomor identitas sudah dipakai pelanggan lain." },
        ]);
      }
      throw error;
    }
  }
  if (input.emergencyContacts !== undefined) {
    await tx`delete from emergency_contacts where customer_id = ${customerId}`;
    await insertContacts(tx, customerId, input.emergencyContacts);
  }
}

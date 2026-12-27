export interface EmergencyContactValue {
  relationshipId: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  isPrimary: boolean;
}

export interface CustomerFormValue {
  fullName: string;
  degreeId: string;
  identityTypeId: string;
  identityNumber: string;
  phone: string;
  email: string;
  address: string;
  provinceId: string;
  cityId: string;
  districtId: string;
  notes: string;
  emergencyContacts: EmergencyContactValue[];
}

export const PHONE_RE = /^[0-9+()\-\s]{6,30}$/;
export const PHONE_MESSAGE = "Nomor telepon 6–30 karakter, hanya angka, spasi, +, -, atau tanda kurung.";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function emptyContact(isPrimary = false): EmergencyContactValue {
  return { relationshipId: "", name: "", phone: "", email: "", address: "", isPrimary };
}

export function emptyCustomerValue(): CustomerFormValue {
  return {
    fullName: "",
    degreeId: "",
    identityTypeId: "",
    identityNumber: "",
    phone: "",
    email: "",
    address: "",
    provinceId: "",
    cityId: "",
    districtId: "",
    notes: "",
    emergencyContacts: [],
  };
}

function intOrNull(value: string): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function textOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** Ubah state form menjadi payload API customers. */
export function customerPayload(value: CustomerFormValue, options: { includeContacts?: boolean } = {}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    fullName: value.fullName.trim(),
    degreeId: intOrNull(value.degreeId),
    identityTypeId: intOrNull(value.identityTypeId),
    identityNumber: textOrNull(value.identityNumber),
    phone: value.phone.trim(),
    email: textOrNull(value.email),
    address: textOrNull(value.address),
    provinceId: intOrNull(value.provinceId),
    cityId: intOrNull(value.cityId),
    districtId: intOrNull(value.districtId),
    notes: textOrNull(value.notes),
  };
  if (options.includeContacts !== false) {
    payload.emergencyContacts = value.emergencyContacts.map((contact) => ({
      relationshipId: intOrNull(contact.relationshipId),
      name: contact.name.trim(),
      phone: contact.phone.trim(),
      email: textOrNull(contact.email),
      address: textOrNull(contact.address),
      isPrimary: contact.isPrimary,
    }));
  }
  return payload;
}

/** Validasi sisi klien; kunci error mengikuti path API dengan prefix opsional. */
export function validateCustomerValue(value: CustomerFormValue, prefix = ""): Record<string, string> {
  const errors: Record<string, string> = {};
  const key = (name: string) => `${prefix}${name}`;

  if (value.fullName.trim().length < 2) errors[key("fullName")] = "Nama lengkap minimal 2 karakter.";
  if (!PHONE_RE.test(value.phone.trim())) errors[key("phone")] = PHONE_MESSAGE;
  if (value.email.trim() && !EMAIL_RE.test(value.email.trim())) errors[key("email")] = "Format email tidak valid.";
  if (value.identityNumber.trim() && !value.identityTypeId) {
    errors[key("identityTypeId")] = "Pilih jenis identitas bila nomor identitas diisi.";
  }
  if (value.identityNumber.trim().length > 40) errors[key("identityNumber")] = "Nomor identitas maksimal 40 karakter.";
  if (value.address.trim().length > 500) errors[key("address")] = "Alamat maksimal 500 karakter.";
  if (value.notes.trim().length > 1000) errors[key("notes")] = "Catatan maksimal 1000 karakter.";

  value.emergencyContacts.forEach((contact, index) => {
    const base = `${key("emergency_contacts")}.${index}`;
    if (contact.name.trim().length < 2) errors[`${base}.name`] = "Nama kontak darurat minimal 2 karakter.";
    if (!PHONE_RE.test(contact.phone.trim())) errors[`${base}.phone`] = PHONE_MESSAGE;
    if (contact.email.trim() && !EMAIL_RE.test(contact.email.trim())) errors[`${base}.email`] = "Format email tidak valid.";
  });
  return errors;
}

/** Isi state form dari detail pelanggan API. */
export function customerValueFromDetail(input: {
  customer: {
    fullName: string;
    degreeId: number | null;
    identityTypeId: number | null;
    identityNumber: string | null;
    phone: string;
    email: string | null;
    address: string | null;
    provinceId: number | null;
    cityId: number | null;
    districtId: number | null;
    notes: string | null;
  };
  emergencyContacts: {
    relationshipId: number | null;
    name: string;
    phone: string;
    email: string | null;
    address: string | null;
    isPrimary: boolean;
  }[];
}): CustomerFormValue {
  const c = input.customer;
  const str = (value: number | string | null) => (value === null || value === undefined ? "" : String(value));
  return {
    fullName: c.fullName,
    degreeId: str(c.degreeId),
    identityTypeId: str(c.identityTypeId),
    identityNumber: c.identityNumber ?? "",
    phone: c.phone,
    email: c.email ?? "",
    address: c.address ?? "",
    provinceId: str(c.provinceId),
    cityId: str(c.cityId),
    districtId: str(c.districtId),
    notes: c.notes ?? "",
    emergencyContacts: input.emergencyContacts.map((contact) => ({
      relationshipId: str(contact.relationshipId),
      name: contact.name,
      phone: contact.phone,
      email: contact.email ?? "",
      address: contact.address ?? "",
      isPrimary: contact.isPrimary,
    })),
  };
}

/** Pastikan hanya satu kontak utama; bila tidak ada, kontak pertama menjadi utama. */
export function normalizePrimaryContact(contacts: EmergencyContactValue[], preferredIndex: number | null = null): void {
  if (contacts.length === 0) return;
  if (preferredIndex !== null) {
    contacts.forEach((contact, index) => {
      contact.isPrimary = index === preferredIndex;
    });
    return;
  }
  let seen = false;
  for (const contact of contacts) {
    if (contact.isPrimary) {
      if (seen) contact.isPrimary = false;
      seen = true;
    }
  }
  if (!seen) contacts[0].isPrimary = true;
}

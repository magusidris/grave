<script lang="ts">
  import Icon from "$lib/components/Icon.svelte";
  import type { ReferenceData } from "$lib/types";
  import { emptyContact, normalizePrimaryContact, type CustomerFormValue } from "$lib/customer-form";

  let {
    value = $bindable(),
    errors = {},
    reference,
    errorPrefix = "",
    heading = "Data pelanggan",
    contactHint = "Kontak darurat dihubungi bila diperlukan. Kontak pertama otomatis menjadi kontak utama.",
  }: {
    value: CustomerFormValue;
    errors?: Record<string, string | undefined>;
    reference: ReferenceData;
    errorPrefix?: string;
    heading?: string;
    contactHint?: string;
  } = $props();

  let err = (name: string) => errors[`${errorPrefix}${name}`];

  let cities = $derived(reference.cities.filter((city) => String(city.province_id) === value.provinceId));
  let districts = $derived(reference.districts.filter((district) => String(district.city_id) === value.cityId));

  function onProvinceChange(event: Event) {
    value.provinceId = (event.currentTarget as HTMLSelectElement).value;
    value.cityId = "";
    value.districtId = "";
  }

  function onCityChange(event: Event) {
    value.cityId = (event.currentTarget as HTMLSelectElement).value;
    value.districtId = "";
  }

  function addContact() {
    value.emergencyContacts = [...value.emergencyContacts, emptyContact(value.emergencyContacts.length === 0)];
  }

  function removeContact(index: number) {
    value.emergencyContacts = value.emergencyContacts.filter((_, i) => i !== index);
    normalizePrimaryContact(value.emergencyContacts);
  }

  function setPrimary(index: number) {
    normalizePrimaryContact(value.emergencyContacts, index);
  }
</script>

<section class="space-y-5">
  <div class="flex flex-wrap items-baseline justify-between gap-2">
    <h2 class="font-display text-xl font-semibold text-ink">{heading}</h2>
    <p class="text-xs text-muted">Tanda <span class="font-bold text-clay">*</span> wajib diisi</p>
  </div>

  <div class="grid gap-x-4 gap-y-5 sm:grid-cols-12">
    <div class="sm:col-span-8">
      <label class="label" for="cust-fullName">Nama lengkap <span class="text-clay">*</span></label>
      <input
        id="cust-fullName"
        class="input {err('fullName') ? 'input-invalid' : ''}"
        type="text"
        autocomplete="off"
        maxlength="160"
        placeholder="Contoh: Andi Rahmat Saleh"
        bind:value={value.fullName}
      />
      {#if err("fullName")}<p class="field-error">{err("fullName")}</p>{/if}
    </div>
    <div class="sm:col-span-4">
      <label class="label" for="cust-degree">Gelar</label>
      <select id="cust-degree" class="select" bind:value={value.degreeId}>
        <option value="">— Tanpa gelar —</option>
        {#each reference.degrees as degree (degree.id)}
          <option value={String(degree.id)}>{degree.name}</option>
        {/each}
      </select>
    </div>

    <div class="sm:col-span-4">
      <label class="label" for="cust-identityType">Jenis identitas</label>
      <select id="cust-identityType" class="select {err('identityTypeId') ? 'input-invalid' : ''}" bind:value={value.identityTypeId}>
        <option value="">— Pilih —</option>
        {#each reference.identityTypes as item (item.id)}
          <option value={String(item.id)}>{item.name}</option>
        {/each}
      </select>
      {#if err("identityTypeId")}<p class="field-error">{err("identityTypeId")}</p>{/if}
    </div>
    <div class="sm:col-span-8">
      <label class="label" for="cust-identityNumber">Nomor identitas</label>
      <input
        id="cust-identityNumber"
        class="input {err('identityNumber') ? 'input-invalid' : ''}"
        type="text"
        autocomplete="off"
        maxlength="40"
        placeholder="NIK / nomor KK / paspor"
        bind:value={value.identityNumber}
      />
      {#if err("identityNumber")}<p class="field-error">{err("identityNumber")}</p>{/if}
    </div>

    <div class="sm:col-span-6">
      <label class="label" for="cust-phone">Nomor telepon <span class="text-clay">*</span></label>
      <input
        id="cust-phone"
        class="input {err('phone') ? 'input-invalid' : ''}"
        type="tel"
        inputmode="tel"
        autocomplete="off"
        maxlength="30"
        placeholder="08xx xxxx xxxx"
        bind:value={value.phone}
      />
      {#if err("phone")}<p class="field-error">{err("phone")}</p>{/if}
    </div>
    <div class="sm:col-span-6">
      <label class="label" for="cust-email">Email</label>
      <input
        id="cust-email"
        class="input {err('email') ? 'input-invalid' : ''}"
        type="email"
        autocomplete="off"
        maxlength="190"
        placeholder="nama@contoh.id"
        bind:value={value.email}
      />
      {#if err("email")}<p class="field-error">{err("email")}</p>{/if}
    </div>

    <div class="sm:col-span-12">
      <label class="label" for="cust-address">Alamat</label>
      <textarea
        id="cust-address"
        class="textarea {err('address') ? 'input-invalid' : ''}"
        rows="2"
        maxlength="500"
        placeholder="Jalan, nomor rumah, RT/RW, kelurahan"
        bind:value={value.address}
      ></textarea>
      {#if err("address")}<p class="field-error">{err("address")}</p>{/if}
    </div>

    <div class="sm:col-span-4">
      <label class="label" for="cust-province">Provinsi</label>
      <select id="cust-province" class="select" value={value.provinceId} onchange={onProvinceChange}>
        <option value="">— Pilih —</option>
        {#each reference.provinces as province (province.id)}
          <option value={String(province.id)}>{province.name}</option>
        {/each}
      </select>
    </div>
    <div class="sm:col-span-4">
      <label class="label" for="cust-city">Kota / kabupaten</label>
      <select id="cust-city" class="select" value={value.cityId} onchange={onCityChange} disabled={!value.provinceId}>
        <option value="">— Pilih —</option>
        {#each cities as city (city.id)}
          <option value={String(city.id)}>{city.name}</option>
        {/each}
      </select>
    </div>
    <div class="sm:col-span-4">
      <label class="label" for="cust-district">Kecamatan</label>
      <select id="cust-district" class="select" bind:value={value.districtId} disabled={!value.cityId}>
        <option value="">— Pilih —</option>
        {#each districts as district (district.id)}
          <option value={String(district.id)}>{district.name}</option>
        {/each}
      </select>
    </div>

    <div class="sm:col-span-12">
      <label class="label" for="cust-notes">Catatan</label>
      <textarea
        id="cust-notes"
        class="textarea {err('notes') ? 'input-invalid' : ''}"
        rows="2"
        maxlength="1000"
        placeholder="Catatan internal tentang pelanggan (opsional)"
        bind:value={value.notes}
      ></textarea>
      {#if err("notes")}<p class="field-error">{err("notes")}</p>{/if}
    </div>
  </div>

  <div class="border-t border-line pt-5">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 class="font-display text-lg font-semibold text-ink">Kontak darurat</h3>
        <p class="mt-1 max-w-xl text-xs leading-relaxed text-muted">{contactHint}</p>
      </div>
      <button
        type="button"
        class="btn btn-secondary btn-sm"
        onclick={addContact}
        disabled={value.emergencyContacts.length >= 10}
      >
        <Icon name="plus" size={15} /> Tambah kontak
      </button>
    </div>

    {#if value.emergencyContacts.length === 0}
      <p class="mt-4 rounded-lg border border-dashed border-line bg-ivory/60 px-4 py-4 text-sm text-muted">
        Belum ada kontak darurat. Bagian ini opsional, tetapi membantu petugas menghubungi keluarga bila diperlukan.
      </p>
    {:else}
      <div class="mt-4 space-y-3">
        {#each value.emergencyContacts as contact, index (index)}
          <div class="rounded-xl border border-line bg-ivory/50 p-4">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <label class="inline-flex min-h-9 cursor-pointer items-center gap-2 text-sm font-semibold text-ink">
                <input
                  type="radio"
                  name="primary-contact"
                  class="size-4 accent-forest"
                  checked={contact.isPrimary}
                  onchange={() => setPrimary(index)}
                />
                Kontak utama
              </label>
              <button
                type="button"
                class="btn btn-ghost btn-sm min-h-9 text-clay hover:bg-clay-soft"
                onclick={() => removeContact(index)}
              >
                <Icon name="trash" size={15} /> Hapus
              </button>
            </div>
            <div class="grid gap-x-4 gap-y-4 sm:grid-cols-12">
              <div class="sm:col-span-5">
                <label class="label" for="contact-name-{index}">Nama <span class="text-clay">*</span></label>
                <input
                  id="contact-name-{index}"
                  class="input {err(`emergency_contacts.${index}.name`) ? 'input-invalid' : ''}"
                  type="text"
                  maxlength="120"
                  bind:value={contact.name}
                />
                {#if err(`emergency_contacts.${index}.name`)}<p class="field-error">{err(`emergency_contacts.${index}.name`)}</p>{/if}
              </div>
              <div class="sm:col-span-4">
                <label class="label" for="contact-phone-{index}">Telepon <span class="text-clay">*</span></label>
                <input
                  id="contact-phone-{index}"
                  class="input {err(`emergency_contacts.${index}.phone`) ? 'input-invalid' : ''}"
                  type="tel"
                  inputmode="tel"
                  maxlength="30"
                  bind:value={contact.phone}
                />
                {#if err(`emergency_contacts.${index}.phone`)}<p class="field-error">{err(`emergency_contacts.${index}.phone`)}</p>{/if}
              </div>
              <div class="sm:col-span-3">
                <label class="label" for="contact-rel-{index}">Hubungan</label>
                <select id="contact-rel-{index}" class="select" bind:value={contact.relationshipId}>
                  <option value="">— Pilih —</option>
                  {#each reference.relationships as relationship (relationship.id)}
                    <option value={String(relationship.id)}>{relationship.name}</option>
                  {/each}
                </select>
              </div>
              <div class="sm:col-span-6">
                <label class="label" for="contact-email-{index}">Email</label>
                <input
                  id="contact-email-{index}"
                  class="input {err(`emergency_contacts.${index}.email`) ? 'input-invalid' : ''}"
                  type="email"
                  maxlength="190"
                  bind:value={contact.email}
                />
                {#if err(`emergency_contacts.${index}.email`)}<p class="field-error">{err(`emergency_contacts.${index}.email`)}</p>{/if}
              </div>
              <div class="sm:col-span-6">
                <label class="label" for="contact-address-{index}">Alamat</label>
                <input id="contact-address-{index}" class="input" type="text" maxlength="300" bind:value={contact.address} />
              </div>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</section>

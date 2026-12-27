<script lang="ts">
  import { invalidateAll } from "$app/navigation";
  import { api, ApiError, errorMessage } from "$lib/api";
  import Icon from "$lib/components/Icon.svelte";
  import Modal from "$lib/components/Modal.svelte";
  import { toastSuccess } from "$lib/toast.svelte";
  import type { ReferenceData, SiteBank, SitePayload } from "$lib/types";

  let {
    site,
    banks: initialBanks,
    reference,
    canEdit,
  }: {
    site: SitePayload["site"];
    banks: SiteBank[];
    reference: ReferenceData;
    canEdit: boolean;
  } = $props();

  const KNOWN_ZONES = [
    { value: "Asia/Jakarta", label: "WIB — Asia/Jakarta" },
    { value: "Asia/Makassar", label: "WITA — Asia/Makassar" },
    { value: "Asia/Jayapura", label: "WIT — Asia/Jayapura" },
    { value: "Asia/Pontianak", label: "WIB — Asia/Pontianak" },
  ];

  /* ---------- Profil lokasi ---------- */
  let profile = $state({
    name: site.name,
    address: site.address,
    phone: site.phone ?? "",
    email: site.email ?? "",
    website: site.website ?? "",
    description: site.description ?? "",
    timezone: site.timezone,
  });
  let saved = $state({ ...profile });
  let errors = $state<Record<string, string | undefined>>({});
  let formError = $state("");
  let saving = $state(false);

  let zoneOptions = $derived(
    KNOWN_ZONES.some((zone) => zone.value === saved.timezone) ? KNOWN_ZONES : [{ value: saved.timezone, label: saved.timezone }, ...KNOWN_ZONES],
  );
  let dirty = $derived(
    profile.name !== saved.name ||
      profile.address !== saved.address ||
      profile.phone !== saved.phone ||
      profile.email !== saved.email ||
      profile.website !== saved.website ||
      profile.description !== saved.description ||
      profile.timezone !== saved.timezone,
  );

  function clearError(key: string) {
    if (errors[key]) errors = { ...errors, [key]: undefined };
  }

  async function saveProfile(event: SubmitEvent) {
    event.preventDefault();
    if (saving || !canEdit) return;
    formError = "";
    const next: Record<string, string | undefined> = {};

    if (profile.name.trim().length < 2) next.name = "Nama lokasi minimal 2 karakter.";
    if (profile.address.trim().length < 5) next.address = "Alamat minimal 5 karakter.";
    if (profile.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email.trim())) next.email = "Email tidak valid.";
    if (profile.website.trim() && !/^https?:\/\/[^\s]+$/i.test(profile.website.trim())) next.website = "Situs web harus diawali http:// atau https://.";
    errors = next;
    if (Object.keys(next).length > 0) {
      formError = "Periksa kembali isian yang ditandai.";
      return;
    }

    saving = true;
    try {
      const payload = {
        name: profile.name.trim(),
        address: profile.address.trim(),
        phone: profile.phone.trim(),
        email: profile.email.trim(),
        website: profile.website.trim(),
        description: profile.description.trim(),
        timezone: profile.timezone,
      };
      const fresh = await api<SitePayload>("/site", { method: "PUT", body: payload });
      const persisted = {
        name: fresh.site.name,
        address: fresh.site.address,
        phone: fresh.site.phone ?? "",
        email: fresh.site.email ?? "",
        website: fresh.site.website ?? "",
        description: fresh.site.description ?? "",
        timezone: fresh.site.timezone,
      };
      saved = { ...persisted };
      profile = { ...persisted };
      errors = {};
      void invalidateAll();
      toastSuccess("Profil lokasi disimpan", "Perubahan tampil di situs publik dan halaman internal.");
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) {
          if (["name", "address", "phone", "email", "website", "description", "timezone"].includes(item.path)) mapped[item.path] = item.message;
        }
        errors = mapped;
        formError = Object.keys(mapped).length > 0 ? "Periksa kembali isian yang ditandai." : errorMessage(error);
      } else {
        formError = errorMessage(error);
      }
    } finally {
      saving = false;
    }
  }

  /* ---------- Rekening bank ---------- */
  let banks = $state<SiteBank[]>(initialBanks);
  let bankOpen = $state(false);
  let bankForm = $state({ bankId: "", accountNumber: "", accountHolder: "", isPrimary: false });
  let bankErrors = $state<Record<string, string | undefined>>({});
  let bankError = $state("");
  let bankBusy = $state(false);

  function openBank() {
    bankForm = { bankId: String(reference.banks[0]?.id ?? ""), accountNumber: "", accountHolder: site.name, isPrimary: banks.length === 0 };
    bankErrors = {};
    bankError = "";
    bankOpen = true;
  }

  function closeBank() {
    if (bankBusy) return;
    bankOpen = false;
  }

  async function refreshBanks() {
    const fresh = await api<SitePayload>("/site");
    banks = fresh.banks;
  }

  async function submitBank(event: SubmitEvent) {
    event.preventDefault();
    if (bankBusy) return;
    bankError = "";
    const next: Record<string, string | undefined> = {};
    if (!bankForm.bankId) next.bankId = "Pilih bank.";
    if (!/^[0-9\-\s]{4,40}$/.test(bankForm.accountNumber.trim())) next.accountNumber = "Nomor rekening 4–40 karakter, hanya angka, spasi, atau tanda hubung.";
    if (bankForm.accountHolder.trim().length < 2) next.accountHolder = "Nama pemilik rekening minimal 2 karakter.";
    bankErrors = next;
    if (Object.keys(next).length > 0) {
      bankError = "Periksa kembali isian yang ditandai.";
      return;
    }
    bankBusy = true;
    try {
      const created = await api<SiteBank>("/site/banks", {
        method: "POST",
        body: {
          bankId: Number(bankForm.bankId),
          accountNumber: bankForm.accountNumber.trim(),
          accountHolder: bankForm.accountHolder.trim(),
          isPrimary: bankForm.isPrimary,
        },
      });
      await refreshBanks();
      void invalidateAll();
      toastSuccess("Rekening ditambahkan", `${created.bankName} ${created.accountNumber} atas nama ${created.accountHolder}.`);
      bankOpen = false;
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) {
          if (["bankId", "accountNumber", "accountHolder", "isPrimary"].includes(item.path)) mapped[item.path] = item.message;
        }
        bankErrors = mapped;
        bankError = Object.keys(mapped).length > 0 ? "Periksa kembali isian yang ditandai." : errorMessage(error);
      } else {
        bankError = errorMessage(error);
      }
    } finally {
      bankBusy = false;
    }
  }

  let deleteBankTarget = $state<SiteBank | null>(null);
  let deleteBankBusy = $state(false);
  let deleteBankError = $state("");

  function askDeleteBank(bank: SiteBank) {
    deleteBankError = "";
    deleteBankTarget = bank;
  }

  function closeDeleteBank() {
    if (deleteBankBusy) return;
    deleteBankTarget = null;
  }

  async function confirmDeleteBank() {
    if (!deleteBankTarget || deleteBankBusy) return;
    deleteBankBusy = true;
    deleteBankError = "";
    const target = deleteBankTarget;
    try {
      await api(`/site/banks/${target.id}`, { method: "DELETE" });
      await refreshBanks();
      void invalidateAll();
      toastSuccess("Rekening dihapus", `${target.bankName} ${target.accountNumber} dihapus dari daftar rekening.`);
      deleteBankTarget = null;
    } catch (error) {
      deleteBankError = errorMessage(error);
    } finally {
      deleteBankBusy = false;
    }
  }
</script>

<div class="space-y-5">
  <!-- Profil lokasi -->
  <section class="panel">
    <div class="panel-head">
      <div>
        <h2 class="panel-title">Profil lokasi</h2>
        <p class="mt-1 text-sm leading-relaxed text-muted">Nama, alamat, dan kontak yang tampil di situs publik serta halaman internal.</p>
      </div>
      {#if !canEdit}
        <span class="badge badge-muted badge-plain"><Icon name="lock" size={12} /> Hanya baca</span>
      {/if}
    </div>

    {#if !canEdit}
      <div class="flex items-start gap-2.5 border-b border-line bg-ivory/60 px-5 py-3 text-sm text-muted sm:px-6">
        <Icon name="info" size={17} class="mt-0.5 shrink-0" />
        <span>Hanya owner dan developer yang dapat mengubah profil lokasi. Hubungi admin bila ada data yang perlu diperbarui.</span>
      </div>
    {/if}

    <form class="p-5 sm:p-6" novalidate onsubmit={saveProfile}>
      {#if formError}
        <div class="mb-4 flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
          <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{formError}</span>
        </div>
      {/if}

      <div class="grid gap-4 sm:grid-cols-2">
        <div class="sm:col-span-2">
          <label class="label" for="site-name">Nama lokasi <span class="text-clay">*</span></label>
          <input
            id="site-name"
            class="input {errors.name ? 'input-invalid' : ''}"
            type="text"
            maxlength="160"
            required
            disabled={!canEdit}
            bind:value={profile.name}
            oninput={() => clearError("name")}
          />
          {#if errors.name}<p class="field-error">{errors.name}</p>{/if}
        </div>

        <div class="sm:col-span-2">
          <label class="label" for="site-address">Alamat <span class="text-clay">*</span></label>
          <textarea
            id="site-address"
            class="textarea {errors.address ? 'input-invalid' : ''}"
            rows="2"
            maxlength="500"
            required
            disabled={!canEdit}
            bind:value={profile.address}
            oninput={() => clearError("address")}
          ></textarea>
          {#if errors.address}<p class="field-error">{errors.address}</p>{/if}
        </div>

        <div>
          <label class="label" for="site-phone">Telepon</label>
          <input
            id="site-phone"
            class="input {errors.phone ? 'input-invalid' : ''}"
            type="tel"
            maxlength="40"
            disabled={!canEdit}
            bind:value={profile.phone}
            oninput={() => clearError("phone")}
          />
          {#if errors.phone}<p class="field-error">{errors.phone}</p>{/if}
        </div>

        <div>
          <label class="label" for="site-email">Email</label>
          <input
            id="site-email"
            class="input {errors.email ? 'input-invalid' : ''}"
            type="email"
            maxlength="190"
            disabled={!canEdit}
            bind:value={profile.email}
            oninput={() => clearError("email")}
          />
          {#if errors.email}<p class="field-error">{errors.email}</p>{/if}
        </div>

        <div>
          <label class="label" for="site-website">Situs web</label>
          <input
            id="site-website"
            class="input {errors.website ? 'input-invalid' : ''}"
            type="url"
            maxlength="200"
            placeholder="https://"
            disabled={!canEdit}
            bind:value={profile.website}
            oninput={() => clearError("website")}
          />
          {#if errors.website}<p class="field-error">{errors.website}</p>{/if}
        </div>

        <div>
          <label class="label" for="site-timezone">Zona waktu</label>
          <select
            id="site-timezone"
            class="select {errors.timezone ? 'input-invalid' : ''}"
            disabled={!canEdit}
            bind:value={profile.timezone}
            onchange={() => clearError("timezone")}
          >
            {#each zoneOptions as zone (zone.value)}
              <option value={zone.value}>{zone.label}</option>
            {/each}
          </select>
          {#if errors.timezone}<p class="field-error">{errors.timezone}</p>{/if}
          <p class="hint">Dipakai untuk tanggal jatuh tempo, kedaluwarsa booking, dan laporan.</p>
        </div>

        <div class="sm:col-span-2">
          <label class="label" for="site-description">Deskripsi singkat</label>
          <textarea
            id="site-description"
            class="textarea {errors.description ? 'input-invalid' : ''}"
            rows="3"
            maxlength="1500"
            disabled={!canEdit}
            placeholder="Tampil di beranda situs publik"
            bind:value={profile.description}
            oninput={() => clearError("description")}
          ></textarea>
          {#if errors.description}<p class="field-error">{errors.description}</p>{/if}
        </div>
      </div>

      {#if canEdit}
        <div class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <p class="text-xs font-semibold text-muted">{dirty ? "Ada perubahan yang belum disimpan." : "Profil sesuai data tersimpan."}</p>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="btn btn-secondary"
              disabled={!dirty || saving}
              onclick={() => {
                profile = { ...saved };
                errors = {};
                formError = "";
              }}
            >
              Batalkan perubahan
            </button>
            <button type="submit" class="btn btn-primary" disabled={!dirty || saving}>
              {#if saving}
                Menyimpan…
              {:else}
                <Icon name="check" size={16} /> Simpan profil
              {/if}
            </button>
          </div>
        </div>
      {/if}
    </form>
  </section>

  <!-- Rekening bank -->
  <section class="panel">
    <div class="panel-head">
      <div>
        <h2 class="panel-title">Rekening pembayaran</h2>
        <p class="mt-1 text-sm leading-relaxed text-muted">Rekening yang ditampilkan pada halaman tagihan sebagai tujuan transfer.</p>
      </div>
      {#if canEdit}
        <button type="button" class="btn btn-primary btn-sm" onclick={openBank}>
          <Icon name="plus" size={15} /> Tambah rekening
        </button>
      {/if}
    </div>

    {#if banks.length === 0}
      <div class="px-5 py-8 text-center sm:px-6">
        <p class="text-sm font-semibold text-ink">Belum ada rekening pembayaran.</p>
        <p class="mt-1 text-sm text-muted">Tambahkan rekening agar petugas tahu ke mana dana ditransfer pelanggan.</p>
        {#if canEdit}
          <button type="button" class="btn btn-primary mt-4" onclick={openBank}><Icon name="plus" size={16} /> Tambah rekening</button>
        {/if}
      </div>
    {:else}
      <ul class="divide-y divide-line">
        {#each banks as bank (bank.id)}
          <li class="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
            <div class="flex min-w-0 items-center gap-3">
              <span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-forest-soft text-forest">
                <Icon name="bank" size={19} />
              </span>
              <div class="min-w-0">
                <p class="flex flex-wrap items-center gap-2 text-sm font-bold text-ink">
                  {bank.bankName}
                  {#if bank.isPrimary}<span class="badge badge-green badge-plain">Utama</span>{/if}
                </p>
                <p class="tabular mt-0.5 text-sm font-semibold text-ink">{bank.accountNumber}</p>
                <p class="text-xs font-semibold text-muted">a.n. {bank.accountHolder}</p>
              </div>
            </div>
            {#if canEdit}
              <button
                type="button"
                class="btn btn-quiet-danger btn-sm min-h-9"
                onclick={() => askDeleteBank(bank)}
                aria-label="Hapus rekening {bank.bankName} {bank.accountNumber}"
              >
                <Icon name="trash" size={15} /> Hapus
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>

<!-- Modal tambah rekening -->
<Modal open={bankOpen} size="default" title="Tambah rekening" description="Rekening tujuan transfer yang ditampilkan ke petugas dan pelanggan." onclose={closeBank}>
  <form class="space-y-4" novalidate onsubmit={submitBank}>
    {#if bankError}
      <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
        <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{bankError}</span>
      </div>
    {/if}

    <div>
      <label class="label" for="bank-name">Bank <span class="text-clay">*</span></label>
      <select id="bank-name" class="select {bankErrors.bankId ? 'input-invalid' : ''}" bind:value={bankForm.bankId} onchange={() => clearError("bankId")}>
        <option value="">— Pilih bank —</option>
        {#each reference.banks as bank (bank.id)}
          <option value={String(bank.id)}>{bank.name} ({bank.short_name})</option>
        {/each}
      </select>
      {#if bankErrors.bankId}<p class="field-error">{bankErrors.bankId}</p>{/if}
    </div>

    <div class="grid gap-4 sm:grid-cols-2">
      <div>
        <label class="label" for="bank-account">Nomor rekening <span class="text-clay">*</span></label>
        <input
          id="bank-account"
          class="input tabular {bankErrors.accountNumber ? 'input-invalid' : ''}"
          type="text"
          inputmode="numeric"
          maxlength="40"
          autocomplete="off"
          placeholder="Contoh: 1234567890"
          bind:value={bankForm.accountNumber}
          oninput={() => clearError("accountNumber")}
        />
        {#if bankErrors.accountNumber}<p class="field-error">{bankErrors.accountNumber}</p>{/if}
      </div>
      <div>
        <label class="label" for="bank-holder">Nama pemilik rekening <span class="text-clay">*</span></label>
        <input
          id="bank-holder"
          class="input {bankErrors.accountHolder ? 'input-invalid' : ''}"
          type="text"
          maxlength="120"
          bind:value={bankForm.accountHolder}
          oninput={() => clearError("accountHolder")}
        />
        {#if bankErrors.accountHolder}<p class="field-error">{bankErrors.accountHolder}</p>{/if}
      </div>
    </div>

    <label class="flex items-start gap-2.5 rounded-xl border border-line bg-ivory/60 p-3.5 text-sm">
      <input type="checkbox" class="checkbox mt-0.5" bind:checked={bankForm.isPrimary} disabled={banks.length === 0} />
      <span>
        <span class="block font-bold text-ink">Jadikan rekening utama</span>
        <span class="mt-0.5 block text-xs leading-relaxed text-muted">
          {banks.length === 0 ? "Rekening pertama otomatis menjadi rekening utama." : "Rekening utama ditampilkan paling atas. Rekening utama sebelumnya tidak lagi ditandai utama."}
        </span>
      </span>
    </label>

    <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
      <button type="button" class="btn btn-secondary" onclick={closeBank} disabled={bankBusy}>Batal</button>
      <button type="submit" class="btn btn-primary" disabled={bankBusy}>
        {bankBusy ? "Menyimpan…" : "Simpan rekening"}
      </button>
    </div>
  </form>
</Modal>

<!-- Modal hapus rekening -->
<Modal open={deleteBankTarget !== null} size="narrow" title="Hapus rekening?" onclose={closeDeleteBank}>
  {#if deleteBankTarget}
    <div class="space-y-4">
      {#if deleteBankError}
        <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
          <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{deleteBankError}</span>
        </div>
      {/if}
      <p class="text-sm leading-relaxed text-muted">
        Rekening <strong class="font-bold text-ink">{deleteBankTarget.bankName} {deleteBankTarget.accountNumber}</strong> a.n. {deleteBankTarget.accountHolder} akan dihapus dari daftar rekening tujuan transfer.
        {#if deleteBankTarget.isPrimary} Rekening tersisa paling awal akan menjadi rekening utama.{/if}
      </p>
      <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <button type="button" class="btn btn-secondary" onclick={closeDeleteBank} disabled={deleteBankBusy}>Kembali</button>
        <button type="button" class="btn btn-danger" onclick={confirmDeleteBank} disabled={deleteBankBusy}>
          {deleteBankBusy ? "Menghapus…" : "Hapus rekening"}
        </button>
      </div>
    </div>
  {/if}
</Modal>

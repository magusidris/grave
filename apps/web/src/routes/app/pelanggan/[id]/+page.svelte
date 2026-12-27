<script lang="ts">
  import { api, ApiError, errorMessage } from "$lib/api";
  import CustomerFields from "$lib/components/CustomerFields.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import Modal from "$lib/components/Modal.svelte";
  import StatusBadge from "$lib/components/StatusBadge.svelte";
  import {
    customerPayload,
    customerValueFromDetail,
    validateCustomerValue,
    type CustomerFormValue,
  } from "$lib/customer-form";
  import { canOperate, formatDate, formatDateTime, formatMoney } from "$lib/format";
  import { toastError, toastSuccess } from "$lib/toast.svelte";
  import type { CustomerDetail } from "$lib/types";

  let { data } = $props();

  let detail = $state<CustomerDetail>(data.detail);
  let reference = $derived(data.reference);
  let canEdit = $derived(canOperate(data.user.role));
  let customer = $derived(detail.customer);
  let archived = $derived(Boolean(customer.archivedAt));

  let fullName = $derived(`${customer.fullName}${customer.degreeName ? `, ${customer.degreeName}` : ""}`);
  let region = $derived([customer.districtName, customer.cityName, customer.provinceName].filter(Boolean).join(", "));

  /* ---------- Mode ubah ---------- */
  let editing = $state(false);
  let value = $state<CustomerFormValue>(customerValueFromDetail(detail));
  let errors = $state<Record<string, string | undefined>>({});
  let formError = $state("");
  let saving = $state(false);

  function startEdit() {
    value = customerValueFromDetail(detail);
    errors = {};
    formError = "";
    editing = true;
  }

  function cancelEdit() {
    if (saving) return;
    editing = false;
    errors = {};
    formError = "";
  }

  async function saveEdit(event: SubmitEvent) {
    event.preventDefault();
    formError = "";
    const clientErrors = validateCustomerValue(value);
    errors = clientErrors;
    if (Object.keys(clientErrors).length > 0) {
      formError = "Periksa kembali isian yang ditandai.";
      return;
    }
    saving = true;
    try {
      const updated = await api<CustomerDetail>(`/customers/${detail.customer.id}`, {
        method: "PATCH",
        body: customerPayload(value),
      });
      detail = updated;
      editing = false;
      toastSuccess("Data pelanggan diperbarui", `${updated.customer.fullName} berhasil disimpan.`);
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) mapped[item.path] = item.message;
        errors = mapped;
        formError = error.errors.length ? "Periksa kembali isian yang ditandai." : error.message;
      } else {
        formError = errorMessage(error);
      }
    } finally {
      saving = false;
    }
  }

  /* ---------- Arsip / pulihkan ---------- */
  let archiveOpen = $state(false);
  let archiveBusy = $state(false);
  let archiveError = $state("");

  function askArchive() {
    archiveError = "";
    archiveOpen = true;
  }

  function closeArchive() {
    if (archiveBusy) return;
    archiveOpen = false;
  }

  async function confirmArchive() {
    archiveBusy = true;
    archiveError = "";
    try {
      await api(`/customers/${detail.customer.id}`, { method: "DELETE" });
      const refreshed = await api<CustomerDetail>(`/customers/${detail.customer.id}`);
      detail = refreshed;
      archiveOpen = false;
      toastSuccess("Pelanggan diarsipkan", `${detail.customer.fullName} tidak lagi muncul di daftar aktif.`);
    } catch (error) {
      archiveError = errorMessage(error);
    } finally {
      archiveBusy = false;
    }
  }

  async function restore() {
    try {
      const updated = await api<CustomerDetail>(`/customers/${detail.customer.id}`, {
        method: "PATCH",
        body: { archived: false },
      });
      detail = updated;
      toastSuccess("Pelanggan dipulihkan", `${updated.customer.fullName} kembali aktif.`);
    } catch (error) {
      toastError("Gagal memulihkan pelanggan", errorMessage(error));
    }
  }
</script>

<svelte:head><title>{customer.fullName} · Pelanggan · Pusara</title></svelte:head>

<nav class="mb-5 flex items-center gap-1.5 text-xs font-semibold text-muted" aria-label="Breadcrumb">
  <a href="/app/pelanggan" class="link-quiet">Pelanggan</a>
  <Icon name="chevron-right" size={13} />
  <span class="text-ink">{customer.code}</span>
</nav>

<header class="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
  <div class="min-w-0">
    <div class="flex flex-wrap items-center gap-2">
      <p class="eyebrow">{customer.code}</p>
      {#if archived}
        <span class="badge badge-muted">Diarsipkan</span>
      {/if}
    </div>
    <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">{fullName}</h1>
    <p class="mt-2 text-sm text-muted">Terdaftar {formatDate(customer.createdAt)} · Diperbarui {formatDate(customer.updatedAt)}</p>
  </div>
  {#if canEdit}
    <div class="flex flex-wrap gap-2">
      {#if !archived}
        <a href="/app/pemesanan/baru?customerId={customer.id}" class="btn btn-primary"><Icon name="plus" size={17} /> Buat pesanan</a>
      {/if}
      {#if !editing}
        <button type="button" class="btn btn-secondary" onclick={startEdit}><Icon name="edit" size={16} /> Ubah data</button>
      {/if}
      {#if archived}
        <button type="button" class="btn btn-secondary" onclick={restore}><Icon name="refresh" size={16} /> Pulihkan</button>
      {:else}
        <button type="button" class="btn btn-quiet-danger" onclick={askArchive}><Icon name="trash" size={16} /> Arsipkan</button>
      {/if}
    </div>
  {/if}
</header>

{#if editing}
  <form class="mt-6 space-y-5" novalidate onsubmit={saveEdit}>
    {#if formError}
      <div class="flex items-start gap-2.5 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay" role="alert">
        <Icon name="alert" size={18} class="mt-0.5 shrink-0" /> <span>{formError}</span>
      </div>
    {/if}
    <div class="panel panel-pad">
      <CustomerFields bind:value errors={errors} reference={reference} heading="Ubah data pelanggan" />
    </div>
    <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <button type="button" class="btn btn-secondary" onclick={cancelEdit} disabled={saving}>Batal</button>
      <button type="submit" class="btn btn-primary" disabled={saving}>
        {#if saving}Menyimpan…{:else}<Icon name="check" size={17} /> Simpan perubahan{/if}
      </button>
    </div>
  </form>
{:else}
  <div class="mt-6 grid gap-5 xl:grid-cols-3">
    <div class="space-y-5 xl:col-span-2">
      <!-- Data pelanggan -->
      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">Data pelanggan</h2></div>
        <dl class="grid gap-x-6 gap-y-4 p-5 sm:grid-cols-2 sm:p-6">
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Nama lengkap</dt>
            <dd class="mt-1 text-sm font-semibold text-ink">{fullName}</dd>
          </div>
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Telepon</dt>
            <dd class="mt-1 text-sm font-semibold text-ink">{customer.phone}</dd>
          </div>
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Email</dt>
            <dd class="mt-1 text-sm font-semibold text-ink">{customer.email ?? "—"}</dd>
          </div>
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Identitas</dt>
            <dd class="mt-1 text-sm font-semibold text-ink">
              {#if customer.identityNumber}
                {customer.identityTypeName ? `${customer.identityTypeName} · ` : ""}{customer.identityNumber}
              {:else}
                —
              {/if}
            </dd>
          </div>
          <div class="sm:col-span-2">
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Alamat</dt>
            <dd class="mt-1 text-sm leading-relaxed font-semibold text-ink">
              {customer.address ?? "—"}
              {#if region}<span class="mt-0.5 block text-xs font-semibold text-muted">{region}</span>{/if}
            </dd>
          </div>
          {#if customer.notes}
            <div class="sm:col-span-2">
              <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Catatan internal</dt>
              <dd class="mt-1 text-sm leading-relaxed text-ink">{customer.notes}</dd>
            </div>
          {/if}
        </dl>
      </section>

      <!-- Kontak darurat -->
      <section class="panel">
        <div class="panel-head">
          <h2 class="panel-title">Kontak darurat</h2>
          <span class="badge badge-muted badge-plain">{detail.emergencyContacts.length} kontak</span>
        </div>
        {#if detail.emergencyContacts.length === 0}
          <p class="px-5 py-6 text-sm text-muted sm:px-6">Belum ada kontak darurat yang dicatat.</p>
        {:else}
          <ul class="divide-y divide-line/70">
            {#each detail.emergencyContacts as contact (contact.id)}
              <li class="flex flex-wrap items-start justify-between gap-3 px-5 py-4 sm:px-6">
                <div class="min-w-0">
                  <p class="flex flex-wrap items-center gap-2 text-sm font-bold text-ink">
                    {contact.name}
                    {#if contact.isPrimary}<span class="badge badge-green badge-plain">Utama</span>{/if}
                    {#if contact.relationshipName}<span class="text-xs font-semibold text-muted">· {contact.relationshipName}</span>{/if}
                  </p>
                  <p class="mt-1 text-sm font-semibold text-ink">{contact.phone}{contact.email ? ` · ${contact.email}` : ""}</p>
                  {#if contact.address}<p class="mt-0.5 text-xs leading-relaxed text-muted">{contact.address}</p>{/if}
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </section>

      <!-- Pesanan -->
      <section class="panel">
        <div class="panel-head">
          <h2 class="panel-title">Pesanan pelanggan</h2>
          <span class="badge badge-muted badge-plain">{detail.orders.length} pesanan</span>
        </div>
        {#if detail.orders.length === 0}
          <p class="px-5 py-6 text-sm text-muted sm:px-6">Pelanggan ini belum memiliki pesanan.</p>
        {:else}
          <div class="table-scroll">
            <table class="data responsive">
              <thead>
                <tr><th>Pesanan</th><th>Kavling</th><th>Skema</th><th class="text-right">Total</th><th>Status</th><th data-label=""></th></tr>
              </thead>
              <tbody>
                {#each detail.orders as order (order.id)}
                  <tr>
                    <td data-label="Pesanan" class="cell-block">
                      <a href="/app/pemesanan/{order.id}" class="font-bold text-ink hover:text-forest">{order.code}</a>
                      <p class="mt-0.5 text-xs font-semibold text-muted">{formatDate(order.createdAt)}</p>
                    </td>
                    <td data-label="Kavling" class="font-semibold">{order.plotCode}</td>
                    <td data-label="Skema">{order.scheme === "full" ? "Penuh" : "Cicilan"}</td>
                    <td data-label="Total" class="num font-semibold">{formatMoney(order.totalAmount)}</td>
                    <td data-label="Status"><StatusBadge kind="order" value={order.status} /></td>
                    <td data-label="" class="text-right"><a href="/app/pemesanan/{order.id}" class="link text-xs">Buka</a></td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </section>
    </div>

    <!-- Ringkasan samping -->
    <aside class="space-y-5">
      <section class="panel panel-pad">
        <h2 class="panel-title">Ringkasan</h2>
        <dl class="mt-4 space-y-3 text-sm">
          <div class="flex items-center justify-between gap-3">
            <dt class="font-semibold text-muted">Total pesanan</dt>
            <dd class="tabular font-bold text-ink">{detail.orders.length}</dd>
          </div>
          <div class="flex items-center justify-between gap-3">
            <dt class="font-semibold text-muted">Pesanan aktif</dt>
            <dd class="tabular font-bold text-ink">{detail.orders.filter((order) => order.status === "booking" || order.status === "active").length}</dd>
          </div>
          <div class="flex items-center justify-between gap-3">
            <dt class="font-semibold text-muted">Total nilai pesanan</dt>
            <dd class="tabular font-bold text-ink">{formatMoney(detail.orders.reduce((sum, order) => sum + order.totalAmount, 0))}</dd>
          </div>
          <div class="flex items-center justify-between gap-3 border-t border-line pt-3">
            <dt class="font-semibold text-muted">Kode pelanggan</dt>
            <dd class="tabular font-bold text-ink">{customer.code}</dd>
          </div>
        </dl>
      </section>

      {#if archived}
        <div class="rounded-xl border border-line bg-soft/70 px-4 py-3.5 text-sm leading-relaxed text-muted">
          <p class="font-bold text-ink">Pelanggan diarsipkan</p>
          <p class="mt-1">Diarsipkan {formatDateTime(customer.archivedAt)}. Data tetap dapat dibaca; pulihkan untuk memakai pelanggan ini pada pesanan baru.</p>
        </div>
      {/if}
    </aside>
  </div>
{/if}

<!-- Modal arsip -->
<Modal open={archiveOpen} size="narrow" title="Arsipkan pelanggan?" onclose={closeArchive}>
  <p class="text-sm leading-relaxed text-muted">
    <strong class="font-bold text-ink">{fullName}</strong> akan dipindahkan ke arsip. Pelanggan dengan pesanan aktif (booking atau cicilan berjalan) tidak dapat diarsipkan.
  </p>
  {#if archiveError}
    <div class="mt-4 flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
      <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{archiveError}</span>
    </div>
  {/if}
  <div class="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
    <button type="button" class="btn btn-secondary" onclick={closeArchive} disabled={archiveBusy}>Batal</button>
    <button type="button" class="btn btn-danger" onclick={confirmArchive} disabled={archiveBusy}>
      {archiveBusy ? "Mengarsipkan…" : "Arsipkan pelanggan"}
    </button>
  </div>
</Modal>

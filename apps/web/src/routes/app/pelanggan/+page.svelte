<script lang="ts">
  import { api, errorMessage } from "$lib/api";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import { canOperate, formatDate } from "$lib/format";
  import type { CustomerListItem } from "$lib/types";

  let { data } = $props();

  let canEdit = $derived(canOperate(data.user.role));
  let q = $state(data.filters.q);
  let archived = $state(data.filters.archived);
  let items = $state<CustomerListItem[]>(data.items);
  let loading = $state(false);
  let loadError = $state("");

  const tabs = [
    { value: "active", label: "Aktif" },
    { value: "archived", label: "Diarsipkan" },
    { value: "all", label: "Semua" },
  ];

  function queryString(): string {
    const qs = new URLSearchParams({ archived });
    if (q.trim()) qs.set("q", q.trim());
    return qs.toString();
  }

  async function reload() {
    loading = true;
    loadError = "";
    try {
      const result = await api<{ items: CustomerListItem[] }>(`/customers?${queryString()}`);
      items = result.items;
      history.replaceState(history.state, "", `/app/pelanggan?${queryString()}`);
    } catch (error) {
      loadError = errorMessage(error, "Daftar pelanggan gagal dimuat.");
    } finally {
      loading = false;
    }
  }

  function search(event: SubmitEvent) {
    event.preventDefault();
    void reload();
  }

  function setTab(value: string) {
    archived = value;
    void reload();
  }
</script>

<svelte:head><title>Pelanggan · Pusara</title></svelte:head>

<header class="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
  <div>
    <p class="eyebrow">Operasional</p>
    <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Pelanggan</h1>
    <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
      Data pemesan kavling beserta kontak darurat. Pelanggan dengan pesanan aktif tidak dapat diarsipkan.
    </p>
  </div>
  {#if canEdit}
    <a href="/app/pelanggan/baru" class="btn btn-primary shrink-0"><Icon name="plus" size={17} /> Tambah pelanggan</a>
  {/if}
</header>

<div class="panel mt-6 flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-end lg:justify-between">
  <div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter arsip">
    {#each tabs as tab (tab.value)}
      <button
        type="button"
        class="min-h-10 rounded-lg px-3.5 text-xs font-bold transition {archived === tab.value ? 'bg-forest text-paper' : 'bg-ivory text-muted hover:text-ink'}"
        aria-pressed={archived === tab.value}
        onclick={() => setTab(tab.value)}
      >
        {tab.label}
      </button>
    {/each}
  </div>
  <form class="flex w-full gap-2 lg:max-w-md" onsubmit={search}>
    <label class="sr-only" for="cust-search">Cari pelanggan</label>
    <input id="cust-search" class="input" type="search" placeholder="Nama, telepon, kode, atau identitas" bind:value={q} />
    <button type="submit" class="btn btn-secondary shrink-0" aria-label="Cari"><Icon name="search" size={17} /></button>
  </form>
</div>

{#if loadError}
  <div class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay">
    <span>{loadError}</span>
    <button type="button" class="btn btn-quiet-danger btn-sm" onclick={() => void reload()}>Coba lagi</button>
  </div>
{/if}

{#if items.length === 0}
  <div class="mt-6">
    <EmptyState
      icon="users"
      title={q.trim() ? "Pelanggan tidak ditemukan" : archived === "archived" ? "Belum ada pelanggan diarsipkan" : "Belum ada pelanggan"}
      message={q.trim() ? "Coba kata kunci lain atau pindah tab arsip." : "Tambahkan pelanggan saat menerima pemesanan atau dari halaman ini."}
    >
      {#if canEdit}
        <a href="/app/pelanggan/baru" class="btn btn-primary"><Icon name="plus" size={16} /> Tambah pelanggan</a>
      {/if}
    </EmptyState>
  </div>
{:else}
  <div class="table-shell mt-5 {loading ? 'opacity-60 transition-opacity' : ''}">
    <div class="table-scroll">
      <table class="data responsive">
        <thead>
          <tr>
            <th>Pelanggan</th>
            <th>Kontak</th>
            <th>Identitas</th>
            <th class="text-right">Pesanan</th>
            <th>Status</th>
            <th data-label=""></th>
          </tr>
        </thead>
        <tbody>
          {#each items as item (item.id)}
            <tr>
              <td data-label="Pelanggan" class="cell-block">
                <a href="/app/pelanggan/{item.id}" class="font-bold text-ink hover:text-forest">{item.fullName}{item.degreeName ? `, ${item.degreeName}` : ""}</a>
                <p class="mt-0.5 text-xs font-semibold text-muted">{item.code} · sejak {formatDate(item.createdAt)}</p>
              </td>
              <td data-label="Kontak">
                <div class="text-left sm:text-right">
                  <p class="font-semibold text-ink">{item.phone}</p>
                  {#if item.email}<p class="text-xs text-muted">{item.email}</p>{/if}
                </div>
              </td>
              <td data-label="Identitas">
                {#if item.identityNumber}
                  <span class="font-semibold text-ink">{item.identityNumber}</span>
                  {#if item.identityTypeName}<span class="block text-xs text-muted">{item.identityTypeName}</span>{/if}
                {:else}
                  <span class="text-muted">—</span>
                {/if}
              </td>
              <td data-label="Pesanan" class="num">
                <span class="font-bold text-ink">{item.orderCount}</span>
                {#if item.activeOrderCount > 0}
                  <span class="block text-xs font-semibold text-forest">{item.activeOrderCount} aktif</span>
                {/if}
              </td>
              <td data-label="Status">
                {#if item.archivedAt}
                  <span class="badge badge-muted">Diarsipkan</span>
                {:else}
                  <span class="badge badge-green">Aktif</span>
                {/if}
              </td>
              <td data-label="" class="text-right">
                <a href="/app/pelanggan/{item.id}" class="btn btn-secondary btn-sm min-h-9">Buka</a>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </div>
  <p class="mt-3 text-xs font-semibold text-muted">{items.length} pelanggan ditampilkan</p>
{/if}

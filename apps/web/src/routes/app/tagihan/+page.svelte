<script lang="ts">
  import { api, errorMessage } from "$lib/api";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import StatusBadge from "$lib/components/StatusBadge.svelte";
  import { formatDate, formatMoney, INVOICE_KIND_LABEL } from "$lib/format";
  import type { InvoiceListItem } from "$lib/types";

  let { data } = $props();

  let status = $state(data.filters.status);
  let from = $state(data.filters.from);
  let to = $state(data.filters.to);
  let q = $state(data.filters.q);

  let items = $state<InvoiceListItem[]>(data.items);
  let loading = $state(false);
  let loadError = $state("");

  const tabs = [
    { value: "", label: "Semua" },
    { value: "issued", label: "Terbit" },
    { value: "partially_paid", label: "Dibayar sebagian" },
    { value: "overdue", label: "Lewat tempo" },
    { value: "paid", label: "Lunas" },
    { value: "void", label: "Void" },
  ];

  let hasFilter = $derived(Boolean(status || from || to || q.trim()));

  let stats = $derived.by(() => {
    let outstanding = 0;
    let overdueAmount = 0;
    let overdueCount = 0;
    let paidTotal = 0;
    for (const item of items) {
      if (item.status === "issued" || item.status === "partially_paid" || item.status === "overdue") outstanding += item.remaining;
      if (item.status === "overdue") {
        overdueAmount += item.remaining;
        overdueCount += 1;
      }
      if (item.status !== "void") paidTotal += item.paidAmount;
    }
    return { outstanding, overdueAmount, overdueCount, paidTotal };
  });

  function queryString(): string {
    const qs = new URLSearchParams();
    if (status) qs.set("status", status);
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    if (q.trim()) qs.set("q", q.trim());
    return qs.toString();
  }

  async function reload() {
    loading = true;
    loadError = "";
    try {
      const query = queryString();
      const result = await api<{ items: InvoiceListItem[] }>(`/invoices${query ? `?${query}` : ""}`);
      items = result.items;
      history.replaceState(history.state, "", query ? `/app/tagihan?${query}` : "/app/tagihan");
    } catch (error) {
      loadError = errorMessage(error, "Daftar tagihan gagal dimuat.");
    } finally {
      loading = false;
    }
  }

  function pickStatus(value: string) {
    status = value;
    void reload();
  }

  function search(event: SubmitEvent) {
    event.preventDefault();
    void reload();
  }

  function resetFilters() {
    status = "";
    from = "";
    to = "";
    q = "";
    void reload();
  }

  function label(item: InvoiceListItem): string {
    const base = INVOICE_KIND_LABEL[item.kind] ?? item.kind;
    return item.installmentNo ? `${base} ke-${item.installmentNo}` : base;
  }
</script>

<svelte:head><title>Tagihan | Pusara</title></svelte:head>

<header class="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
  <div>
    <p class="eyebrow">Keuangan</p>
    <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Tagihan</h1>
    <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
      Seluruh tagihan pesanan: penuh, uang muka, dan angsuran. Buka tagihan untuk mencatat pembayaran, memverifikasi, atau melakukan void.
    </p>
  </div>
</header>

<!-- Ringkasan hasil filter -->
<section class="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Ringkasan tagihan pada hasil filter">
  <div class="panel p-4">
    <p class="text-xs font-bold text-muted">Tagihan ditampilkan</p>
    <p class="tabular mt-1 font-display text-2xl leading-none font-semibold text-ink">{items.length}</p>
  </div>
  <div class="panel p-4">
    <p class="text-xs font-bold text-muted">Sisa belum lunas</p>
    <p class="tabular mt-1 font-display text-2xl leading-none font-semibold text-ink">{formatMoney(stats.outstanding)}</p>
  </div>
  <div class="panel p-4">
    <p class="text-xs font-bold text-muted">Lewat tempo</p>
    <p class="tabular mt-1 font-display text-2xl leading-none font-semibold {stats.overdueCount > 0 ? 'text-clay' : 'text-ink'}">{formatMoney(stats.overdueAmount)}</p>
    <p class="mt-1 text-xs font-semibold text-muted">{stats.overdueCount} tagihan</p>
  </div>
  <div class="panel p-4">
    <p class="text-xs font-bold text-muted">Terbayar (non-void)</p>
    <p class="tabular mt-1 font-display text-2xl leading-none font-semibold text-forest">{formatMoney(stats.paidTotal)}</p>
  </div>
</section>

<!-- Filter -->
<div class="panel mt-5 p-4 sm:p-5">
  <div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter status tagihan">
    {#each tabs as tab (tab.value)}
      <button
        type="button"
        class="min-h-9 rounded-lg px-3 text-xs font-bold transition {status === tab.value ? 'bg-forest text-paper' : 'bg-ivory text-muted hover:text-ink'}"
        aria-pressed={status === tab.value}
        onclick={() => pickStatus(tab.value)}
      >
        {tab.label}
      </button>
    {/each}
  </div>

  <div class="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-12 lg:items-end">
    <div class="lg:col-span-3">
      <label class="label" for="inv-from">Jatuh tempo dari</label>
      <input id="inv-from" class="input" type="date" bind:value={from} onchange={() => void reload()} />
    </div>
    <div class="lg:col-span-3">
      <label class="label" for="inv-to">Sampai</label>
      <input id="inv-to" class="input" type="date" bind:value={to} onchange={() => void reload()} />
    </div>
    <form class="lg:col-span-5" onsubmit={search}>
      <label class="label" for="inv-q">Cari</label>
      <div class="flex gap-2">
        <input id="inv-q" class="input" type="search" placeholder="Kode tagihan, pesanan, pelanggan, kavling" bind:value={q} />
        <button type="submit" class="btn btn-secondary shrink-0 px-3" aria-label="Cari tagihan"><Icon name="search" size={17} /></button>
      </div>
    </form>
    <div class="lg:col-span-1">
      <button type="button" class="btn btn-secondary w-full px-3" onclick={resetFilters} disabled={!hasFilter || loading} title="Reset filter">
        <Icon name="refresh" size={16} />
      </button>
    </div>
  </div>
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
      icon="invoice"
      title={hasFilter ? "Tidak ada tagihan yang cocok" : "Belum ada tagihan"}
      message={hasFilter
        ? "Longgarkan filter status, tanggal, atau kata kunci untuk melihat tagihan lain."
        : "Tagihan terbit otomatis saat pesanan dibuat, baik skema bayar penuh maupun cicilan."}
    >
      {#if hasFilter}
        <button type="button" class="btn btn-secondary" onclick={resetFilters}>Reset filter</button>
      {/if}
      <a href="/app/pemesanan/baru" class="btn btn-primary"><Icon name="plus" size={16} /> Buat pesanan</a>
    </EmptyState>
  </div>
{:else}
  <div class="table-shell mt-5 {loading ? 'opacity-60 transition-opacity' : ''}">
    <div class="table-scroll">
      <table class="data responsive">
        <thead>
          <tr>
            <th>Tagihan</th>
            <th>Pelanggan</th>
            <th>Jatuh tempo</th>
            <th class="text-right">Total</th>
            <th class="text-right">Sisa</th>
            <th>Status</th>
            <th data-label=""></th>
          </tr>
        </thead>
        <tbody>
          {#each items as item (item.id)}
            <tr>
              <td data-label="Tagihan" class="cell-block">
                <a href="/app/tagihan/{item.id}" class="tabular font-bold text-ink hover:text-forest">{item.code}</a>
                <p class="mt-0.5 text-xs font-semibold text-muted">{label(item)} · {item.order.code} · {item.plotCode}</p>
              </td>
              <td data-label="Pelanggan">
                <div class="text-left sm:text-right">
                  <p class="font-semibold text-ink">{item.customer.fullName}</p>
                  <p class="text-xs text-muted">{item.customer.phone}</p>
                </div>
              </td>
              <td data-label="Jatuh tempo">
                <div class="text-left sm:text-right">
                  <p class="font-semibold text-ink">{formatDate(item.dueDate)}</p>
                  {#if item.status === "overdue" && item.daysOverdue > 0}
                    <p class="text-xs font-semibold text-clay">{item.daysOverdue} hari lewat tempo</p>
                  {/if}
                </div>
              </td>
              <td data-label="Total" class="num font-semibold">{formatMoney(item.totalAmount)}</td>
              <td data-label="Sisa" class="num font-bold {item.status === 'void' ? 'text-muted' : item.remaining > 0 ? 'text-ink' : 'text-muted'}">
                {item.status === "void" ? "—" : formatMoney(item.remaining)}
              </td>
              <td data-label="Status"><StatusBadge kind="invoice" value={item.status} /></td>
              <td data-label="" class="text-right">
                <a href="/app/tagihan/{item.id}" class="btn btn-secondary btn-sm min-h-9">Buka</a>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </div>
  <p class="mt-3 text-xs font-semibold text-muted">{items.length} tagihan ditampilkan</p>
{/if}

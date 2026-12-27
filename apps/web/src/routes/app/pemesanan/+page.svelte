<script lang="ts">
  import { api, errorMessage } from "$lib/api";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import StatusBadge from "$lib/components/StatusBadge.svelte";
  import { canOperate, formatDate, formatDateTime, formatMoney, relativeDays } from "$lib/format";
  import { toastError, toastSuccess } from "$lib/toast.svelte";
  import type { OrderListItem, RequestsPayload } from "$lib/types";

  let { data } = $props();

  let canEdit = $derived(canOperate(data.user.role));
  let tab = $state<"pesanan" | "permintaan">(data.filters.tab === "permintaan" ? "permintaan" : "pesanan");
  let status = $state(data.filters.status);
  let q = $state(data.filters.q);

  let orders = $state<OrderListItem[]>(data.orders);
  let requests = $state<RequestsPayload>(data.requests);
  let loading = $state(false);
  let loadError = $state("");
  let requestBusy = $state("");

  const orderTabs = [
    { value: "", label: "Semua" },
    { value: "booking", label: "Booking" },
    { value: "active", label: "Aktif" },
    { value: "completed", label: "Selesai" },
    { value: "cancelled", label: "Dibatalkan" },
    { value: "expired", label: "Kedaluwarsa" },
  ];
  const requestTabs = [
    { value: "all", label: "Semua" },
    { value: "new", label: "Baru" },
    { value: "contacted", label: "Dihubungi" },
    { value: "closed", label: "Ditutup" },
    { value: "converted", label: "Dikonversi" },
  ];

  function currentQuery(): string {
    const qs = new URLSearchParams();
    if (tab === "permintaan") {
      qs.set("tab", "permintaan");
      if (status && status !== "all") qs.set("status", status);
    } else {
      if (status) qs.set("status", status);
      if (q.trim()) qs.set("q", q.trim());
    }
    return qs.toString();
  }

  function syncUrl() {
    const query = currentQuery();
    history.replaceState(history.state, "", query ? `/app/pemesanan?${query}` : "/app/pemesanan");
  }

  async function reloadOrders() {
    loading = true;
    loadError = "";
    try {
      const qs = new URLSearchParams();
      if (status) qs.set("status", status);
      if (q.trim()) qs.set("q", q.trim());
      const result = await api<{ items: OrderListItem[] }>(`/orders${qs.toString() ? `?${qs.toString()}` : ""}`);
      orders = result.items;
      syncUrl();
    } catch (error) {
      loadError = errorMessage(error, "Daftar pesanan gagal dimuat.");
    } finally {
      loading = false;
    }
  }

  async function reloadRequests() {
    loading = true;
    loadError = "";
    try {
      const qs = new URLSearchParams();
      if (status && status !== "all") qs.set("status", status);
      const result = await api<RequestsPayload>(`/requests${qs.toString() ? `?${qs.toString()}` : "?status=all"}`);
      requests = result;
      syncUrl();
    } catch (error) {
      loadError = errorMessage(error, "Daftar permintaan gagal dimuat.");
    } finally {
      loading = false;
    }
  }

  function switchTab(next: "pesanan" | "permintaan") {
    if (tab === next) return;
    tab = next;
    status = next === "permintaan" ? "all" : "";
    void (next === "permintaan" ? reloadRequests() : reloadOrders());
  }

  function pickStatus(value: string) {
    status = value;
    void (tab === "permintaan" ? reloadRequests() : reloadOrders());
  }

  function searchOrders(event: SubmitEvent) {
    event.preventDefault();
    void reloadOrders();
  }

  async function updateRequest(id: string, nextStatus: "contacted" | "closed") {
    requestBusy = id;
    loadError = "";
    try {
      await api(`/requests/${id}`, { method: "PATCH", body: { status: nextStatus } });
      toastSuccess("Status permintaan diperbarui", nextStatus === "contacted" ? "Ditandai sudah dihubungi." : "Permintaan ditutup.");
      await reloadRequests();
    } catch (error) {
      toastError("Gagal memperbarui permintaan", errorMessage(error));
    } finally {
      requestBusy = "";
    }
  }

  let totalOutstanding = $derived(orders.reduce((sum, order) => sum + (order.status === "booking" || order.status === "active" ? order.outstanding : 0), 0));
</script>

<svelte:head><title>Pemesanan · Pusara</title></svelte:head>

<header class="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
  <div>
    <p class="eyebrow">Operasional</p>
    <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Pemesanan</h1>
    <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
      Satu pesanan untuk satu kavling. Booking berstatus kedaluwarsa otomatis bila uang muka atau pembayaran penuh tidak masuk sebelum batas waktu.
    </p>
  </div>
  {#if canEdit}
    <a href="/app/pemesanan/baru" class="btn btn-primary shrink-0"><Icon name="plus" size={17} /> Buat pesanan</a>
  {/if}
</header>

<!-- Tab utama -->
<div class="mt-6 flex flex-wrap items-center justify-between gap-3">
  <div class="inline-flex rounded-xl border border-line bg-paper p-1" role="tablist" aria-label="Jenis data">
    <button
      type="button"
      role="tab"
      aria-selected={tab === "pesanan"}
      class="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-bold transition {tab === 'pesanan' ? 'bg-forest text-paper' : 'text-muted hover:text-ink'}"
      onclick={() => switchTab("pesanan")}
    >
      <Icon name="orders" size={16} /> Pesanan
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={tab === "permintaan"}
      class="inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-bold transition {tab === 'permintaan' ? 'bg-forest text-paper' : 'text-muted hover:text-ink'}"
      onclick={() => switchTab("permintaan")}
    >
      <Icon name="clipboard" size={16} /> Permintaan publik
      {#if requests.counts.new > 0}
        <span class="rounded-full {tab === 'permintaan' ? 'bg-brass text-white' : 'bg-brass-soft text-brass-dark'} px-2 py-0.5 text-[0.6875rem] font-extrabold">{requests.counts.new}</span>
      {/if}
    </button>
  </div>
  {#if tab === "pesanan" && orders.length > 0}
    <p class="text-xs font-semibold text-muted">
      Total sisa tagihan pesanan berjalan: <strong class="tabular text-ink">{formatMoney(totalOutstanding)}</strong>
    </p>
  {/if}
</div>

{#if tab === "pesanan"}
  <div class="panel mt-4 p-4 sm:p-5">
    <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
      <div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter status pesanan">
        {#each orderTabs as item (item.value)}
          <button
            type="button"
            class="min-h-9 rounded-lg px-3 text-xs font-bold transition {status === item.value ? 'bg-forest text-paper' : 'bg-ivory text-muted hover:text-ink'}"
            aria-pressed={status === item.value}
            onclick={() => pickStatus(item.value)}
          >
            {item.label}
          </button>
        {/each}
      </div>
      <form class="flex w-full gap-2 lg:max-w-sm" onsubmit={searchOrders}>
        <label class="sr-only" for="order-search">Cari pesanan</label>
        <input id="order-search" class="input" type="search" placeholder="Kode pesanan, pelanggan, kavling" bind:value={q} />
        <button type="submit" class="btn btn-secondary shrink-0" aria-label="Cari pesanan"><Icon name="search" size={17} /></button>
      </form>
    </div>
  </div>

  {#if loadError}
    <div class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay">
      <span>{loadError}</span>
      <button type="button" class="btn btn-quiet-danger btn-sm" onclick={() => void reloadOrders()}>Coba lagi</button>
    </div>
  {/if}

  {#if orders.length === 0}
    <div class="mt-5">
      <EmptyState
        icon="orders"
        title="Belum ada pesanan"
        message={status || q.trim() ? "Tidak ada pesanan yang cocok dengan filter. Coba longgarkan filter." : "Pesanan dibuat dari kavling tersedia dan pelanggan terdaftar atau pelanggan baru."}
      >
        {#if canEdit}
          <a href="/app/pemesanan/baru" class="btn btn-primary"><Icon name="plus" size={16} /> Buat pesanan</a>
        {/if}
      </EmptyState>
    </div>
  {:else}
    <div class="table-shell mt-5 {loading ? 'opacity-60 transition-opacity' : ''}">
      <div class="table-scroll">
        <table class="data responsive">
          <thead>
            <tr>
              <th>Pesanan</th>
              <th>Pelanggan</th>
              <th>Kavling</th>
              <th>Skema</th>
              <th class="text-right">Total</th>
              <th class="text-right">Sisa</th>
              <th>Tagihan</th>
              <th>Status</th>
              <th data-label=""></th>
            </tr>
          </thead>
          <tbody>
            {#each orders as order (order.id)}
              <tr>
                <td data-label="Pesanan" class="cell-block">
                  <a href="/app/pemesanan/{order.id}" class="font-bold text-ink hover:text-forest">{order.code}</a>
                  <p class="mt-0.5 text-xs font-semibold text-muted">{formatDate(order.createdAt)}</p>
                  {#if order.status === "booking" && order.expiresAt}
                    <p class="mt-0.5 text-xs font-semibold text-brass-dark">s.d. {formatDateTime(order.expiresAt)}</p>
                  {/if}
                </td>
                <td data-label="Pelanggan">
                  <div class="text-left sm:text-right">
                    <p class="font-semibold text-ink">{order.customer.fullName}</p>
                    <p class="text-xs text-muted">{order.customer.phone}</p>
                  </div>
                </td>
                <td data-label="Kavling">
                  <div class="text-left sm:text-right">
                    <p class="font-semibold text-ink">{order.plot.code}</p>
                    <p class="text-xs text-muted">{order.plotTypeName}</p>
                  </div>
                </td>
                <td data-label="Skema">{order.scheme === "full" ? "Penuh" : "Cicilan"}</td>
                <td data-label="Total" class="num font-semibold">{formatMoney(order.totalAmount)}</td>
                <td data-label="Sisa" class="num font-bold {order.outstanding > 0 ? 'text-ink' : 'text-muted'}">{formatMoney(order.outstanding)}</td>
                <td data-label="Tagihan">
                  <span class="tabular font-semibold">{order.paidInvoiceCount}/{order.invoiceCount} lunas</span>
                  {#if order.nextDueDate}<span class="block text-xs text-muted">jatuh tempo {formatDate(order.nextDueDate)}</span>{/if}
                </td>
                <td data-label="Status"><StatusBadge kind="order" value={order.status} /></td>
                <td data-label="" class="text-right"><a href="/app/pemesanan/{order.id}" class="btn btn-secondary btn-sm min-h-9">Buka</a></td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </div>
    <p class="mt-3 text-xs font-semibold text-muted">{orders.length} pesanan ditampilkan</p>
  {/if}
{:else}
  <div class="panel mt-4 p-4 sm:p-5">
    <div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter status permintaan">
      {#each requestTabs as item (item.value)}
        <button
          type="button"
          class="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition {status === item.value ? 'bg-forest text-paper' : 'bg-ivory text-muted hover:text-ink'}"
          aria-pressed={status === item.value}
          onclick={() => pickStatus(item.value)}
        >
          {item.label}
          <span class="tabular opacity-75">{requests.counts[item.value as keyof RequestsPayload["counts"]] ?? 0}</span>
        </button>
      {/each}
    </div>
  </div>

  {#if loadError}
    <div class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay">
      <span>{loadError}</span>
      <button type="button" class="btn btn-quiet-danger btn-sm" onclick={() => void reloadRequests()}>Coba lagi</button>
    </div>
  {/if}

  {#if requests.items.length === 0}
    <div class="mt-5">
      <EmptyState icon="clipboard" title="Tidak ada permintaan" message="Permintaan dari halaman publik akan muncul di sini untuk ditindaklanjuti." />
    </div>
  {:else}
    <div class="mt-5 grid gap-4 {loading ? 'opacity-60 transition-opacity' : ''}">
      {#each requests.items as request (request.id)}
        <article class="panel p-5">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="tabular text-xs font-extrabold tracking-wider text-muted">{request.code}</span>
                <StatusBadge kind="request" value={request.status} />
                <span class="text-xs font-semibold text-muted">{relativeDays(request.createdAt)}</span>
              </div>
              <h2 class="mt-2 font-display text-xl font-semibold text-ink">{request.name}</h2>
              <div class="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-semibold text-ink">
                <span class="inline-flex items-center gap-1.5"><Icon name="phone" size={15} class="text-muted" /> {request.phone}</span>
                {#if request.email}
                  <span class="inline-flex items-center gap-1.5"><Icon name="mail" size={15} class="text-muted" /> {request.email}</span>
                {/if}
                {#if request.plot}
                  <span class="inline-flex items-center gap-1.5"><Icon name="map" size={15} class="text-muted" /> Kavling {request.plot.code}</span>
                {:else}
                  <span class="inline-flex items-center gap-1.5 text-muted"><Icon name="map" size={15} /> Tanpa kavling tertentu</span>
                {/if}
              </div>
              {#if request.message}
                <p class="mt-3 max-w-2xl rounded-lg bg-ivory/70 px-3.5 py-2.5 text-sm leading-relaxed text-ink">{request.message}</p>
              {/if}
            </div>

            <div class="flex flex-wrap items-center gap-2">
              {#if request.convertedOrder}
                <a href="/app/pemesanan/{request.convertedOrder.id}" class="btn btn-quiet-forest btn-sm">
                  <Icon name="orders" size={15} /> {request.convertedOrder.code}
                </a>
              {:else if canEdit && request.status !== "closed"}
                <a
                  href="/app/pemesanan/baru?requestId={request.id}"
                  class="btn btn-primary btn-sm"
                >
                  <Icon name="plus" size={15} /> Jadikan pesanan
                </a>
              {/if}
              {#if canEdit && request.status === "new"}
                <button type="button" class="btn btn-secondary btn-sm" onclick={() => updateRequest(request.id, "contacted")} disabled={requestBusy === request.id}>
                  <Icon name="phone" size={15} /> Sudah dihubungi
                </button>
              {/if}
              {#if canEdit && (request.status === "new" || request.status === "contacted")}
                <button type="button" class="btn btn-ghost btn-sm text-clay hover:bg-clay-soft" onclick={() => updateRequest(request.id, "closed")} disabled={requestBusy === request.id}>
                  Tutup
                </button>
              {/if}
            </div>
          </div>
        </article>
      {/each}
    </div>
  {/if}
{/if}

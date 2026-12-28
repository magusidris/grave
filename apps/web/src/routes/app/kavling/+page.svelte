<script lang="ts">
  import { api, ApiError, errorMessage } from "$lib/api";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import Modal from "$lib/components/Modal.svelte";
  import StatusBadge from "$lib/components/StatusBadge.svelte";
  import {
    canOperate,
    formatDate,
    formatDateTime,
    formatInputDate,
    formatMoney,
    INVOICE_KIND_LABEL,
    PLOT_BILLING_STATE,
    PLOT_DISPLAY_STATUS,
  } from "$lib/format";
  import { toastSuccess } from "$lib/toast.svelte";
  import type { ClusterItem, PlotDetail, PlotItem, PlotTypeItem } from "$lib/types";

  let { data } = $props();

  let user = $derived(data.user);
  let canEdit = $derived(canOperate(user.role));

  let clusterId = $state(data.filters.clusterId);
  let blockId = $state(data.filters.blockId);
  let typeId = $state(data.filters.typeId);
  let stateFilter = $state(data.filters.state ?? "");
  let q = $state(data.filters.q);

  let plots = $state<PlotItem[]>(data.plots);
  let clusters = $state<ClusterItem[]>(data.clusters);
  let plotTypes = $state<PlotTypeItem[]>(data.plotTypes);
  let loading = $state(false);
  let loadError = $state("");

  let activeTypes = $derived(plotTypes.filter((type) => type.isActive));
  let selectedCluster = $derived(clusters.find((cluster) => cluster.id === clusterId) ?? null);
  let blockOptions = $derived(selectedCluster?.blocks ?? clusters.flatMap((cluster) => cluster.blocks));
  let hasFilter = $derived(Boolean(clusterId || blockId || typeId || stateFilter || q));

  let counts = $derived.by(() => {
    const result: Record<string, number> = { available: 0, reserved: 0, payment: 0, paid: 0, blocked: 0 };
    for (const plot of plots) result[plot.displayStatus] = (result[plot.displayStatus] ?? 0) + 1;
    return result;
  });

  let groups = $derived.by(() => {
    const result: { cluster: PlotItem["cluster"]; blocks: { block: PlotItem["block"]; plots: PlotItem[] }[] }[] = [];
    for (const plot of plots) {
      let clusterGroup = result.find((group) => group.cluster.id === plot.cluster.id);
      if (!clusterGroup) {
        clusterGroup = { cluster: plot.cluster, blocks: [] };
        result.push(clusterGroup);
      }
      let blockGroup = clusterGroup.blocks.find((group) => group.block.id === plot.block.id);
      if (!blockGroup) {
        blockGroup = { block: plot.block, plots: [] };
        clusterGroup.blocks.push(blockGroup);
      }
      blockGroup.plots.push(plot);
    }
    return result;
  });

  function queryString(): string {
    const qs = new URLSearchParams();
    if (clusterId) qs.set("clusterId", clusterId);
    if (blockId) qs.set("blockId", blockId);
    if (typeId) qs.set("typeId", typeId);
    if (stateFilter) qs.set("state", stateFilter);
    if (q.trim()) qs.set("q", q.trim());
    return qs.toString();
  }

  function syncUrl() {
    const query = queryString();
    history.replaceState(history.state, "", query ? `/app/kavling?${query}` : "/app/kavling");
  }

  async function reloadList() {
    loading = true;
    loadError = "";
    try {
      const query = queryString();
      const [plotResult, clusterResult] = await Promise.all([
        api<{ items: PlotItem[] }>(`/plots${query ? `?${query}` : ""}`),
        api<{ items: ClusterItem[] }>("/clusters"),
      ]);
      plots = plotResult.items;
      clusters = clusterResult.items;
      syncUrl();
    } catch (error) {
      loadError = errorMessage(error, "Daftar kavling gagal dimuat.");
    } finally {
      loading = false;
    }
  }

  function onClusterChange(event: Event) {
    clusterId = (event.currentTarget as HTMLSelectElement).value;
    blockId = "";
    void reloadList();
  }

  function resetFilters() {
    clusterId = "";
    blockId = "";
    typeId = "";
    stateFilter = "";
    q = "";
    void reloadList();
  }

  function search(event: SubmitEvent) {
    event.preventDefault();
    void reloadList();
  }

  /* ---------- Detail kavling ---------- */
  let detailOpen = $state(false);
  let detailLoading = $state(false);
  let detail = $state<PlotDetail | null>(null);

  let blockReason = $state("");
  let blockError = $state("");
  let nextTypeId = $state("");
  let typeError = $state("");
  let busy = $state<"" | "block" | "unblock" | "type">("");

  let burialForm = $state({
    deceasedName: "",
    deceasedNik: "",
    birthDate: "",
    deathDate: formatInputDate(),
    burialDate: formatInputDate(),
    notes: "",
  });
  let burialErrors = $state<Record<string, string | undefined>>({});
  let burialError = $state("");
  let burialBusy = $state(false);

  async function openDetail(plot: PlotItem) {
    detailOpen = true;
    detail = null;
    detailLoading = true;
    blockReason = "";
    blockError = "";
    typeError = "";
    burialErrors = {};
    burialError = "";
    const today = formatInputDate();
    burialForm = { deceasedName: "", deceasedNik: "", birthDate: "", deathDate: today, burialDate: today, notes: "" };
    try {
      const result = await api<PlotDetail>(`/plots/${plot.id}`);
      detail = result;
      nextTypeId = result.plot.type.id;
    } catch (error) {
      blockError = errorMessage(error, "Detail kavling gagal dimuat.");
      detailOpen = false;
    } finally {
      detailLoading = false;
    }
  }

  function closeDetail() {
    if (busy || burialBusy) return;
    detailOpen = false;
    detail = null;
  }

  async function refreshDetail() {
    if (!detail) return;
    const result = await api<PlotDetail>(`/plots/${detail.plot.id}`);
    detail = result;
    nextTypeId = result.plot.type.id;
  }

  async function blockPlot() {
    if (!detail) return;
    blockError = "";
    if (blockReason.trim().length < 3) {
      blockError = "Alasan blokir minimal 3 karakter.";
      return;
    }
    busy = "block";
    try {
      await api(`/plots/${detail.plot.id}`, { method: "PATCH", body: { action: "block", reason: blockReason.trim() } });
      toastSuccess("Kavling diblokir", `${detail.plot.code} tidak dapat dipesan sampai blokir dibuka.`);
      blockReason = "";
      await Promise.all([refreshDetail(), reloadList()]);
    } catch (error) {
      blockError = errorMessage(error);
    } finally {
      busy = "";
    }
  }

  async function unblockPlot() {
    if (!detail) return;
    blockError = "";
    busy = "unblock";
    try {
      await api(`/plots/${detail.plot.id}`, { method: "PATCH", body: { action: "unblock" } });
      toastSuccess("Blokir dibuka", `${detail.plot.code} kembali tersedia.`);
      await Promise.all([refreshDetail(), reloadList()]);
    } catch (error) {
      blockError = errorMessage(error);
    } finally {
      busy = "";
    }
  }

  async function changeType() {
    if (!detail) return;
    typeError = "";
    if (!nextTypeId || nextTypeId === detail.plot.type.id) {
      typeError = "Pilih tipe kavling yang berbeda.";
      return;
    }
    busy = "type";
    try {
      await api(`/plots/${detail.plot.id}`, { method: "PATCH", body: { plotTypeId: nextTypeId } });
      toastSuccess("Tipe kavling diubah", `${detail.plot.code} kini bertipe ${activeTypes.find((type) => type.id === nextTypeId)?.name ?? ""}.`);
      await Promise.all([refreshDetail(), reloadList()]);
    } catch (error) {
      typeError = errorMessage(error);
    } finally {
      busy = "";
    }
  }

  async function submitBurial(event: SubmitEvent) {
    event.preventDefault();
    if (!detail) return;
    burialError = "";
    const errors: Record<string, string | undefined> = {};
    if (burialForm.deceasedName.trim().length < 2) errors.deceasedName = "Nama almarhum minimal 2 karakter.";
    if (!burialForm.deathDate) errors.deathDate = "Tanggal wafat wajib diisi.";
    if (!burialForm.burialDate) errors.burialDate = "Tanggal pemakaman wajib diisi.";
    if (burialForm.deathDate && burialForm.burialDate && burialForm.burialDate < burialForm.deathDate) {
      errors.burialDate = "Tanggal pemakaman tidak boleh sebelum tanggal wafat.";
    }
    if (burialForm.birthDate && burialForm.deathDate && burialForm.birthDate > burialForm.deathDate) {
      errors.birthDate = "Tanggal lahir harus sebelum tanggal wafat.";
    }
    burialErrors = errors;
    if (Object.keys(errors).length > 0) return;

    burialBusy = true;
    try {
      const payload: Record<string, unknown> = {
        deceasedName: burialForm.deceasedName.trim(),
        deathDate: burialForm.deathDate,
        burialDate: burialForm.burialDate,
      };
      if (burialForm.deceasedNik.trim()) payload.deceasedNik = burialForm.deceasedNik.trim();
      if (burialForm.birthDate) payload.birthDate = burialForm.birthDate;
      if (burialForm.notes.trim()) payload.notes = burialForm.notes.trim();
      await api(`/plots/${detail.plot.id}/burials`, { method: "POST", body: payload });
      toastSuccess("Pemakaman dicatat", `Catatan pemakaman kavling ${detail.plot.code} tersimpan.`);
      await Promise.all([refreshDetail(), reloadList()]);
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) mapped[item.path] = item.message;
        burialErrors = mapped;
        burialError = error.errors.length ? "" : error.message;
      } else {
        burialError = errorMessage(error);
      }
    } finally {
      burialBusy = false;
    }
  }

  /* ---------- Tambah kavling (batch) ---------- */
  let batchOpen = $state(false);
  let batchForm = $state({ blockId: "", plotTypeId: "", count: "1" });
  let batchErrors = $state<Record<string, string | undefined>>({});
  let batchError = $state("");
  let batchBusy = $state(false);

  let batchBlock = $derived(
    clusters.flatMap((cluster) =>
      cluster.blocks.map((block) => ({
        id: block.id,
        label: `${cluster.name} · Blok ${block.name}`,
        remaining: block.capacity - block.plotCount,
        capacity: block.capacity,
        plotCount: block.plotCount,
      })),
    ),
  );
  let selectedBatchBlock = $derived(batchBlock.find((block) => block.id === batchForm.blockId) ?? null);

  function openBatch() {
    batchForm = { blockId: "", plotTypeId: activeTypes[0]?.id ?? "", count: "1" };
    batchErrors = {};
    batchError = "";
    batchOpen = true;
  }

  function closeBatch() {
    if (batchBusy) return;
    batchOpen = false;
  }

  async function submitBatch(event: SubmitEvent) {
    event.preventDefault();
    batchError = "";
    const errors: Record<string, string | undefined> = {};
    if (!batchForm.blockId) errors.blockId = "Pilih blok tujuan.";
    if (!batchForm.plotTypeId) errors.plotTypeId = "Pilih tipe kavling.";
    const count = Number(batchForm.count);
    if (!Number.isInteger(count) || count < 1 || count > 200) errors.count = "Jumlah harus bilangan bulat 1–200.";
    else if (selectedBatchBlock && count > selectedBatchBlock.remaining) {
      errors.count = `Blok ini hanya dapat menampung ${Math.max(selectedBatchBlock.remaining, 0)} kavling lagi.`;
    }
    batchErrors = errors;
    if (Object.keys(errors).length > 0) return;

    batchBusy = true;
    try {
      const result = await api<{ created: number; plots: { code: string }[] }>("/plots/batch", {
        method: "POST",
        body: { blockId: batchForm.blockId, plotTypeId: batchForm.plotTypeId, count },
      });
      toastSuccess("Kavling ditambahkan", `${result.created} kavling dibuat (${result.plots[0]?.code}–${result.plots[result.plots.length - 1]?.code}).`);
      batchOpen = false;
      await reloadList();
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) mapped[item.path] = item.message;
        batchErrors = mapped;
        batchError = error.errors.length ? "" : error.message;
      } else {
        batchError = errorMessage(error);
      }
    } finally {
      batchBusy = false;
    }
  }

  const statusTabs = [
    { value: "", label: "Semua" },
    { value: "available", label: "Tersedia" },
    { value: "reserved", label: "Dipesan" },
    { value: "payment", label: "Proses Pembayaran" },
    { value: "paid", label: "Lunas" },
    { value: "blocked", label: "Diblokir" },
  ];

  function shortLabel(plot: PlotItem): string {
    return String(plot.sequence).padStart(3, "0");
  }

  /** Satu blok = 2 kolom vertikal x 10 kavling (001–010 Medium, 011–020 Large), dibaca atas ke bawah. */
  function plotColumns(blockPlots: PlotItem[]): { index: number; label: string; plots: PlotItem[] }[] {
    const buckets = new Map<number, PlotItem[]>();
    for (const plot of blockPlots) {
      const column = Math.max(0, Math.floor((plot.sequence - 1) / 10));
      const list = buckets.get(column) ?? [];
      list.push(plot);
      buckets.set(column, list);
    }
    return [...buckets.entries()]
      .sort(([a], [b]) => a - b)
      .map(([column, columnPlots]) => {
        const sorted = [...columnPlots].sort((a, b) => a.sequence - b.sequence);
        const names = [...new Set(sorted.map((plot) => plot.type.name))];
        const typeLabel = names.length === 1 ? ` · ${names[0]}` : "";
        return { index: column + 1, label: `Kolom ${column + 1}${typeLabel}`, plots: sorted };
      });
  }

  function billingStateKey(value: string): string {
    if (value === "paid" || value === "payment") return value;
    return value === "partial" ? "reserved" : "blocked";
  }
</script>

<svelte:head><title>Kavling | Pusara</title></svelte:head>

<header class="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
  <div>
    <p class="eyebrow">Operasional</p>
    <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Peta kavling</h1>
    <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
      Klik kavling untuk melihat detail, memblokir, mengganti tipe, atau mencatat pemakaman. Status berubah otomatis mengikuti pembayaran dan sapuan billing.
    </p>
  </div>
  {#if canEdit}
    <button type="button" class="btn btn-primary shrink-0" onclick={openBatch}>
      <Icon name="plus" size={17} /> Tambah kavling
    </button>
  {/if}
</header>

<!-- Ringkasan status -->
<section class="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" aria-label="Ringkasan status kavling">
  {#each [
    { key: "available", label: "Tersedia", icon: "check" as const, tone: "text-forest bg-forest-soft" },
    { key: "reserved", label: "Dipesan", icon: "clock" as const, tone: "text-brass-dark bg-brass-soft" },
    { key: "payment", label: "Proses Pembayaran", icon: "wallet" as const, tone: "text-sky-ink bg-sky-soft" },
    { key: "paid", label: "Lunas", icon: "shield" as const, tone: "text-sage-ink bg-forest-soft" },
    { key: "blocked", label: "Diblokir", icon: "block" as const, tone: "text-muted bg-soft" },
  ] as item}
    <div class="panel flex items-center gap-3 p-4">
      <span class="flex size-10 shrink-0 items-center justify-center rounded-lg {item.tone}"><Icon name={item.icon} size={18} /></span>
      <div>
        <p class="tabular font-display text-2xl leading-none font-semibold text-ink">{counts[item.key] ?? 0}</p>
        <p class="mt-1 text-xs font-semibold text-muted">{item.label}</p>
      </div>
    </div>
  {/each}
</section>

<!-- Filter -->
<div class="panel mt-5 p-4 sm:p-5">
  <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-12 lg:items-end">
    <div class="lg:col-span-3">
      <label class="label" for="kv-cluster">Klaster</label>
      <select id="kv-cluster" class="select" value={clusterId} onchange={onClusterChange}>
        <option value="">Semua klaster</option>
        {#each clusters as cluster (cluster.id)}
          <option value={cluster.id}>{cluster.name}</option>
        {/each}
      </select>
    </div>
    <div class="lg:col-span-2">
      <label class="label" for="kv-block">Blok</label>
      <select id="kv-block" class="select" bind:value={blockId} onchange={() => void reloadList()}>
        <option value="">Semua blok</option>
        {#each blockOptions as block (block.id)}
          <option value={block.id}>Blok {block.name}</option>
        {/each}
      </select>
    </div>
    <div class="lg:col-span-2">
      <label class="label" for="kv-type">Tipe</label>
      <select id="kv-type" class="select" bind:value={typeId} onchange={() => void reloadList()}>
        <option value="">Semua tipe</option>
        {#each plotTypes as type (type.id)}
          <option value={type.id}>{type.name}</option>
        {/each}
      </select>
    </div>
    <form class="lg:col-span-4" onsubmit={search}>
      <label class="label" for="kv-q">Cari</label>
      <div class="flex gap-2">
        <input id="kv-q" class="input" type="search" placeholder="Kode kavling atau nama pelanggan" bind:value={q} />
        <button type="submit" class="btn btn-secondary shrink-0 px-3" aria-label="Cari kavling"><Icon name="search" size={17} /></button>
      </div>
    </form>
    <div class="lg:col-span-1">
      <button type="button" class="btn btn-secondary w-full px-3" onclick={resetFilters} disabled={!hasFilter || loading} title="Reset filter">
        <Icon name="refresh" size={16} />
      </button>
    </div>
  </div>

  <div class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
    <div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter status">
      {#each statusTabs as tab (tab.value)}
        <button
          type="button"
          class="min-h-9 rounded-lg px-3 text-xs font-bold transition {stateFilter === tab.value ? 'bg-forest text-paper' : 'bg-ivory text-muted hover:text-ink'}"
          aria-pressed={stateFilter === tab.value}
          onclick={() => {
            stateFilter = tab.value;
            void reloadList();
          }}
        >
          {tab.label}
        </button>
      {/each}
    </div>
    <div class="flex flex-wrap gap-x-4 gap-y-1.5 text-xs font-semibold text-muted">
      <span class="inline-flex items-center gap-1.5"><span class="legend-dot border-forest/25 bg-paper"></span> Tersedia</span>
      <span class="inline-flex items-center gap-1.5"><span class="legend-dot border-brass/35 bg-brass-soft"></span> Dipesan</span>
      <span class="inline-flex items-center gap-1.5"><span class="legend-dot border-sky-ink/40 bg-sky-soft"></span> Proses Pembayaran</span>
      <span class="inline-flex items-center gap-1.5"><span class="legend-dot border-forest bg-forest"></span> Lunas</span>
      <span class="inline-flex items-center gap-1.5"><span class="legend-dot border-line bg-soft"></span> Diblokir</span>
    </div>
  </div>
</div>

{#if loadError}
  <div class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay">
    <span>{loadError}</span>
    <button type="button" class="btn btn-quiet-danger btn-sm" onclick={() => void reloadList()}>Coba lagi</button>
  </div>
{/if}

<!-- Peta -->
{#if loading && plots.length === 0}
  <div class="mt-6 space-y-4">
    {#each Array(3) as _, i (i)}
      <div class="panel p-5">
        <div class="skeleton h-5 w-36"></div>
        <div class="mt-4 grid grid-cols-2 gap-2 sm:gap-3">
          {#each Array(2) as _, col (col)}
            <div class="space-y-2">
              {#each Array(10) as _, j (j)}<div class="skeleton h-12"></div>{/each}
            </div>
          {/each}
        </div>
      </div>
    {/each}
  </div>
{:else if plots.length === 0}
  <div class="mt-6">
    <EmptyState
      icon="map"
      title={hasFilter ? "Tidak ada kavling yang cocok" : "Belum ada kavling di lokasi ini"}
      message={hasFilter
        ? "Longgarkan filter atau reset untuk melihat seluruh kavling."
        : "Tambahkan kavling ke blok yang sudah dibuat, atau buat klaster dan blok di Pengaturan."}
    >
      {#if hasFilter}
        <button type="button" class="btn btn-secondary" onclick={resetFilters}>Reset filter</button>
      {/if}
      {#if canEdit}
        <button type="button" class="btn btn-primary" onclick={openBatch}><Icon name="plus" size={16} /> Tambah kavling</button>
      {/if}
    </EmptyState>
  </div>
{:else}
  <div class="mt-6 space-y-6 {loading ? 'opacity-60 transition-opacity' : ''}">
    {#each groups as group (group.cluster.id)}
      <section class="panel overflow-hidden">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-ivory/50 px-5 py-3.5">
          <div class="flex items-center gap-3">
            <span class="flex size-9 items-center justify-center rounded-lg bg-forest font-display text-xs font-semibold text-paper">{group.cluster.code}</span>
            <h2 class="font-display text-xl font-semibold text-ink">{group.cluster.name}</h2>
          </div>
          <p class="tabular text-xs font-bold text-muted">
            {group.blocks.reduce((sum, block) => sum + block.plots.length, 0)} kavling ditampilkan
          </p>
        </div>

        <div class="grid gap-6 p-5 xl:grid-cols-2">
          {#each group.blocks as blockGroup (blockGroup.block.id)}
            <div class="min-w-0">
              <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <h3 class="text-xs font-extrabold tracking-[0.14em] text-muted uppercase">
                  Blok {blockGroup.block.name}
                  <span class="ml-1.5 font-semibold tracking-normal normal-case">· {blockGroup.plots.length} dari kapasitas {blockGroup.block.capacity}</span>
                </h3>
              </div>
              <div class="grid grid-cols-2 gap-2 sm:gap-3">
                {#each plotColumns(blockGroup.plots) as column (column.index)}
                  <div class="min-w-0">
                    <p class="mb-1.5 text-[0.6875rem] font-bold text-muted">{column.label}</p>
                    <div class="grid grid-cols-1 gap-2">
                      {#each column.plots as plot (plot.id)}
                        <button
                          type="button"
                          class="plot-cell"
                          data-state={plot.displayStatus}
                          title="{plot.code} · {plot.type.name} · {PLOT_DISPLAY_STATUS[plot.displayStatus]}"
                          onclick={() => void openDetail(plot)}
                        >
                          <span class="tabular font-display text-base leading-none font-semibold">{shortLabel(plot)}</span>
                          <span class="w-full truncate text-[0.6875rem] leading-tight font-semibold opacity-80">{plot.type.name}</span>
                        </button>
                      {/each}
                    </div>
                  </div>
                {/each}
              </div>
            </div>
          {/each}
        </div>
      </section>
    {/each}
  </div>
{/if}

<!-- Modal detail kavling -->
<Modal
  open={detailOpen}
  size="wide"
  title={detail ? `Kavling ${detail.plot.code}` : "Detail kavling"}
  description={detail ? `${detail.plot.cluster.name} · Blok ${detail.plot.block.name}` : ""}
  onclose={closeDetail}
>
  {#if detailLoading || !detail}
    <div class="space-y-3">
      <div class="skeleton h-6 w-40"></div>
      <div class="skeleton h-24 w-full"></div>
      <div class="skeleton h-24 w-full"></div>
    </div>
  {:else}
    {@const plot = detail.plot}
    <div class="space-y-5">
      <!-- Ringkasan -->
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <StatusBadge kind="plotDisplay" value={plot.displayStatus} />
            {#if plot.activeOrder}
              <a href="/app/pemesanan/{plot.activeOrder.id}" class="link text-xs">Pesanan {plot.activeOrder.code}</a>
            {/if}
          </div>
          <p class="mt-2 text-sm font-semibold text-ink">
            {plot.type.name} · {plot.type.widthCm} × {plot.type.heightCm} cm · {formatMoney(plot.type.price)}
          </p>
        </div>
        {#if plot.status === "available" && canEdit}
          <a href="/app/pemesanan/baru?plotId={plot.id}" class="btn btn-primary btn-sm">
            <Icon name="plus" size={15} /> Buat pesanan
          </a>
        {/if}
      </div>

      <dl class="grid gap-3 rounded-xl border border-line bg-ivory/50 p-4 text-sm sm:grid-cols-3">
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Klaster</dt>
          <dd class="mt-0.5 font-semibold text-ink">{plot.cluster.name} ({plot.cluster.code})</dd>
        </div>
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Blok</dt>
          <dd class="mt-0.5 font-semibold text-ink">Blok {plot.block.name}</dd>
        </div>
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Tipe kavling</dt>
          <dd class="mt-0.5 font-semibold text-ink">{plot.type.name}{plot.type.isActive ? "" : " (nonaktif)"}</dd>
        </div>
        {#if plot.activeOrder}
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Pelanggan</dt>
            <dd class="mt-0.5 font-semibold text-ink">{plot.activeOrder.customerName}</dd>
          </div>
        {/if}
        {#if plot.status === "blocked"}
          <div class="sm:col-span-2">
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Alasan blokir</dt>
            <dd class="mt-0.5 font-semibold text-ink">{plot.blockReason ?? "—"}{plot.blockedAt ? ` · ${formatDate(plot.blockedAt)}` : ""}</dd>
          </div>
        {/if}
      </dl>

      {#if plot.activeOrder && plot.billing}
        {@const billing = plot.billing}
        <section class="rounded-xl border border-line p-4">
          <h3 class="font-display text-lg font-semibold text-ink">Ringkasan pembayaran</h3>
          <dl class="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Total tagihan</dt>
              <dd class="tabular mt-0.5 font-semibold text-ink">{formatMoney(billing.billedAmount)}</dd>
            </div>
            <div>
              <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Sudah dibayar</dt>
              <dd class="tabular mt-0.5 font-semibold text-ink">{formatMoney(billing.paidAmount)}</dd>
            </div>
            <div>
              <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Sisa tagihan</dt>
              <dd class="tabular mt-0.5 font-semibold text-ink">{formatMoney(billing.outstandingAmount)}</dd>
            </div>
            <div>
              <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Menunggu verifikasi</dt>
              <dd class="tabular mt-0.5 font-semibold text-ink">{formatMoney(billing.pendingAmount)}</dd>
            </div>
          </dl>
          <p class="mt-2 text-xs text-muted">
            {billing.paidInvoiceCount} dari {billing.invoiceCount} invoice lunas.
          </p>
          {#if billing.overdueAmount > 0}
            <p class="mt-3 rounded-lg border border-clay/30 bg-clay-soft px-3 py-2 text-xs font-semibold text-clay">
              Lewat tempo {formatMoney(billing.overdueAmount)}. Segera hubungi pelanggan untuk penagihan.
            </p>
          {/if}
          {#if plot.pendingPayment}
            {@const pending = plot.pendingPayment}
            <div class="mt-3 rounded-lg border border-sky-ink/25 bg-sky-soft/70 p-3.5">
              <p class="text-[0.6875rem] font-extrabold tracking-wider text-sky-ink uppercase">Pembayaran menunggu verifikasi finance</p>
              <dl class="mt-2 grid gap-x-5 gap-y-2 text-sm sm:grid-cols-2">
                <div class="flex items-center justify-between gap-3">
                  <dt class="text-muted">Nominal</dt>
                  <dd class="tabular font-bold text-ink">{formatMoney(pending.amount)}</dd>
                </div>
                <div class="flex items-center justify-between gap-3">
                  <dt class="text-muted">Metode</dt>
                  <dd class="font-semibold text-ink">{pending.methodName ?? "—"}</dd>
                </div>
                <div class="flex items-center justify-between gap-3">
                  <dt class="text-muted">Tanggal bayar</dt>
                  <dd class="font-semibold text-ink">{formatDate(pending.paidAt)}</dd>
                </div>
                <div class="flex items-center justify-between gap-3">
                  <dt class="text-muted">Dicatat</dt>
                  <dd class="font-semibold text-ink">{formatDateTime(pending.createdAt)}</dd>
                </div>
                <div class="flex items-center justify-between gap-3 sm:col-span-2">
                  <dt class="text-muted">Pembayaran · Invoice</dt>
                  <dd class="font-semibold text-ink">
                    <span class="tabular">{pending.code}</span> ·
                    <a href="/app/tagihan/{pending.invoiceId}" class="link tabular">{pending.invoiceCode}</a>
                  </dd>
                </div>
              </dl>
              <p class="mt-2 text-xs text-sky-ink">Verifikasi atau tolak dari halaman tagihan sesuai peran keuangan.</p>
            </div>
          {/if}
        </section>
      {/if}

      {#if detail.burial}
        <section class="rounded-xl border border-forest/20 bg-forest-soft/50 p-4">
          <h3 class="flex items-center gap-2 font-display text-lg font-semibold text-ink">
            <Icon name="leaf" size={18} class="text-forest" /> Catatan pemakaman
          </h3>
          <dl class="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Nama almarhum</dt>
              <dd class="mt-0.5 font-bold text-ink">{detail.burial.deceasedName}</dd>
            </div>
            {#if detail.burial.deceasedNik}
              <div>
                <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">NIK</dt>
                <dd class="tabular mt-0.5 font-semibold text-ink">{detail.burial.deceasedNik}</dd>
              </div>
            {/if}
            {#if detail.burial.birthDate}
              <div>
                <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Tanggal lahir</dt>
                <dd class="mt-0.5 font-semibold text-ink">{formatDate(detail.burial.birthDate)}</dd>
              </div>
            {/if}
            <div>
              <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Tanggal wafat</dt>
              <dd class="mt-0.5 font-semibold text-ink">{formatDate(detail.burial.deathDate)}</dd>
            </div>
            <div>
              <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Tanggal pemakaman</dt>
              <dd class="mt-0.5 font-semibold text-ink">{formatDate(detail.burial.burialDate)}</dd>
            </div>
            {#if detail.burial.notes}
              <div class="sm:col-span-2">
                <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Catatan</dt>
                <dd class="mt-0.5 leading-relaxed text-ink">{detail.burial.notes}</dd>
              </div>
            {/if}
          </dl>
        </section>
      {/if}

      <!-- Aksi operasional -->
      {#if canEdit && (plot.status === "available" || plot.status === "blocked")}
        <section class="rounded-xl border border-line p-4">
          <h3 class="font-display text-lg font-semibold text-ink">Tindakan</h3>
          <div class="mt-3 grid gap-4 sm:grid-cols-2">
            {#if plot.status === "available"}
              <div>
                <label class="label" for="block-reason">Blokir kavling</label>
                <div class="flex gap-2">
                  <input id="block-reason" class="input" type="text" maxlength="300" placeholder="Contoh: perbaikan saluran air" bind:value={blockReason} disabled={busy !== ""} />
                  <button type="button" class="btn btn-quiet-danger shrink-0" onclick={blockPlot} disabled={busy !== ""}>
                    <Icon name="block" size={16} /> {busy === "block" ? "…" : "Blokir"}
                  </button>
                </div>
                {#if blockError}<p class="field-error">{blockError}</p>{/if}
              </div>
            {:else}
              <div>
                <p class="label">Buka blokir</p>
                <button type="button" class="btn btn-quiet-forest w-full" onclick={unblockPlot} disabled={busy !== ""}>
                  <Icon name="unlock" size={16} /> {busy === "unblock" ? "Membuka…" : "Buka blokir kavling"}
                </button>
                <p class="hint">Kavling kembali tersedia dan dapat dipesan.</p>
                {#if blockError}<p class="field-error">{blockError}</p>{/if}
              </div>
            {/if}

            <div>
              <label class="label" for="plot-type">Ganti tipe kavling</label>
              <div class="flex gap-2">
                <select id="plot-type" class="select" bind:value={nextTypeId} disabled={busy !== ""}>
                  {#each activeTypes as type (type.id)}
                    <option value={type.id}>{type.name} · {formatMoney(type.price)}</option>
                  {/each}
                </select>
                <button type="button" class="btn btn-secondary shrink-0" onclick={changeType} disabled={busy !== "" || nextTypeId === plot.type.id}>
                  <Icon name="swap" size={16} /> Simpan
                </button>
              </div>
              {#if typeError}<p class="field-error">{typeError}</p>{/if}
            </div>
          </div>
          {#if plot.status === "available" && blockError}
            <p class="field-error">{blockError}</p>
          {/if}
        </section>
      {/if}

      {#if canEdit && plot.status === "sold" && !detail.burial}
        <section class="rounded-xl border border-line p-4">
          <h3 class="font-display text-lg font-semibold text-ink">Catat pemakaman</h3>
          <p class="mt-1 text-xs leading-relaxed text-muted">Pemakaman hanya dapat dicatat satu kali pada kavling yang sudah Lunas.</p>
          <form class="mt-4 space-y-4" novalidate onsubmit={submitBurial}>
            {#if burialError}
              <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
                <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{burialError}</span>
              </div>
            {/if}
            <div class="grid gap-4 sm:grid-cols-2">
              <div>
                <label class="label" for="burial-name">Nama almarhum <span class="text-clay">*</span></label>
                <input id="burial-name" class="input {burialErrors.deceasedName ? 'input-invalid' : ''}" type="text" maxlength="160" bind:value={burialForm.deceasedName} />
                {#if burialErrors.deceasedName}<p class="field-error">{burialErrors.deceasedName}</p>{/if}
              </div>
              <div>
                <label class="label" for="burial-nik">NIK almarhum</label>
                <input id="burial-nik" class="input {burialErrors.deceasedNik ? 'input-invalid' : ''}" type="text" maxlength="32" bind:value={burialForm.deceasedNik} />
                {#if burialErrors.deceasedNik}<p class="field-error">{burialErrors.deceasedNik}</p>{/if}
              </div>
              <div>
                <label class="label" for="burial-birth">Tanggal lahir</label>
                <input id="burial-birth" class="input {burialErrors.birthDate ? 'input-invalid' : ''}" type="date" bind:value={burialForm.birthDate} />
                {#if burialErrors.birthDate}<p class="field-error">{burialErrors.birthDate}</p>{/if}
              </div>
              <div>
                <label class="label" for="burial-death">Tanggal wafat <span class="text-clay">*</span></label>
                <input id="burial-death" class="input {burialErrors.deathDate ? 'input-invalid' : ''}" type="date" bind:value={burialForm.deathDate} />
                {#if burialErrors.deathDate}<p class="field-error">{burialErrors.deathDate}</p>{/if}
              </div>
              <div>
                <label class="label" for="burial-date">Tanggal pemakaman <span class="text-clay">*</span></label>
                <input id="burial-date" class="input {burialErrors.burialDate ? 'input-invalid' : ''}" type="date" bind:value={burialForm.burialDate} />
                {#if burialErrors.burialDate}<p class="field-error">{burialErrors.burialDate}</p>{/if}
              </div>
              <div class="sm:col-span-2">
                <label class="label" for="burial-notes">Catatan</label>
                <textarea id="burial-notes" class="textarea {burialErrors.notes ? 'input-invalid' : ''}" rows="2" maxlength="800" bind:value={burialForm.notes}></textarea>
                {#if burialErrors.notes}<p class="field-error">{burialErrors.notes}</p>{/if}
              </div>
            </div>
            <div class="flex justify-end">
              <button type="submit" class="btn btn-primary" disabled={burialBusy}>
                <Icon name="leaf" size={16} /> {burialBusy ? "Menyimpan…" : "Simpan catatan pemakaman"}
              </button>
            </div>
          </form>
        </section>
      {/if}

      <!-- Riwayat pesanan -->
      <section>
        <h3 class="font-display text-lg font-semibold text-ink">Riwayat pesanan kavling</h3>
        {#if detail.orders.length === 0}
          <p class="mt-2 rounded-lg border border-dashed border-line px-4 py-4 text-sm text-muted">Belum ada pesanan untuk kavling ini.</p>
        {:else}
          <div class="mt-3 space-y-3">
            {#each detail.orders as order (order.id)}
              <article class="overflow-hidden rounded-xl border border-line">
                <div class="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-ivory/50 px-4 py-3">
                  <div>
                    <div class="flex flex-wrap items-center gap-2">
                      <p class="font-bold text-ink">{order.code}</p>
                      <StatusBadge kind="order" value={order.status} />
                      <StatusBadge kind="plotDisplay" value={billingStateKey(order.billingState)} label={PLOT_BILLING_STATE[order.billingState]} />
                    </div>
                    <p class="mt-1 text-xs text-muted">
                      {order.customer.fullName} · {order.scheme === "full" ? "Penuh" : "Cicilan"} · {formatDate(order.createdAt)}
                    </p>
                  </div>
                  <a href="/app/pemesanan/{order.id}" class="link text-xs">Buka pesanan</a>
                </div>
                <dl class="grid grid-cols-2 gap-3 px-4 py-3 text-sm sm:grid-cols-4">
                  <div>
                    <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Total</dt>
                    <dd class="tabular mt-0.5 font-semibold text-ink">{formatMoney(order.totalAmount)}</dd>
                  </div>
                  <div>
                    <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Dibayar</dt>
                    <dd class="tabular mt-0.5 font-semibold text-ink">{formatMoney(order.billing.paidAmount)}</dd>
                  </div>
                  <div>
                    <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Sisa</dt>
                    <dd class="tabular mt-0.5 font-semibold text-ink">{formatMoney(order.billing.outstandingAmount)}</dd>
                  </div>
                  <div>
                    <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Menunggu verifikasi</dt>
                    <dd class="tabular mt-0.5 font-semibold text-ink">{formatMoney(order.billing.pendingAmount)}</dd>
                  </div>
                </dl>
                {#if order.billing.overdueAmount > 0}
                  <p class="mx-4 mb-3 rounded-lg border border-clay/30 bg-clay-soft px-3 py-2 text-xs font-semibold text-clay">
                    Lewat tempo {formatMoney(order.billing.overdueAmount)}.
                  </p>
                {/if}
                {#if order.invoices.length > 0}
                  <ul class="divide-y divide-line/70 border-t border-line text-xs">
                    {#each order.invoices as invoice (invoice.id)}
                      <li class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5">
                        <div class="flex flex-wrap items-center gap-2">
                          <a href="/app/tagihan/{invoice.id}" class="link tabular">{invoice.code}</a>
                          <span class="font-semibold text-muted">
                            {invoice.kind === "installment" && invoice.installmentNo
                              ? `${INVOICE_KIND_LABEL[invoice.kind]} ${invoice.installmentNo}`
                              : (INVOICE_KIND_LABEL[invoice.kind] ?? invoice.kind)}
                          </span>
                        </div>
                        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span class="tabular font-semibold text-ink">{formatMoney(invoice.totalAmount)}</span>
                          {#if invoice.paidAmount > 0 && invoice.remaining > 0}
                            <span class="tabular text-muted">Dibayar {formatMoney(invoice.paidAmount)}</span>
                          {/if}
                          {#if invoice.remaining > 0 && invoice.status !== "paid" && invoice.status !== "void"}
                            <span class="tabular text-muted">Sisa {formatMoney(invoice.remaining)}</span>
                          {/if}
                          <span class="text-muted">Jatuh tempo {formatDate(invoice.dueDate)}</span>
                          <StatusBadge kind="invoice" value={invoice.status} />
                        </div>
                      </li>
                    {/each}
                  </ul>
                {/if}
              </article>
            {/each}
          </div>
        {/if}
      </section>
    </div>
  {/if}
</Modal>

<!-- Modal tambah kavling -->
<Modal
  open={batchOpen}
  title="Tambah kavling"
  description="Kavling dibuat berurutan di blok yang dipilih dengan kode lokasi-klaster-blok-nomor."
  onclose={closeBatch}
>
  <form class="space-y-4" novalidate onsubmit={submitBatch}>
    {#if batchError}
      <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
        <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{batchError}</span>
      </div>
    {/if}
    <div>
      <label class="label" for="batch-block">Blok tujuan <span class="text-clay">*</span></label>
      <select id="batch-block" class="select {batchErrors.blockId ? 'input-invalid' : ''}" bind:value={batchForm.blockId}>
        <option value="">— Pilih blok —</option>
        {#each clusters as cluster (cluster.id)}
          <optgroup label="{cluster.name} ({cluster.code})">
            {#each cluster.blocks as block (block.id)}
              <option value={block.id}>Blok {block.name} · {block.plotCount}/{block.capacity} terpakai</option>
            {/each}
          </optgroup>
        {/each}
      </select>
      {#if batchErrors.blockId}<p class="field-error">{batchErrors.blockId}</p>{/if}
      {#if selectedBatchBlock}
        <p class="hint">Sisa kapasitas blok ini: {Math.max(selectedBatchBlock.remaining, 0)} kavling.</p>
      {/if}
    </div>
    <div>
      <label class="label" for="batch-type">Tipe kavling <span class="text-clay">*</span></label>
      <select id="batch-type" class="select {batchErrors.plotTypeId ? 'input-invalid' : ''}" bind:value={batchForm.plotTypeId}>
        <option value="">— Pilih tipe —</option>
        {#each activeTypes as type (type.id)}
          <option value={type.id}>{type.name} · {type.widthCm} × {type.heightCm} cm · {formatMoney(type.price)}</option>
        {/each}
      </select>
      {#if batchErrors.plotTypeId}<p class="field-error">{batchErrors.plotTypeId}</p>{/if}
    </div>
    <div>
      <label class="label" for="batch-count">Jumlah kavling <span class="text-clay">*</span></label>
      <input id="batch-count" class="input {batchErrors.count ? 'input-invalid' : ''}" type="number" min="1" max="200" step="1" bind:value={batchForm.count} />
      {#if batchErrors.count}<p class="field-error">{batchErrors.count}</p>{/if}
    </div>
    <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
      <button type="button" class="btn btn-secondary" onclick={closeBatch} disabled={batchBusy}>Batal</button>
      <button type="submit" class="btn btn-primary" disabled={batchBusy}>
        {#if batchBusy}Menyimpan…{:else}<Icon name="plus" size={16} /> Tambah kavling{/if}
      </button>
    </div>
  </form>
</Modal>

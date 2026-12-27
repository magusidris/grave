<script lang="ts">
  import { api, ApiError, errorMessage } from "$lib/api";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import { formatDate, formatLongDate, formatMoney, formatNumber } from "$lib/format";
  import type { ReportSummary } from "$lib/types";

  let { data } = $props();

  let report = $state<ReportSummary>(data.report);
  let from = $state(data.filters.from || data.report.period.from);
  let to = $state(data.filters.to || data.report.period.to);
  let loading = $state(false);
  let loadError = $state("");
  let fieldError = $state("");

  let invoiceExportStatus = $state("");
  let paymentExportStatus = $state("confirmed");

  let summary = $derived(report.summary);
  let today = $derived(report.period.today);
  let collectionDisplay = $derived(summary.collectionRate.toLocaleString("id-ID", { maximumFractionDigits: 1 }));

  const invoiceStatusOptions = [
    { value: "", label: "Semua status" },
    { value: "issued", label: "Terbit" },
    { value: "partially_paid", label: "Dibayar sebagian" },
    { value: "overdue", label: "Lewat tempo" },
    { value: "paid", label: "Lunas" },
    { value: "void", label: "Void" },
  ];
  const paymentStatusOptions = [
    { value: "", label: "Semua status" },
    { value: "confirmed", label: "Terkonfirmasi" },
    { value: "pending", label: "Menunggu" },
    { value: "rejected", label: "Ditolak" },
    { value: "voided", label: "Void" },
  ];

  /* ---------- Pilihan periode ---------- */
  function monthRange(offset: number): { from: string; to: string } {
    const [y, m] = today.split("-").map(Number);
    const start = new Date(Date.UTC(y, m - 1 + offset, 1, 12));
    const end = new Date(Date.UTC(y, m + offset, 0, 12));
    return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
  }

  const presets = $derived.by(() => {
    const thisMonth = monthRange(0);
    const lastMonth = monthRange(-1);
    const [year, month, day] = today.split("-").map(Number);
    const thirtyFrom = new Date(Date.UTC(year, month - 1, day - 29, 12)).toISOString().slice(0, 10);
    return [
      { label: "Bulan ini", from: thisMonth.from, to: thisMonth.to > today ? today : thisMonth.to },
      { label: "Bulan lalu", from: lastMonth.from, to: lastMonth.to },
      { label: "30 hari terakhir", from: thirtyFrom, to: today },
      { label: "Tahun ini", from: `${today.slice(0, 4)}-01-01`, to: today },
    ];
  });

  let activePreset = $derived(presets.find((preset) => preset.from === from && preset.to === to)?.label ?? "");

  /* ---------- Muat data ---------- */
  let requestSeq = 0;

  async function loadRange(nextFrom: string, nextTo: string) {
    fieldError = "";
    loadError = "";
    if (!nextFrom || !nextTo) {
      fieldError = "Tanggal awal dan tanggal akhir wajib diisi.";
      return;
    }
    if (nextFrom > nextTo) {
      fieldError = "Tanggal akhir tidak boleh sebelum tanggal awal.";
      return;
    }
    const seq = ++requestSeq;
    loading = true;
    try {
      const qs = new URLSearchParams({ from: nextFrom, to: nextTo }).toString();
      const fresh = await api<ReportSummary>(`/reports/summary?${qs}`);
      if (seq !== requestSeq) return;
      report = fresh;
      from = fresh.period.from;
      to = fresh.period.to;
      history.replaceState(history.state, "", `/app/laporan?from=${fresh.period.from}&to=${fresh.period.to}`);
    } catch (error) {
      if (seq !== requestSeq) return;
      if (error instanceof ApiError) {
        fieldError = error.field("from") ?? error.field("to") ?? "";
        loadError = fieldError ? "" : errorMessage(error, "Laporan gagal dimuat.");
      } else {
        loadError = errorMessage(error, "Laporan gagal dimuat.");
      }
    } finally {
      if (seq === requestSeq) loading = false;
    }
  }

  function applyPreset(preset: { from: string; to: string }) {
    from = preset.from;
    to = preset.to;
    void loadRange(from, to);
  }

  function submitRange(event: SubmitEvent) {
    event.preventDefault();
    void loadRange(from, to);
  }

  function resetRange() {
    from = report.period.from;
    to = report.period.to;
    void loadRange(from, to);
  }

  /* ---------- Ekspor CSV ---------- */
  function exportHref(type: "invoices" | "payments"): string {
    const qs = new URLSearchParams({ type });
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    if (type === "invoices" && invoiceExportStatus) qs.set("status", invoiceExportStatus);
    if (type === "payments" && paymentExportStatus) qs.set("status", paymentExportStatus);
    return `/api/reports/export?${qs.toString()}`;
  }

  /* ---------- Aging ---------- */
  const agingOrder = [
    { key: "current", label: "Belum jatuh tempo", hint: "Jatuh tempo hari ini atau setelahnya" },
    { key: "days1to30", label: "1–30 hari", hint: "Lewat tempo 1–30 hari" },
    { key: "days31to60", label: "31–60 hari", hint: "Lewat tempo 31–60 hari" },
    { key: "days61to90", label: "61–90 hari", hint: "Lewat tempo 61–90 hari" },
    { key: "over90", label: "Lebih dari 90 hari", hint: "Lewat tempo di atas 90 hari" },
  ] as const;

  let agingTotal = $derived(agingOrder.reduce((sum, bucket) => sum + report.aging[bucket.key], 0));
  let methodTotal = $derived(report.byMethod.reduce((sum, item) => sum + item.amount, 0));
  let clusterTotal = $derived(report.byCluster.reduce((sum, item) => sum + item.amount, 0));
  let clusterOrders = $derived(report.byCluster.reduce((sum, item) => sum + item.orders, 0));

  function share(part: number, total: number): number {
    if (total <= 0) return 0;
    return Math.round((part / total) * 100);
  }
</script>

<svelte:head><title>Laporan · Pusara</title></svelte:head>

<header class="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
  <div>
    <p class="eyebrow">Keuangan</p>
    <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Laporan</h1>
    <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
      Ringkasan penerimaan, piutang, dan penjualan kavling pada periode terpilih. Penerimaan dihitung dari pembayaran terkonfirmasi berdasarkan tanggal bayar.
    </p>
  </div>
  <div class="flex flex-wrap items-center gap-2">
    <a href={exportHref("invoices")} class="btn btn-secondary" download>
      <Icon name="download" size={16} /> Ekspor tagihan
    </a>
    <a href={exportHref("payments")} class="btn btn-secondary" download>
      <Icon name="download" size={16} /> Ekspor pembayaran
    </a>
  </div>
</header>

<!-- Filter periode -->
<div class="panel mt-6 p-4 sm:p-5">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div class="flex flex-wrap gap-1.5" role="group" aria-label="Pilihan cepat periode">
      {#each presets as preset (preset.label)}
        <button
          type="button"
          class="min-h-9 rounded-lg px-3 text-xs font-bold transition {activePreset === preset.label ? 'bg-forest text-paper' : 'bg-ivory text-muted hover:text-ink'}"
          aria-pressed={activePreset === preset.label}
          onclick={() => applyPreset(preset)}
          disabled={loading}
        >
          {preset.label}
        </button>
      {/each}
    </div>
    <p class="text-xs font-semibold text-muted">Hari ini: {formatLongDate(today)}</p>
  </div>

  <form class="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-12 lg:items-end" onsubmit={submitRange} novalidate>
    <div class="lg:col-span-3">
      <label class="label" for="report-from">Tanggal awal</label>
      <input id="report-from" class="input" type="date" max={today} bind:value={from} />
    </div>
    <div class="lg:col-span-3">
      <label class="label" for="report-to">Tanggal akhir</label>
      <input id="report-to" class="input" type="date" max={today} bind:value={to} />
    </div>
    <div class="flex flex-wrap gap-2 lg:col-span-6 lg:justify-end">
      {#if from !== report.period.from || to !== report.period.to}
        <button type="button" class="btn btn-secondary" onclick={resetRange} disabled={loading}>Kembalikan</button>
      {/if}
      <button type="submit" class="btn btn-primary" disabled={loading}>
        <Icon name="filter" size={16} /> {loading ? "Memuat…" : "Terapkan periode"}
      </button>
    </div>
  </form>
  {#if fieldError}
    <p class="mt-3 flex items-start gap-2 text-sm font-semibold text-clay" role="alert"><Icon name="alert" size={16} class="mt-0.5 shrink-0" /> {fieldError}</p>
  {/if}
</div>

{#if loadError}
  <div class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay" role="alert">
    <span>{loadError}</span>
    <button type="button" class="btn btn-quiet-danger btn-sm" onclick={() => void loadRange(from, to)}>Coba lagi</button>
  </div>
{/if}

<div class={loading ? "opacity-60 transition-opacity" : "transition-opacity"}>
  <p class="mt-5 text-xs font-semibold text-muted">
    Periode laporan <strong class="font-bold text-ink">{formatDate(report.period.from)} – {formatDate(report.period.to)}</strong> · zona waktu {report.period.timezone}
  </p>

  <!-- Ringkasan -->
  <section class="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Ringkasan laporan">
    <div class="panel p-5 sm:col-span-2">
      <p class="text-xs font-bold text-muted">Penerimaan terkonfirmasi</p>
      <p class="tabular mt-1.5 font-display text-3xl leading-none font-semibold text-forest sm:text-4xl">{formatMoney(summary.revenue)}</p>
      <p class="mt-2 text-xs font-semibold text-muted">{formatNumber(summary.paymentCount)} pembayaran terkonfirmasi pada periode ini</p>
    </div>
    <div class="panel p-5">
      <p class="text-xs font-bold text-muted">Ditagihkan periode ini</p>
      <p class="tabular mt-1.5 font-display text-2xl leading-none font-semibold text-ink">{formatMoney(summary.billedPeriod)}</p>
      <p class="mt-2 text-xs font-semibold text-muted">Tagihan non-void jatuh tempo dalam periode</p>
    </div>
    <div class="panel p-5">
      <div class="flex items-baseline justify-between gap-2">
        <p class="text-xs font-bold text-muted">Tingkat penagihan</p>
        <p class="tabular font-display text-2xl leading-none font-semibold text-ink">{collectionDisplay}%</p>
      </div>
      <div class="mt-3 h-2 overflow-hidden rounded-full bg-soft" role="progressbar" aria-label="Tingkat penagihan" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.min(100, Math.max(0, Math.round(summary.collectionRate)))}>
        <div class="h-full rounded-full bg-forest transition-[width]" style="width: {Math.min(100, Math.max(0, summary.collectionRate))}%"></div>
      </div>
      <p class="mt-2 text-xs font-semibold text-muted">Penerimaan dibanding tagihan yang jatuh tempo pada periode</p>
    </div>

    <div class="panel p-5">
      <p class="text-xs font-bold text-muted">Total piutang</p>
      <p class="tabular mt-1.5 font-display text-2xl leading-none font-semibold text-ink">{formatMoney(summary.outstanding)}</p>
      <p class="mt-2 text-xs font-semibold text-muted">Sisa seluruh tagihan belum lunas saat ini</p>
    </div>
    <div class="panel p-5">
      <p class="text-xs font-bold text-muted">Piutang lewat tempo</p>
      <p class="tabular mt-1.5 font-display text-2xl leading-none font-semibold {summary.overdueAmount > 0 ? 'text-clay' : 'text-ink'}">{formatMoney(summary.overdueAmount)}</p>
      <p class="mt-2 text-xs font-semibold text-muted">Bagian piutang dengan jatuh tempo sebelum hari ini</p>
    </div>
    <div class="panel p-5">
      <p class="text-xs font-bold text-muted">Pesanan baru</p>
      <p class="tabular mt-1.5 font-display text-2xl leading-none font-semibold text-ink">{formatNumber(summary.newOrders)}</p>
      <p class="mt-2 text-xs font-semibold text-muted">Pesanan dibuat pada periode ini</p>
    </div>
    <div class="panel p-5">
      <p class="text-xs font-bold text-muted">Rata-rata per pembayaran</p>
      <p class="tabular mt-1.5 font-display text-2xl leading-none font-semibold text-ink">
        {summary.paymentCount > 0 ? formatMoney(Math.round(summary.revenue / summary.paymentCount)) : "—"}
      </p>
      <p class="mt-2 text-xs font-semibold text-muted">Dari {formatNumber(summary.paymentCount)} pembayaran terkonfirmasi</p>
    </div>
  </section>

  <div class="mt-5 grid gap-5 xl:grid-cols-2">
    <!-- Penerimaan per metode -->
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Penerimaan per metode</h2>
        <span class="badge badge-muted badge-plain">{report.byMethod.length} metode</span>
      </div>
      {#if report.byMethod.length === 0}
        <div class="p-5 sm:p-6">
          <EmptyState icon="wallet" title="Belum ada penerimaan" message="Belum ada pembayaran terkonfirmasi pada periode ini." />
        </div>
      {:else}
        <div class="space-y-4 p-5 sm:p-6">
          {#each report.byMethod as method (method.methodName)}
            <div>
              <div class="flex items-baseline justify-between gap-3 text-sm">
                <p class="font-bold text-ink">{method.methodName} <span class="ml-1 text-xs font-semibold text-muted">{formatNumber(method.count)}×</span></p>
                <p class="tabular font-bold text-ink">{formatMoney(method.amount)}</p>
              </div>
              <div class="mt-2 h-2 overflow-hidden rounded-full bg-soft">
                <div class="h-full rounded-full bg-forest" style="width: {share(method.amount, methodTotal)}%"></div>
              </div>
              <p class="mt-1 text-xs font-semibold text-muted">{share(method.amount, methodTotal)}% dari penerimaan periode</p>
            </div>
          {/each}
          <div class="flex items-center justify-between gap-3 border-t border-line pt-4 text-sm">
            <span class="font-bold text-ink">Total penerimaan</span>
            <span class="tabular font-bold text-forest">{formatMoney(methodTotal)}</span>
          </div>
        </div>
      {/if}
    </section>

    <!-- Umur piutang -->
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Umur piutang</h2>
        <span class="badge badge-muted badge-plain">Posisi hari ini</span>
      </div>
      <div class="space-y-4 p-5 sm:p-6">
        {#each agingOrder as bucket (bucket.key)}
          {@const amount = report.aging[bucket.key]}
          <div>
            <div class="flex items-baseline justify-between gap-3 text-sm">
              <p class="font-bold text-ink">{bucket.label}</p>
              <p class="tabular font-bold {bucket.key !== 'current' && amount > 0 ? 'text-clay' : 'text-ink'}">{formatMoney(amount)}</p>
            </div>
            <div class="mt-2 h-2 overflow-hidden rounded-full bg-soft">
              <div class="h-full rounded-full {bucket.key === 'current' ? 'bg-forest' : 'bg-clay'}" style="width: {share(amount, agingTotal)}%"></div>
            </div>
            <p class="mt-1 text-xs font-semibold text-muted">{bucket.hint} · {share(amount, agingTotal)}% dari total piutang</p>
          </div>
        {/each}
        <div class="flex items-center justify-between gap-3 border-t border-line pt-4 text-sm">
          <span class="font-bold text-ink">Total piutang berjalan</span>
          <span class="tabular font-bold text-ink">{formatMoney(agingTotal)}</span>
        </div>
      </div>
    </section>

    <!-- Penjualan per klaster -->
    <section class="panel xl:col-span-2">
      <div class="panel-head">
        <h2 class="panel-title">Pesanan baru per klaster & tipe kavling</h2>
        <span class="badge badge-muted badge-plain">{formatNumber(clusterOrders)} pesanan · {formatMoney(clusterTotal)}</span>
      </div>
      {#if report.byCluster.length === 0}
        <div class="p-5 sm:p-6">
          <EmptyState icon="map" title="Belum ada pesanan baru" message="Tidak ada pesanan berstatus booking, aktif, atau selesai yang dibuat pada periode ini." />
        </div>
      {:else}
        <div class="table-scroll">
          <table class="data responsive">
            <thead>
              <tr>
                <th>Klaster</th>
                <th>Tipe kavling</th>
                <th class="text-right">Pesanan</th>
                <th class="text-right">Nilai pesanan</th>
                <th class="text-right">Porsi nilai</th>
              </tr>
            </thead>
            <tbody>
              {#each report.byCluster as row (`${row.clusterId}:${row.plotTypeName}`)}
                <tr>
                  <td data-label="Klaster" class="cell-block">
                    <span class="font-bold text-ink">{row.clusterName}</span>
                    <span class="mt-0.5 block text-xs font-semibold text-muted">Kode {row.clusterCode}</span>
                  </td>
                  <td data-label="Tipe kavling" class="font-semibold text-ink">{row.plotTypeName}</td>
                  <td data-label="Pesanan" class="num font-semibold">{formatNumber(row.orders)}</td>
                  <td data-label="Nilai pesanan" class="num font-bold text-ink">{formatMoney(row.amount)}</td>
                  <td data-label="Porsi nilai" class="num font-semibold text-muted">{share(row.amount, clusterTotal)}%</td>
                </tr>
              {/each}
            </tbody>
            <tfoot>
              <tr>
                <td colspan="2" class="font-bold text-ink">Total</td>
                <td class="num font-bold text-ink">{formatNumber(clusterOrders)}</td>
                <td class="num font-bold text-forest">{formatMoney(clusterTotal)}</td>
                <td class="num font-bold text-ink">100%</td>
              </tr>
            </tfoot>
          </table>
        </div>
      {/if}
    </section>
  </div>

  <!-- Ekspor CSV -->
  <section class="panel mt-5">
    <div class="panel-head">
      <div>
        <h2 class="panel-title">Ekspor CSV</h2>
        <p class="mt-1 text-sm leading-relaxed text-muted">Berkas mengikuti periode laporan di atas. Buka dengan aplikasi spreadsheet; kolom dipisahkan koma dan berisi BOM UTF-8.</p>
      </div>
    </div>
    <div class="grid gap-5 p-5 sm:p-6 lg:grid-cols-2">
      <div class="rounded-xl border border-line bg-ivory/50 p-4">
        <h3 class="font-display text-lg font-semibold text-ink">Tagihan</h3>
        <p class="mt-1 text-xs leading-relaxed text-muted">Tanggal mengikuti jatuh tempo tagihan. Kolom: kode tagihan, pesanan, pelanggan, telepon, kavling, jenis, angsuran ke, total, dibayar, sisa, jatuh tempo, status.</p>
        <div class="mt-3 flex flex-wrap items-end gap-2">
          <div class="min-w-44 flex-1">
            <label class="label" for="export-invoice-status">Status tagihan</label>
            <select id="export-invoice-status" class="select" bind:value={invoiceExportStatus}>
              {#each invoiceStatusOptions as option (option.value)}
                <option value={option.value}>{option.label}</option>
              {/each}
            </select>
          </div>
          <a href={exportHref("invoices")} class="btn btn-primary" download>
            <Icon name="download" size={16} /> Unduh tagihan
          </a>
        </div>
      </div>
      <div class="rounded-xl border border-line bg-ivory/50 p-4">
        <h3 class="font-display text-lg font-semibold text-ink">Pembayaran</h3>
        <p class="mt-1 text-xs leading-relaxed text-muted">Tanggal mengikuti tanggal bayar. Kolom: kode pembayaran, tagihan, pesanan, pelanggan, tanggal bayar, metode, jumlah, status, referensi, catatan, dicatat oleh, dikonfirmasi oleh.</p>
        <div class="mt-3 flex flex-wrap items-end gap-2">
          <div class="min-w-44 flex-1">
            <label class="label" for="export-payment-status">Status pembayaran</label>
            <select id="export-payment-status" class="select" bind:value={paymentExportStatus}>
              {#each paymentStatusOptions as option (option.value)}
                <option value={option.value}>{option.label}</option>
              {/each}
            </select>
          </div>
          <a href={exportHref("payments")} class="btn btn-primary" download>
            <Icon name="download" size={16} /> Unduh pembayaran
          </a>
        </div>
      </div>
    </div>
  </section>
</div>

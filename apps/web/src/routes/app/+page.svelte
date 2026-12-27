<script lang="ts">
  import Icon from "$lib/components/Icon.svelte";
  import StatusBadge from "$lib/components/StatusBadge.svelte";
  import {
    canOperate,
    formatCompactMoney,
    formatDate,
    formatDateTime,
    formatLongDate,
    formatMoney,
    relativeDays,
  } from "$lib/format";

  let { data } = $props();

  let dashboard = $derived(data.dashboard);
  let user = $derived(data.user);
  let m = $derived(dashboard.metrics);
  let followUps = $derived(dashboard.followUps);
  let followUpCount = $derived(
    followUps.overdueInvoices.length +
      followUps.pendingPayments.length +
      followUps.expiringBookings.length +
      followUps.newRequests.length,
  );

  let trendMax = $derived(Math.max(...dashboard.revenueTrend.map((item) => item.amount), 1));
  let currentMonth = $derived(dashboard.today.slice(0, 7));

  let greeting = $derived.by(() => {
    const hour = Number(
      new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: data.site.timezone }).format(new Date()),
    );
    if (hour < 11) return "Selamat pagi";
    if (hour < 15) return "Selamat siang";
    if (hour < 18) return "Selamat sore";
    return "Selamat malam";
  });
  let firstName = $derived(user.name.split(/\s+/).filter(Boolean)[0] ?? user.name);

  const clusterSegments = [
    { key: "available", label: "Tersedia", bar: "bg-[#9cc3ad]", dot: "bg-[#9cc3ad]" },
    { key: "reserved", label: "Dipesan", bar: "bg-brass", dot: "bg-brass" },
    { key: "sold", label: "Terjual", bar: "bg-forest", dot: "bg-forest" },
    { key: "blocked", label: "Diblokir", bar: "bg-[#b9b3a6]", dot: "bg-[#b9b3a6]" },
  ] as const;

  function percent(value: number, total: number): string {
    if (total <= 0 || value <= 0) return "0%";
    return `${Math.max((value / total) * 100, 2.5)}%`;
  }
</script>

<svelte:head><title>Dashboard · Pusara</title></svelte:head>

<!-- Kepala -->
<header class="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
  <div>
    <p class="eyebrow">Dashboard · {formatLongDate(dashboard.today)}</p>
    <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">{greeting}, {firstName}</h1>
    <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
      Ringkasan {data.site.name}. Data dihitung dari transaksi terkini; cache dashboard paling lama 30 detik.
    </p>
  </div>
  <div class="flex flex-wrap gap-2">
    {#if canOperate(user.role)}
      <a href="/app/pemesanan/baru" class="btn btn-primary"><Icon name="plus" size={17} /> Buat pesanan</a>
    {/if}
    <a href="/app/kavling" class="btn btn-secondary"><Icon name="map" size={17} /> Peta kavling</a>
  </div>
</header>

<!-- Banner tindak lanjut -->
{#if m.overdueCount > 0 || m.pendingPaymentCount > 0 || m.expiringBookingCount > 0 || m.newRequestCount > 0}
  <div class="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-brass/30 bg-brass-soft/70 px-4 py-3.5 text-sm">
    <span class="inline-flex items-center gap-2 font-extrabold text-brass-dark">
      <Icon name="alert" size={17} /> Perlu perhatian
    </span>
    {#if m.overdueCount > 0}
      <a href="/app/tagihan?status=overdue" class="link-quiet inline-flex items-center gap-1.5">
        {m.overdueCount} tagihan lewat tempo ({formatCompactMoney(m.overdueAmount)})
      </a>
    {/if}
    {#if m.pendingPaymentCount > 0}
      <a href="/app/tagihan" class="link-quiet inline-flex items-center gap-1.5">
        {m.pendingPaymentCount} pembayaran menunggu verifikasi
      </a>
    {/if}
    {#if m.expiringBookingCount > 0}
      <a href="/app/pemesanan?status=booking" class="link-quiet inline-flex items-center gap-1.5">
        {m.expiringBookingCount} booking segera kedaluwarsa
      </a>
    {/if}
    {#if m.newRequestCount > 0}
      <a href="/app/pemesanan?tab=permintaan&status=new" class="link-quiet inline-flex items-center gap-1.5">
        {m.newRequestCount} permintaan publik baru
      </a>
    {/if}
  </div>
{/if}

<!-- Metrik utama -->
<section class="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Metrik utama">
  <article class="panel relative overflow-hidden p-5">
    <div class="flex items-start justify-between gap-3">
      <p class="text-xs font-extrabold tracking-wider text-muted uppercase">Pendapatan bulan ini</p>
      <span class="flex size-9 items-center justify-center rounded-lg bg-forest-soft text-forest"><Icon name="wallet" size={18} /></span>
    </div>
    <p class="tabular mt-3 font-display text-[1.75rem] leading-none font-semibold text-ink">{formatMoney(m.revenueMonth)}</p>
    <p class="mt-2 text-xs font-semibold text-muted">Pembayaran terkonfirmasi {formatDate(dashboard.monthRange.from)} – {formatDate(dashboard.monthRange.to)}</p>
  </article>

  <article class="panel p-5">
    <div class="flex items-start justify-between gap-3">
      <p class="text-xs font-extrabold tracking-wider text-muted uppercase">Piutang belum lunas</p>
      <span class="flex size-9 items-center justify-center rounded-lg bg-brass-soft text-brass-dark"><Icon name="receipt" size={18} /></span>
    </div>
    <p class="tabular mt-3 font-display text-[1.75rem] leading-none font-semibold text-ink">{formatMoney(m.outstanding)}</p>
    <p class="mt-2 text-xs font-semibold {m.overdueCount > 0 ? 'text-clay' : 'text-muted'}">
      {#if m.overdueCount > 0}
        {formatMoney(m.overdueAmount)} lewat tempo pada {m.overdueCount} tagihan
      {:else}
        Tidak ada tagihan lewat tempo
      {/if}
    </p>
  </article>

  <article class="panel p-5">
    <div class="flex items-start justify-between gap-3">
      <p class="text-xs font-extrabold tracking-wider text-muted uppercase">Kavling tersedia</p>
      <span class="flex size-9 items-center justify-center rounded-lg bg-forest-soft text-forest"><Icon name="map" size={18} /></span>
    </div>
    <p class="tabular mt-3 font-display text-[1.75rem] leading-none font-semibold text-ink">
      {m.availablePlots} <span class="font-sans text-sm font-bold text-muted">/ {m.totalPlots}</span>
    </p>
    <p class="mt-2 text-xs font-semibold text-muted">{m.reservedPlots} dipesan · {m.soldPlots} terjual · {m.blockedPlots} diblokir</p>
  </article>

  <article class="panel p-5">
    <div class="flex items-start justify-between gap-3">
      <p class="text-xs font-extrabold tracking-wider text-muted uppercase">Pesanan aktif</p>
      <span class="flex size-9 items-center justify-center rounded-lg bg-sky-soft text-sky-ink"><Icon name="orders" size={18} /></span>
    </div>
    <p class="tabular mt-3 font-display text-[1.75rem] leading-none font-semibold text-ink">{m.activeOrders}</p>
    <p class="mt-2 text-xs font-semibold text-muted">{m.totalCustomers} pelanggan aktif · {m.newRequestCount} permintaan baru</p>
  </article>
</section>

<div class="mt-6 grid gap-5 xl:grid-cols-3">
  <div class="space-y-5 xl:col-span-2">
    <!-- Tindak lanjut -->
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2 class="panel-title">Perlu ditindaklanjuti</h2>
          <p class="mt-0.5 text-xs font-semibold text-muted">Diurutkan dari yang paling mendesak</p>
        </div>
        {#if followUpCount > 0}
          <span class="badge badge-brass badge-plain">{followUpCount} item</span>
        {/if}
      </div>

      {#if followUpCount === 0}
        <div class="flex items-center gap-3.5 px-5 py-8 sm:px-6">
          <span class="flex size-11 shrink-0 items-center justify-center rounded-full bg-forest-soft text-forest"><Icon name="check" size={22} /></span>
          <div>
            <p class="font-display text-lg font-semibold text-ink">Semua beres untuk saat ini</p>
            <p class="mt-0.5 text-sm text-muted">Tidak ada tagihan lewat tempo, pembayaran menunggu, booking mendekati kedaluwarsa, atau permintaan baru.</p>
          </div>
        </div>
      {:else}
        <div class="divide-y divide-line/70">
          {#if followUps.overdueInvoices.length > 0}
            <div class="px-5 py-4 sm:px-6">
              <div class="flex items-center justify-between gap-3">
                <h3 class="inline-flex items-center gap-2 text-xs font-extrabold tracking-wider text-clay uppercase">
                  <Icon name="clock" size={15} /> Invoice lewat tempo
                </h3>
                <a href="/app/tagihan?status=overdue" class="link text-xs">Semua</a>
              </div>
              <ul class="mt-2.5 space-y-1">
                {#each followUps.overdueInvoices as invoice (invoice.id)}
                  <li>
                    <a href="/app/tagihan/{invoice.id}" class="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg px-2 py-2 transition hover:bg-ivory">
                      <span class="min-w-0">
                        <span class="block text-sm font-bold text-ink">{invoice.code} · {invoice.customerName}</span>
                        <span class="block text-xs font-semibold text-muted">Kavling {invoice.plotCode} · jatuh tempo {formatDate(invoice.dueDate)}</span>
                      </span>
                      <span class="flex items-center gap-2.5">
                        <span class="tabular text-sm font-bold text-ink">{formatMoney(invoice.remaining)}</span>
                        <span class="badge badge-red badge-plain">+{invoice.daysOverdue} hari</span>
                      </span>
                    </a>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}

          {#if followUps.pendingPayments.length > 0}
            <div class="px-5 py-4 sm:px-6">
              <div class="flex items-center justify-between gap-3">
                <h3 class="inline-flex items-center gap-2 text-xs font-extrabold tracking-wider text-brass-dark uppercase">
                  <Icon name="wallet" size={15} /> Pembayaran menunggu verifikasi
                </h3>
                <a href="/app/tagihan" class="link text-xs">Semua</a>
              </div>
              <ul class="mt-2.5 space-y-1">
                {#each followUps.pendingPayments as payment (payment.id)}
                  <li>
                    <a href="/app/tagihan/{payment.invoiceId}" class="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg px-2 py-2 transition hover:bg-ivory">
                      <span class="min-w-0">
                        <span class="block text-sm font-bold text-ink">{payment.code} · {payment.customerName}</span>
                        <span class="block text-xs font-semibold text-muted">
                          Tagihan {payment.invoiceCode}{payment.recordedByName ? ` · dicatat ${payment.recordedByName}` : ""} · {relativeDays(payment.createdAt)}
                        </span>
                      </span>
                      <span class="tabular text-sm font-bold text-ink">{formatMoney(payment.amount)}</span>
                    </a>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}

          {#if followUps.expiringBookings.length > 0}
            <div class="px-5 py-4 sm:px-6">
              <h3 class="inline-flex items-center gap-2 text-xs font-extrabold tracking-wider text-brass-dark uppercase">
                <Icon name="calendar" size={15} /> Booking segera kedaluwarsa
              </h3>
              <ul class="mt-2.5 space-y-1">
                {#each followUps.expiringBookings as booking (booking.id)}
                  <li>
                    <a href="/app/pemesanan/{booking.id}" class="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg px-2 py-2 transition hover:bg-ivory">
                      <span class="min-w-0">
                        <span class="block text-sm font-bold text-ink">{booking.code} · {booking.customerName}</span>
                        <span class="block text-xs font-semibold text-muted">Kavling {booking.plotCode}{booking.invoiceCode ? ` · tagihan ${booking.invoiceCode}` : ""}</span>
                      </span>
                      <span class="badge badge-brass badge-plain">s.d. {formatDateTime(booking.expiresAt)}</span>
                    </a>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}

          {#if followUps.newRequests.length > 0}
            <div class="px-5 py-4 sm:px-6">
              <div class="flex items-center justify-between gap-3">
                <h3 class="inline-flex items-center gap-2 text-xs font-extrabold tracking-wider text-sky-ink uppercase">
                  <Icon name="clipboard" size={15} /> Permintaan publik baru
                </h3>
                <a href="/app/pemesanan?tab=permintaan" class="link text-xs">Semua</a>
              </div>
              <ul class="mt-2.5 space-y-1">
                {#each followUps.newRequests as request (request.id)}
                  <li>
                    <a href="/app/pemesanan?tab=permintaan" class="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg px-2 py-2 transition hover:bg-ivory">
                      <span class="min-w-0">
                        <span class="block text-sm font-bold text-ink">{request.name} · {request.phone}</span>
                        <span class="block text-xs font-semibold text-muted">
                          {request.code}{request.plotCode ? ` · kavling ${request.plotCode}` : ""} · {relativeDays(request.createdAt)}
                        </span>
                      </span>
                      <Icon name="chevron-right" size={16} class="shrink-0 text-muted" />
                    </a>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
        </div>
      {/if}
    </section>

    <!-- Tren pendapatan -->
    <section class="panel panel-pad">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 class="panel-title">Pendapatan terkonfirmasi 6 bulan</h2>
          <p class="mt-0.5 text-xs font-semibold text-muted">Berdasarkan tanggal pembayaran (paid_at), bukan tanggal pencatatan</p>
        </div>
        <span class="badge badge-green badge-plain">{formatCompactMoney(dashboard.revenueTrend[dashboard.revenueTrend.length - 1]?.amount ?? 0)} bulan ini</span>
      </div>

      <div class="mt-6 flex h-48 items-end gap-2 sm:gap-4" role="img" aria-label="Grafik pendapatan terkonfirmasi enam bulan terakhir">
        {#each dashboard.revenueTrend as point (point.month)}
          <div class="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2">
            <span class="tabular w-full truncate text-center text-[0.6875rem] font-bold {point.month === currentMonth ? 'text-forest' : 'text-muted'}">
              {point.amount > 0 ? formatCompactMoney(point.amount) : "—"}
            </span>
            <div class="flex w-full flex-1 items-end">
              <div
                class="w-full rounded-t-md transition-[height] duration-500 {point.month === currentMonth ? 'bg-forest' : 'bg-forest/25'}"
                style="height: {point.amount > 0 ? Math.max((point.amount / trendMax) * 100, 4) : 2}%"
                title="{point.label} {point.month}: {formatMoney(point.amount)}"
              ></div>
            </div>
            <span class="text-xs font-bold {point.month === currentMonth ? 'text-ink' : 'text-muted'}">{point.label}</span>
          </div>
        {/each}
      </div>
    </section>
  </div>

  <div class="space-y-5">
    <!-- Kavling per klaster -->
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Kavling per klaster</h2>
        <a href="/app/kavling" class="link text-xs">Peta kavling</a>
      </div>
      <div class="space-y-4 p-5">
        {#each dashboard.clusters as cluster (cluster.id)}
          <div>
            <div class="flex items-center justify-between gap-3">
              <a href="/app/kavling?clusterId={cluster.id}" class="inline-flex min-h-8 items-center gap-2 text-sm font-bold text-ink hover:text-forest">
                <span class="flex size-6 items-center justify-center rounded-md bg-forest-soft text-[0.625rem] font-extrabold text-forest">{cluster.code}</span>
                {cluster.name}
              </a>
              <span class="tabular text-xs font-bold text-muted">{cluster.available} / {cluster.total} tersedia</span>
            </div>
            <div class="mt-2 flex h-2.5 w-full gap-px overflow-hidden rounded-full bg-soft" aria-hidden="true">
              {#each clusterSegments as segment (segment.key)}
                {#if cluster[segment.key] > 0}
                  <div class="{segment.bar} h-full" style="width: {percent(cluster[segment.key], cluster.total)}"></div>
                {/if}
              {/each}
            </div>
            <p class="mt-1.5 text-[0.6875rem] font-semibold text-muted">
              {cluster.reserved} dipesan · {cluster.sold} terjual · {cluster.blocked} diblokir
            </p>
          </div>
        {/each}
      </div>
      <div class="flex flex-wrap gap-x-4 gap-y-1.5 border-t border-line px-5 py-3 text-[0.6875rem] font-bold text-muted">
        {#each clusterSegments as segment (segment.key)}
          <span class="inline-flex items-center gap-1.5"><span class="size-2.5 rounded-[3px] {segment.dot}"></span> {segment.label}</span>
        {/each}
      </div>
    </section>

    <!-- Pembayaran terbaru -->
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Pembayaran terkonfirmasi terbaru</h2>
        <a href="/app/tagihan?status=paid" class="link text-xs">Semua</a>
      </div>
      {#if dashboard.recentPayments.length === 0}
        <p class="px-5 py-8 text-center text-sm text-muted">Belum ada pembayaran terkonfirmasi.</p>
      {:else}
        <ul class="divide-y divide-line/70">
          {#each dashboard.recentPayments as payment (payment.id)}
            <li>
              <a href="/app/tagihan/{payment.invoiceId}" class="flex min-h-11 items-center justify-between gap-3 px-5 py-3 transition hover:bg-ivory/70">
                <span class="min-w-0">
                  <span class="block truncate text-sm font-bold text-ink">{payment.customerName}</span>
                  <span class="block truncate text-xs font-semibold text-muted">{payment.methodName} · {formatDate(payment.paidAt)}</span>
                </span>
                <span class="tabular shrink-0 text-sm font-bold text-forest">{formatMoney(payment.amount)}</span>
              </a>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <p class="px-1 text-[0.6875rem] leading-relaxed font-semibold text-muted">
      Terakhir dihitung {formatDateTime(dashboard.generatedAt)} · status dapat berubah setelah pembayaran atau sapuan billing.
    </p>
  </div>
</div>

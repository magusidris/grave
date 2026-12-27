<script lang="ts">
  import { api, ApiError, errorMessage } from "$lib/api";
  import Icon from "$lib/components/Icon.svelte";
  import Modal from "$lib/components/Modal.svelte";
  import StatusBadge from "$lib/components/StatusBadge.svelte";
  import {
    canOperate,
    formatDate,
    formatDateTime,
    formatMoney,
    INVOICE_KIND_LABEL,
    INVOICE_STATUS,
    SCHEME_LABEL,
  } from "$lib/format";
  import { toastSuccess } from "$lib/toast.svelte";
  import type { OrderDetail } from "$lib/types";

  let { data } = $props();

  let detail = $state<OrderDetail>(data.detail);
  let order = $derived(detail.order);
  let agreement = $derived(detail.agreement);
  let invoices = $derived(detail.invoices);
  let canEdit = $derived(canOperate(data.user.role));

  let payableInvoices = $derived(invoices.filter((invoice) => ["issued", "partially_paid", "overdue"].includes(invoice.status)));
  let activeInvoices = $derived(invoices.filter((invoice) => invoice.status !== "void"));
  let totalPaid = $derived(activeInvoices.reduce((sum, invoice) => sum + invoice.paidAmount, 0));
  let totalOutstanding = $derived(payableInvoices.reduce((sum, invoice) => sum + invoice.remaining, 0));
  let paidCount = $derived(invoices.filter((invoice) => invoice.status === "paid").length);
  let progress = $derived(order.totalAmount > 0 ? Math.min(100, Math.round((totalPaid / order.totalAmount) * 100)) : 0);
  let canCancel = $derived(canEdit && (order.status === "booking" || order.status === "active"));

  const SCHEDULE_LABEL: Record<string, string> = { pending: "Menunggu", paid: "Lunas", overdue: "Lewat tempo", cancelled: "Dibatalkan" };
  const SCHEDULE_TONE: Record<string, string> = { pending: "badge-sky", paid: "badge-green", overdue: "badge-red", cancelled: "badge-muted" };
  const AGREEMENT_LABEL: Record<string, string> = { active: "Berjalan", completed: "Selesai", cancelled: "Dibatalkan" };

  async function reload() {
    const fresh = await api<OrderDetail>(`/orders/${detail.order.id}`);
    detail = fresh;
  }

  /* ---------- Batalkan pesanan ---------- */
  let cancelOpen = $state(false);
  let cancelReason = $state("");
  let cancelFieldError = $state("");
  let cancelError = $state("");
  let cancelBusy = $state(false);

  function askCancel() {
    cancelReason = "";
    cancelFieldError = "";
    cancelError = "";
    cancelOpen = true;
  }

  function closeCancel() {
    if (cancelBusy) return;
    cancelOpen = false;
  }

  async function confirmCancel(event: SubmitEvent) {
    event.preventDefault();
    cancelError = "";
    cancelFieldError = "";
    if (cancelReason.trim().length < 5) {
      cancelFieldError = "Alasan pembatalan minimal 5 karakter.";
      return;
    }
    cancelBusy = true;
    try {
      await api(`/orders/${detail.order.id}/cancel`, { method: "POST", body: { reason: cancelReason.trim() } });
      toastSuccess("Pesanan dibatalkan", `Pesanan ${detail.order.code} dibatalkan dan kavling ${detail.order.plot.code} kembali tersedia.`);
      cancelOpen = false;
      await reload();
    } catch (error) {
      if (error instanceof ApiError) {
        cancelFieldError = error.field("reason") ?? "";
        cancelError = error.errors.length && cancelFieldError ? "" : errorMessage(error);
      } else {
        cancelError = errorMessage(error);
      }
    } finally {
      cancelBusy = false;
    }
  }

  function invoiceLabel(kind: string, installmentNo: number | null): string {
    const base = INVOICE_KIND_LABEL[kind] ?? kind;
    return installmentNo ? `${base} ke-${installmentNo}` : base;
  }
</script>

<svelte:head><title>{order.code} · Pemesanan · Pusara</title></svelte:head>

<nav class="mb-5 flex items-center gap-1.5 text-xs font-semibold text-muted" aria-label="Breadcrumb">
  <a href="/app/pemesanan" class="link-quiet">Pemesanan</a>
  <Icon name="chevron-right" size={13} />
  <span class="tabular text-ink">{order.code}</span>
</nav>

<header class="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
  <div class="min-w-0">
    <div class="flex flex-wrap items-center gap-2">
      <p class="eyebrow">Pesanan</p>
      <StatusBadge kind="order" value={order.status} />
    </div>
    <h1 class="tabular mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">{order.code}</h1>
    <p class="mt-2 text-sm text-muted">
      {order.customer.fullName} · Kavling {order.plot.code} · dibuat {formatDateTime(order.createdAt)}{order.createdByName ? ` oleh ${order.createdByName}` : ""}
    </p>
  </div>
  <div class="flex flex-wrap gap-2">
    {#if payableInvoices.length > 0}
      <a href="/app/tagihan/{payableInvoices[0].id}" class="btn btn-primary">
        <Icon name="wallet" size={17} /> Tagihan berikutnya
      </a>
    {/if}
    {#if canCancel}
      <button type="button" class="btn btn-quiet-danger" onclick={askCancel}>
        <Icon name="block" size={16} /> Batalkan pesanan
      </button>
    {/if}
  </div>
</header>

{#if order.status === "booking"}
  <div class="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brass/30 bg-brass-soft/70 px-4 py-3.5 sm:px-5">
    <div class="flex items-start gap-2.5 text-sm text-brass-dark">
      <Icon name="clock" size={18} class="mt-0.5 shrink-0" />
      <p class="leading-relaxed">
        <strong class="font-bold">Booking menunggu pembayaran.</strong>
        {#if order.expiresAt}
          Batas waktu pembayaran {formatDateTime(order.expiresAt)}. Bila belum ada pembayaran terkonfirmasi sampai batas waktu, pesanan kedaluwarsa otomatis dan kavling kembali tersedia.
        {:else}
          Selesaikan pembayaran pertama agar pesanan menjadi aktif.
        {/if}
      </p>
    </div>
    {#if payableInvoices.length > 0}
      <a href="/app/tagihan/{payableInvoices[0].id}" class="btn btn-brass btn-sm shrink-0">Buka tagihan</a>
    {/if}
  </div>
{:else if order.status === "cancelled" || order.status === "expired"}
  <div class="mt-5 flex items-start gap-2.5 rounded-xl border border-clay/25 bg-clay-soft/80 px-4 py-3.5 text-sm text-clay sm:px-5">
    <Icon name="alert" size={18} class="mt-0.5 shrink-0" />
    <p class="leading-relaxed">
      <strong class="font-bold">Pesanan {order.status === "expired" ? "kedaluwarsa" : "dibatalkan"}</strong>
      {#if order.cancelledAt} pada {formatDateTime(order.cancelledAt)}{/if}.{order.cancelReason ? ` Alasan: ${order.cancelReason}` : ""}
      {#if order.status === "cancelled"} Tagihan pesanan ini sudah di-void dan kavling kembali tersedia.{/if}
    </p>
  </div>
{:else if order.status === "completed"}
  <div class="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-forest/20 bg-forest-soft/60 px-4 py-3.5 sm:px-5">
    <div class="flex items-start gap-2.5 text-sm text-forest">
      <Icon name="check" size={18} class="mt-0.5 shrink-0" />
      <p class="leading-relaxed">
        <strong class="font-bold">Pesanan selesai.</strong> Kavling {order.plot.code} sudah lunas dan berstatus terjual. Catat pemakaman dilakukan dari peta kavling.
      </p>
    </div>
    <a href="/app/kavling" class="btn btn-quiet-forest btn-sm shrink-0"><Icon name="map" size={15} /> Buka peta kavling</a>
  </div>
{/if}

<div class="mt-6 grid gap-5 xl:grid-cols-3">
  <div class="space-y-5 xl:col-span-2">
    <!-- Informasi pesanan -->
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Informasi pesanan</h2>
        <span class="badge badge-muted badge-plain">{SCHEME_LABEL[order.scheme] ?? order.scheme}</span>
      </div>
      <dl class="grid gap-x-6 gap-y-4 p-5 sm:grid-cols-2 sm:p-6">
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Kavling</dt>
          <dd class="mt-1 text-sm font-bold text-ink">
            {order.plot.code}
            <span class="mt-0.5 block text-xs font-semibold text-muted">
              {order.plot.cluster.name} ({order.plot.cluster.code}) · Blok {order.plot.block.name} · {order.plotTypeName}
            </span>
          </dd>
        </div>
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Pelanggan</dt>
          <dd class="mt-1 text-sm font-bold text-ink">
            <a href="/app/pelanggan/{order.customer.id}" class="link">{order.customer.fullName}</a>
            <span class="mt-0.5 block text-xs font-semibold text-muted">
              {order.customer.code} · {order.customer.phone}{order.customer.email ? ` · ${order.customer.email}` : ""}
            </span>
            {#if order.customer.identityNumber}
              <span class="mt-0.5 block text-xs font-semibold text-muted">Identitas: {order.customer.identityNumber}</span>
            {/if}
          </dd>
        </div>
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Harga kavling</dt>
          <dd class="tabular mt-1 text-sm font-semibold text-ink">{formatMoney(order.unitPrice)}</dd>
        </div>
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Biaya administrasi</dt>
          <dd class="tabular mt-1 text-sm font-semibold text-ink">{formatMoney(order.adminFee)}</dd>
        </div>
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Total pesanan</dt>
          <dd class="tabular mt-1 font-display text-xl font-semibold text-forest">{formatMoney(order.totalAmount)}</dd>
        </div>
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Skema pembayaran</dt>
          <dd class="mt-1 text-sm font-semibold text-ink">
            {order.scheme === "full" ? "Bayar penuh" : `Cicilan ${agreement ? `${agreement.tenor} bulan` : ""}`}
          </dd>
        </div>
        {#if order.customer.address}
          <div class="sm:col-span-2">
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Alamat pelanggan</dt>
            <dd class="mt-1 text-sm leading-relaxed text-ink">{order.customer.address}</dd>
          </div>
        {/if}
        {#if order.notes}
          <div class="sm:col-span-2">
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Catatan</dt>
            <dd class="mt-1 text-sm leading-relaxed text-ink">{order.notes}</dd>
          </div>
        {/if}
      </dl>
    </section>

    <!-- Akad & jadwal -->
    {#if agreement}
      <section class="panel">
        <div class="panel-head">
          <h2 class="panel-title">Akad & jadwal angsuran</h2>
          <span class="badge {agreement.status === 'active' ? 'badge-green' : agreement.status === 'completed' ? 'badge-sage' : 'badge-muted'}">
            {AGREEMENT_LABEL[agreement.status] ?? agreement.status}
          </span>
        </div>
        <dl class="grid gap-4 border-b border-line p-5 sm:grid-cols-3 sm:p-6">
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Uang muka</dt>
            <dd class="tabular mt-1 text-sm font-bold text-ink">{formatMoney(agreement.downPayment)}</dd>
          </div>
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Tenor</dt>
            <dd class="tabular mt-1 text-sm font-bold text-ink">{agreement.tenor} bulan</dd>
          </div>
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Angsuran per bulan</dt>
            <dd class="tabular mt-1 text-sm font-bold text-ink">{formatMoney(agreement.installmentAmount)}</dd>
          </div>
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Angsuran terakhir</dt>
            <dd class="tabular mt-1 text-sm font-bold text-ink">{formatMoney(agreement.finalInstallmentAmount)}</dd>
          </div>
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Tanggal akad</dt>
            <dd class="mt-1 text-sm font-semibold text-ink">{formatDate(agreement.orderDate)}</dd>
          </div>
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Pembayaran terakhir</dt>
            <dd class="mt-1 text-sm font-semibold text-ink">{formatDate(agreement.lastPaymentDate)}</dd>
          </div>
        </dl>

        {#if detail.schedules.length > 0}
          <div class="table-scroll">
            <table class="data responsive">
              <thead>
                <tr>
                  <th>Angsuran</th>
                  <th>Jatuh tempo</th>
                  <th class="text-right">Tagihan</th>
                  <th class="text-right">Dibayar</th>
                  <th>Status</th>
                  <th data-label=""></th>
                </tr>
              </thead>
              <tbody>
                {#each detail.schedules as schedule (schedule.id)}
                  <tr>
                    <td data-label="Angsuran" class="cell-block">
                      <span class="font-bold text-ink">Ke-{schedule.installmentNo}</span>
                      <span class="tabular mt-0.5 block text-xs font-semibold text-muted">{schedule.invoiceCode}</span>
                    </td>
                    <td data-label="Jatuh tempo" class="font-semibold text-ink">{formatDate(schedule.dueDate)}</td>
                    <td data-label="Tagihan" class="num font-semibold">{formatMoney(schedule.amountDue)}</td>
                    <td data-label="Dibayar" class="num font-semibold">{formatMoney(schedule.amountPaid)}</td>
                    <td data-label="Status">
                      <span class="badge {SCHEDULE_TONE[schedule.status] ?? 'badge-muted'}">{SCHEDULE_LABEL[schedule.status] ?? schedule.status}</span>
                    </td>
                    <td data-label="" class="text-right">
                      <a href="/app/tagihan/{schedule.invoiceId}" class="link text-xs">Buka tagihan</a>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </section>
    {/if}

    <!-- Tagihan -->
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Tagihan</h2>
        <span class="badge badge-muted badge-plain">{paidCount} dari {activeInvoices.length} lunas</span>
      </div>
      {#if invoices.length === 0}
        <p class="px-5 py-6 text-sm text-muted sm:px-6">Belum ada tagihan untuk pesanan ini.</p>
      {:else}
        <div class="table-scroll">
          <table class="data responsive">
            <thead>
              <tr>
                <th>Tagihan</th>
                <th>Jatuh tempo</th>
                <th class="text-right">Total</th>
                <th class="text-right">Dibayar</th>
                <th class="text-right">Sisa</th>
                <th>Status</th>
                <th data-label=""></th>
              </tr>
            </thead>
            <tbody>
              {#each invoices as invoice (invoice.id)}
                <tr>
                  <td data-label="Tagihan" class="cell-block">
                    <a href="/app/tagihan/{invoice.id}" class="tabular font-bold text-ink hover:text-forest">{invoice.code}</a>
                    <span class="mt-0.5 block text-xs font-semibold text-muted">{invoiceLabel(invoice.kind, invoice.installmentNo)}</span>
                  </td>
                  <td data-label="Jatuh tempo" class="font-semibold text-ink">{formatDate(invoice.dueDate)}</td>
                  <td data-label="Total" class="num font-semibold">{formatMoney(invoice.totalAmount)}</td>
                  <td data-label="Dibayar" class="num font-semibold">{formatMoney(invoice.paidAmount)}</td>
                  <td data-label="Sisa" class="num font-bold {invoice.status === 'void' ? 'text-muted' : invoice.remaining > 0 ? 'text-ink' : 'text-muted'}">
                    {invoice.status === "void" ? "—" : formatMoney(invoice.remaining)}
                  </td>
                  <td data-label="Status">
                    <StatusBadge kind="invoice" value={invoice.status} />
                    {#if invoice.status === "overdue"}
                      <span class="mt-0.5 block text-xs font-semibold text-muted">{INVOICE_STATUS.overdue}</span>
                    {/if}
                  </td>
                  <td data-label="" class="text-right">
                    {#if ["issued", "partially_paid", "overdue"].includes(invoice.status)}
                      <a href="/app/tagihan/{invoice.id}" class="btn btn-primary btn-sm min-h-9">Bayar</a>
                    {:else}
                      <a href="/app/tagihan/{invoice.id}" class="btn btn-secondary btn-sm min-h-9">Buka</a>
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </section>

    <!-- Pembayaran -->
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Pembayaran</h2>
        <span class="badge badge-muted badge-plain">{detail.payments.length} transaksi</span>
      </div>
      {#if detail.payments.length === 0}
        <p class="px-5 py-6 text-sm text-muted sm:px-6">Belum ada pembayaran yang dicatat untuk pesanan ini.</p>
      {:else}
        <div class="table-scroll">
          <table class="data responsive">
            <thead>
              <tr>
                <th>Pembayaran</th>
                <th>Tagihan</th>
                <th class="text-right">Jumlah</th>
                <th>Tanggal bayar</th>
                <th>Metode</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {#each detail.payments as payment (payment.id)}
                <tr>
                  <td data-label="Pembayaran" class="cell-block">
                    <span class="tabular font-bold text-ink">{payment.code}</span>
                    {#if payment.recordedByName}
                      <span class="mt-0.5 block text-xs font-semibold text-muted">Dicatat {payment.recordedByName}</span>
                    {/if}
                  </td>
                  <td data-label="Tagihan">
                    <a href="/app/tagihan/{payment.invoiceId}" class="tabular link text-xs">{payment.invoiceCode}</a>
                  </td>
                  <td data-label="Jumlah" class="num font-bold text-ink">{formatMoney(payment.amount)}</td>
                  <td data-label="Tanggal bayar" class="font-semibold text-ink">{formatDate(payment.paidAt)}</td>
                  <td data-label="Metode" class="font-semibold text-ink">
                    {payment.paymentMethodName}
                    {#if payment.reference}<span class="mt-0.5 block text-xs font-semibold text-muted">Ref. {payment.reference}</span>{/if}
                  </td>
                  <td data-label="Status">
                    <StatusBadge kind="payment" value={payment.status} />
                    {#if payment.status === "rejected" && payment.rejectReason}
                      <span class="mt-1 block max-w-52 text-xs leading-relaxed font-semibold text-clay">{payment.rejectReason}</span>
                    {:else if payment.status === "voided" && payment.voidReason}
                      <span class="mt-1 block max-w-52 text-xs leading-relaxed font-semibold text-muted">{payment.voidReason}</span>
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </section>
  </div>

  <!-- Samping -->
  <aside class="space-y-5">
    <section class="panel panel-pad">
      <h2 class="panel-title">Posisi pembayaran</h2>
      <p class="tabular mt-4 font-display text-3xl leading-none font-semibold {totalOutstanding > 0 ? 'text-ink' : 'text-forest'}">
        {formatMoney(totalOutstanding)}
      </p>
      <p class="mt-1.5 text-xs font-semibold text-muted">{totalOutstanding > 0 ? "Sisa tagihan yang belum lunas" : "Tidak ada tagihan tersisa"}</p>

      <div class="mt-4 h-2 overflow-hidden rounded-full bg-soft" role="progressbar" aria-label="Progres pembayaran" aria-valuemin="0" aria-valuemax="100" aria-valuenow={progress}>
        <div class="h-full rounded-full bg-forest transition-[width]" style="width: {progress}%"></div>
      </div>
      <p class="mt-1.5 text-xs font-semibold text-muted">{progress}% dari total pesanan sudah terbayar</p>

      <dl class="mt-4 space-y-3 border-t border-line pt-4 text-sm">
        <div class="flex items-center justify-between gap-3">
          <dt class="font-semibold text-muted">Total pesanan</dt>
          <dd class="tabular font-bold text-ink">{formatMoney(order.totalAmount)}</dd>
        </div>
        <div class="flex items-center justify-between gap-3">
          <dt class="font-semibold text-muted">Terbayar (terkonfirmasi)</dt>
          <dd class="tabular font-bold text-forest">{formatMoney(totalPaid)}</dd>
        </div>
        <div class="flex items-center justify-between gap-3">
          <dt class="font-semibold text-muted">Tagihan lunas</dt>
          <dd class="tabular font-bold text-ink">{paidCount}/{activeInvoices.length}</dd>
        </div>
      </dl>

      <a href="/app/tagihan?q={encodeURIComponent(order.code)}" class="btn btn-secondary mt-4 w-full">
        <Icon name="invoice" size={16} /> Semua tagihan pesanan
      </a>
    </section>

    <section class="panel panel-pad">
      <h2 class="panel-title">Tautan terkait</h2>
      <ul class="mt-3 space-y-2 text-sm">
        <li>
          <a href="/app/pelanggan/{order.customer.id}" class="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 font-semibold text-ink transition hover:bg-ivory">
            <span class="inline-flex items-center gap-2"><Icon name="users" size={16} class="text-muted" /> Profil pelanggan</span>
            <Icon name="chevron-right" size={15} class="text-muted" />
          </a>
        </li>
        <li>
          <a href="/app/kavling" class="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 font-semibold text-ink transition hover:bg-ivory">
            <span class="inline-flex items-center gap-2"><Icon name="map" size={16} class="text-muted" /> Peta kavling</span>
            <Icon name="chevron-right" size={15} class="text-muted" />
          </a>
        </li>
        {#if order.requestId}
          <li>
            <a href="/app/pemesanan?tab=permintaan" class="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 font-semibold text-ink transition hover:bg-ivory">
              <span class="inline-flex items-center gap-2"><Icon name="clipboard" size={16} class="text-muted" /> Permintaan publik asal</span>
              <Icon name="chevron-right" size={15} class="text-muted" />
            </a>
          </li>
        {/if}
      </ul>
    </section>
  </aside>
</div>

<!-- Modal pembatalan -->
<Modal open={cancelOpen} size="narrow" title="Batalkan pesanan {order.code}?" onclose={closeCancel}>
  <form class="space-y-4" novalidate onsubmit={confirmCancel}>
    <p class="text-sm leading-relaxed text-muted">
      Seluruh tagihan pesanan ini akan di-void, pembayaran yang masih menunggu ditolak, dan kavling <strong class="font-bold text-ink">{order.plot.code}</strong> kembali tersedia. Tindakan ini tidak dapat diurungkan.
    </p>
    {#if cancelError}
      <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
        <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{cancelError}</span>
      </div>
    {/if}
    <div>
      <label class="label" for="cancel-reason">Alasan pembatalan <span class="text-clay">*</span></label>
      <textarea
        id="cancel-reason"
        class="textarea {cancelFieldError ? 'input-invalid' : ''}"
        rows="3"
        maxlength="500"
        placeholder="Contoh: pelanggan mengurungkan pemesanan"
        bind:value={cancelReason}
      ></textarea>
      {#if cancelFieldError}<p class="field-error">{cancelFieldError}</p>{/if}
    </div>
    <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
      <button type="button" class="btn btn-secondary" onclick={closeCancel} disabled={cancelBusy}>Kembali</button>
      <button type="submit" class="btn btn-danger" disabled={cancelBusy}>
        {cancelBusy ? "Membatalkan…" : "Batalkan pesanan"}
      </button>
    </div>
  </form>
</Modal>

<script lang="ts">
  import { api, ApiError, errorMessage, newIdempotencyKey } from "$lib/api";
  import Icon from "$lib/components/Icon.svelte";
  import Modal from "$lib/components/Modal.svelte";
  import StatusBadge from "$lib/components/StatusBadge.svelte";
  import {
    canFinance,
    formatDate,
    formatDateTime,
    formatInputDate,
    formatMoney,
    INVOICE_KIND_LABEL,
    SCHEME_LABEL,
  } from "$lib/format";
  import { toastSuccess } from "$lib/toast.svelte";
  import type { InvoiceDetail, InvoicePayment } from "$lib/types";

  let { data } = $props();

  let detail = $state<InvoiceDetail>(data.detail);
  let reference = data.reference;
  let site = data.site;

  let invoice = $derived(detail.invoice);
  let payments = $derived(detail.payments);
  let canVerify = $derived(canFinance(data.user.role));
  let isManager = $derived(data.user.role === "manager");
  let isInstallment = $derived(invoice.kind === "installment");
  let payable = $derived(["issued", "partially_paid", "overdue"].includes(invoice.status));

  let pendingPayments = $derived(payments.filter((item) => item.status === "pending"));
  let pendingTotal = $derived(pendingPayments.reduce((sum, item) => sum + item.amount, 0));
  let availableToRecord = $derived(Math.max(0, invoice.remaining - pendingTotal));
  let confirmedTotal = $derived(payments.filter((item) => item.status === "confirmed").reduce((sum, item) => sum + item.amount, 0));
  let progress = $derived(invoice.totalAmount > 0 ? Math.min(100, Math.round((invoice.paidAmount / invoice.totalAmount) * 100)) : 0);
  let today = $derived(formatInputDate());

  let kindLabel = $derived.by(() => {
    const base = INVOICE_KIND_LABEL[invoice.kind] ?? invoice.kind;
    return invoice.installmentNo ? `${base} ke-${invoice.installmentNo}` : base;
  });

  function paymentCode(payment: InvoicePayment): string {
    return payment.code;
  }

  async function reload() {
    const fresh = await api<InvoiceDetail>(`/invoices/${invoice.id}`);
    detail = fresh;
  }

  function descriptionFor(payment: InvoicePayment): string {
    const parts: string[] = [];
    if (payment.recordedByName) parts.push(`Dicatat ${payment.recordedByName}${payment.createdAt ? ` · ${formatDateTime(payment.createdAt)}` : ""}`);
    if (payment.status === "confirmed" && payment.confirmedByName) {
      parts.push(`Dikonfirmasi ${payment.confirmedByName}${payment.confirmedAt ? ` · ${formatDateTime(payment.confirmedAt)}` : ""}`);
    }
    if (payment.status === "rejected" && payment.rejectedByName) {
      parts.push(`Ditolak ${payment.rejectedByName}${payment.rejectedAt ? ` · ${formatDateTime(payment.rejectedAt)}` : ""}`);
    }
    if (payment.status === "voided" && payment.voidedByName) {
      parts.push(`Di-void ${payment.voidedByName}${payment.voidedAt ? ` · ${formatDateTime(payment.voidedAt)}` : ""}`);
    }
    return parts.join(" — ");
  }

  /* ---------- Catat pembayaran ---------- */
  let payOpen = $state(false);
  let amount = $state("");
  let paidAt = $state("");
  let paymentMethodId = $state("");
  let referenceNo = $state("");
  let notes = $state("");
  let immediate = $state(true);
  let payErrors = $state<Record<string, string | undefined>>({});
  let payError = $state("");
  let payBusy = $state(false);
  let lastPaySignature = "";
  let payIdemKey = "";

  function clearPayError(key: string) {
    if (payErrors[key]) payErrors = { ...payErrors, [key]: undefined };
  }

  function openPay() {
    amount = availableToRecord > 0 ? String(availableToRecord) : "";
    paidAt = formatInputDate();
    paymentMethodId = String(reference.paymentMethods[0]?.id ?? "");
    referenceNo = "";
    notes = "";
    immediate = true;
    payErrors = {};
    payError = "";
    lastPaySignature = "";
    payIdemKey = "";
    payOpen = true;
  }

  function closePay() {
    if (payBusy) return;
    payOpen = false;
  }

  function useAvailable() {
    if (availableToRecord > 0) {
      amount = String(availableToRecord);
      clearPayError("amount");
    }
  }

  let amountNumber = $derived(amount === "" ? NaN : Number(amount));
  let pendingAfter = $derived.by(() => {
    if (!Number.isFinite(amountNumber) || amountNumber <= 0) return null;
    if (!Number.isInteger(amountNumber)) return null;
    return Math.max(0, availableToRecord - amountNumber);
  });

  async function submitPay(event: SubmitEvent) {
    event.preventDefault();
    if (payBusy) return;
    payError = "";
    const errors: Record<string, string | undefined> = {};

    const value = amount === "" ? NaN : Number(amount);
    if (amount === "" || !Number.isFinite(value) || !Number.isInteger(value) || value < 1) {
      errors.amount = "Jumlah pembayaran harus bilangan bulat minimal Rp 1.";
    } else if (value > availableToRecord) {
      errors.amount =
        availableToRecord <= 0
          ? "Sisa tagihan sudah tertutup pembayaran lain yang menunggu konfirmasi."
          : pendingTotal > 0
            ? `Jumlah melebihi sisa tagihan yang belum tercatat (${formatMoney(availableToRecord)}), karena sudah dikurangi pembayaran yang menunggu verifikasi.`
            : `Jumlah melebihi sisa tagihan (${formatMoney(availableToRecord)}).`;
    } else if (!isInstallment && value !== availableToRecord) {
      errors.amount = `Tagihan ${invoice.kind === "full" ? "penuh" : "uang muka"} wajib dibayar tepat sebesar ${formatMoney(availableToRecord)}.`;
    }

    if (!paidAt) errors.paidAt = "Tanggal pembayaran wajib diisi.";
    else if (paidAt > today) errors.paidAt = "Tanggal pembayaran tidak boleh di masa depan.";

    if (!paymentMethodId) errors.paymentMethodId = "Pilih metode pembayaran.";
    if (referenceNo.length > 120) errors.reference = "Referensi maksimal 120 karakter.";
    if (notes.length > 500) errors.notes = "Catatan maksimal 500 karakter.";

    payErrors = errors;
    if (Object.keys(errors).length > 0) {
      payError = "Periksa kembali isian yang ditandai.";
      return;
    }

    const payload = {
      amount: value,
      paidAt,
      paymentMethodId: Number(paymentMethodId),
      reference: referenceNo.trim() || undefined,
      notes: notes.trim() || undefined,
      status: isManager ? "pending" : immediate ? "confirmed" : "pending",
    };
    const signature = JSON.stringify(payload);
    if (signature !== lastPaySignature) {
      lastPaySignature = signature;
      payIdemKey = newIdempotencyKey("pay");
    }

    payBusy = true;
    try {
      const result = await api<{ id: string; code: string; invoiceId: string; status: string; replayed: boolean }>(
        `/invoices/${invoice.id}/payments`,
        { method: "POST", body: payload, idempotencyKey: payIdemKey },
      );
      toastSuccess(
        result.replayed ? "Pembayaran sudah tercatat" : "Pembayaran dicatat",
        result.status === "confirmed"
          ? `Pembayaran ${result.code} sebesar ${formatMoney(value)} tercatat dan dikonfirmasi.`
          : `Pembayaran ${result.code} sebesar ${formatMoney(value)} menunggu verifikasi keuangan.`,
      );
      payOpen = false;
      await reload();
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) {
          if (["amount", "paidAt", "paymentMethodId", "reference", "notes"].includes(item.path)) mapped[item.path] = item.message;
        }
        if (error.code === "OVERPAYMENT" || error.code === "PARTIAL_NOT_ALLOWED") {
          mapped.amount = mapped.amount ?? error.message;
        }
        payErrors = mapped;
        payError = mapped.amount ? "" : errorMessage(error);
        if (error.code === "INVOICE_NOT_PAYABLE") await reload().catch(() => undefined);
      } else {
        payError = errorMessage(error);
      }
    } finally {
      payBusy = false;
    }
  }

  /* ---------- Konfirmasi pembayaran ---------- */
  let confirmTarget = $state<InvoicePayment | null>(null);
  let confirmBusy = $state(false);
  let confirmError = $state("");

  function askConfirm(payment: InvoicePayment) {
    confirmError = "";
    confirmTarget = payment;
  }

  function closeConfirm() {
    if (confirmBusy) return;
    confirmTarget = null;
  }

  async function runConfirm() {
    if (!confirmTarget || confirmBusy) return;
    confirmBusy = true;
    confirmError = "";
    const target = confirmTarget;
    try {
      await api(`/payments/${target.id}/confirm`, { method: "POST" });
      toastSuccess("Pembayaran dikonfirmasi", `Pembayaran ${target.code} sebesar ${formatMoney(target.amount)} sudah tercatat lunas.`);
      confirmTarget = null;
      await reload();
    } catch (error) {
      confirmError = errorMessage(error);
    } finally {
      confirmBusy = false;
    }
  }

  /* ---------- Tolak / void dengan alasan ---------- */
  type ReasonKind = "reject" | "voidPayment" | "voidInvoice";
  interface ReasonState {
    kind: ReasonKind;
    paymentId: string;
    targetCode: string;
    amount: number;
  }
  let reasonState = $state<ReasonState | null>(null);
  let reasonValue = $state("");
  let reasonError = $state("");
  let reasonBusy = $state(false);

  function askReason(kind: ReasonKind, payment: InvoicePayment | null = null) {
    reasonValue = "";
    reasonError = "";
    if (kind === "voidInvoice") {
      reasonState = { kind, paymentId: "", targetCode: invoice.code, amount: invoice.remaining };
    } else if (payment) {
      reasonState = { kind, paymentId: payment.id, targetCode: payment.code, amount: payment.amount };
    }
  }

  function closeReason() {
    if (reasonBusy) return;
    reasonState = null;
  }

  let reasonMeta = $derived.by(() => {
    const state = reasonState;
    if (!state) return { title: "", description: "", label: "", confirm: "", danger: true };
    if (state.kind === "reject") {
      return {
        title: `Tolak pembayaran ${state.targetCode}?`,
        description: `Pembayaran sebesar ${formatMoney(state.amount)} akan ditolak dan tidak dihitung ke tagihan. Pelanggan perlu mencatat pembayaran baru.`,
        label: "Alasan penolakan",
        confirm: "Tolak pembayaran",
        danger: true,
      };
    }
    if (state.kind === "voidPayment") {
      return {
        title: `Void pembayaran ${state.targetCode}?`,
        description: `Pembayaran terkonfirmasi sebesar ${formatMoney(state.amount)} akan di-void. Status tagihan dan pesanan dihitung ulang.`,
        label: "Alasan void pembayaran",
        confirm: "Void pembayaran",
        danger: true,
      };
    }
    return {
      title: `Void tagihan ${invoice.code}?`,
      description:
        "Tagihan tidak lagi dapat menerima pembayaran, pembayaran yang masih menunggu verifikasi ditolak, dan sisa tagihan dihapus dari piutang. Tindakan ini tidak dapat diurungkan.",
      label: "Alasan void tagihan",
      confirm: "Void tagihan",
      danger: true,
    };
  });

  async function submitReason(event: SubmitEvent) {
    event.preventDefault();
    if (!reasonState || reasonBusy) return;
    const text = reasonValue.trim();
    if (text.length < 3) {
      reasonError = "Alasan minimal 3 karakter.";
      return;
    }
    reasonBusy = true;
    reasonError = "";
    const state = reasonState;
    try {
      if (state.kind === "reject") {
        await api(`/payments/${state.paymentId}/reject`, { method: "POST", body: { reason: text } });
        toastSuccess("Pembayaran ditolak", `Pembayaran ${state.targetCode} ditolak.`);
      } else if (state.kind === "voidPayment") {
        await api(`/payments/${state.paymentId}/void`, { method: "POST", body: { reason: text } });
        toastSuccess("Pembayaran di-void", `Pembayaran ${state.targetCode} di-void dan status tagihan dihitung ulang.`);
      } else {
        await api(`/invoices/${invoice.id}/void`, { method: "POST", body: { reason: text } });
        toastSuccess("Tagihan di-void", `Tagihan ${invoice.code} di-void dan tidak lagi dapat menerima pembayaran.`);
      }
      reasonState = null;
      await reload();
    } catch (error) {
      if (error instanceof ApiError) {
        const fieldMessage = error.field("reason");
        reasonError = fieldMessage ?? errorMessage(error);
      } else {
        reasonError = errorMessage(error);
      }
    } finally {
      reasonBusy = false;
    }
  }
</script>

<svelte:head><title>{invoice.code} · Tagihan · Pusara</title></svelte:head>

<nav class="mb-5 flex items-center gap-1.5 text-xs font-semibold text-muted" aria-label="Breadcrumb">
  <a href="/app/tagihan" class="link-quiet">Tagihan</a>
  <Icon name="chevron-right" size={13} />
  <span class="tabular text-ink">{invoice.code}</span>
</nav>

<header class="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
  <div class="min-w-0">
    <div class="flex flex-wrap items-center gap-2">
      <p class="eyebrow">Tagihan</p>
      <StatusBadge kind="invoice" value={invoice.status} />
    </div>
    <h1 class="tabular mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">{invoice.code}</h1>
    <p class="mt-2 text-sm text-muted">
      {kindLabel} · Pesanan <a href="/app/pemesanan/{invoice.orderId}" class="link">{invoice.orderCode}</a> · {invoice.customer.fullName} · Kavling {invoice.plot.code}
    </p>
  </div>
  <div class="flex flex-wrap gap-2">
    {#if payable}
      <button type="button" class="btn btn-primary" onclick={openPay}>
        <Icon name="wallet" size={17} /> Catat pembayaran
      </button>
    {/if}
    {#if canVerify && invoice.status !== "void"}
      <button type="button" class="btn btn-quiet-danger" onclick={() => askReason("voidInvoice")}>
        <Icon name="block" size={16} /> Void tagihan
      </button>
    {/if}
  </div>
</header>

{#if invoice.status === "overdue" && invoice.daysOverdue > 0}
  <div class="mt-5 flex items-start gap-2.5 rounded-xl border border-clay/25 bg-clay-soft/80 px-4 py-3.5 text-sm text-clay sm:px-5">
    <Icon name="alert" size={18} class="mt-0.5 shrink-0" />
    <p class="leading-relaxed">
      <strong class="font-bold">Lewat tempo {invoice.daysOverdue} hari.</strong>
      Jatuh tempo {formatDate(invoice.dueDate)}. Sisa tagihan {formatMoney(invoice.remaining)} belum lunas.
    </p>
  </div>
{:else if invoice.status === "void"}
  <div class="mt-5 flex items-start gap-2.5 rounded-xl border border-line bg-soft/70 px-4 py-3.5 text-sm text-muted sm:px-5">
    <Icon name="block" size={18} class="mt-0.5 shrink-0" />
    <p class="leading-relaxed">
      <strong class="font-bold text-ink">Tagihan di-void</strong>
      {#if invoice.voidedAt} pada {formatDateTime(invoice.voidedAt)}{/if}.{invoice.voidReason ? ` Alasan: ${invoice.voidReason}` : ""}
      Tagihan ini tidak dapat menerima pembayaran.
    </p>
  </div>
{:else if invoice.status === "paid"}
  <div class="mt-5 flex items-start gap-2.5 rounded-xl border border-forest/20 bg-forest-soft/60 px-4 py-3.5 text-sm text-forest sm:px-5">
    <Icon name="check" size={18} class="mt-0.5 shrink-0" />
    <p class="leading-relaxed">
      <strong class="font-bold">Tagihan lunas</strong>
      {#if invoice.paidAt} pada {formatDateTime(invoice.paidAt)}{/if}. Total terbayar {formatMoney(invoice.paidAmount)} dari {formatMoney(invoice.totalAmount)}.
    </p>
  </div>
{/if}

<div class="mt-6 grid gap-5 xl:grid-cols-3">
  <div class="space-y-5 xl:col-span-2">
    <!-- Ringkasan tagihan -->
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Ringkasan tagihan</h2>
        <span class="badge badge-muted badge-plain">{SCHEME_LABEL[invoice.scheme] ?? invoice.scheme}</span>
      </div>
      <dl class="grid gap-x-6 gap-y-4 p-5 sm:grid-cols-2 sm:p-6">
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Pelanggan</dt>
          <dd class="mt-1 text-sm font-bold text-ink">
            <a href="/app/pelanggan/{invoice.customer.id}" class="link">{invoice.customer.fullName}</a>
            <span class="mt-0.5 block text-xs font-semibold text-muted">{invoice.customer.code} · {invoice.customer.phone}</span>
          </dd>
        </div>
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Kavling</dt>
          <dd class="mt-1 text-sm font-bold text-ink">
            {invoice.plot.code}
            <span class="mt-0.5 block text-xs font-semibold text-muted">{invoice.plot.clusterName} · Blok {invoice.plot.blockName}</span>
          </dd>
        </div>
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Jatuh tempo</dt>
          <dd class="mt-1 text-sm font-semibold text-ink">
            {formatDate(invoice.dueDate)}
            {#if invoice.status === "overdue" && invoice.daysOverdue > 0}
              <span class="mt-0.5 block text-xs font-semibold text-clay">{invoice.daysOverdue} hari lewat tempo</span>
            {/if}
          </dd>
        </div>
        <div>
          <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Diterbitkan</dt>
          <dd class="mt-1 text-sm font-semibold text-ink">{formatDateTime(invoice.issuedAt)}</dd>
        </div>
        {#if invoice.paidAt}
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Lunas pada</dt>
            <dd class="mt-1 text-sm font-semibold text-ink">{formatDateTime(invoice.paidAt)}</dd>
          </div>
        {/if}
        {#if invoice.voidedAt}
          <div>
            <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Di-void pada</dt>
            <dd class="mt-1 text-sm font-semibold text-ink">{formatDateTime(invoice.voidedAt)}</dd>
          </div>
          {#if invoice.voidReason}
            <div class="sm:col-span-2">
              <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Alasan void</dt>
              <dd class="mt-1 text-sm leading-relaxed text-ink">{invoice.voidReason}</dd>
            </div>
          {/if}
        {/if}
      </dl>
    </section>

    <!-- Pembayaran -->
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Pembayaran</h2>
        <span class="badge badge-muted badge-plain">{payments.length} transaksi</span>
      </div>
      {#if payments.length === 0}
        <div class="px-5 py-8 text-center sm:px-6">
          <p class="text-sm font-semibold text-ink">Belum ada pembayaran untuk tagihan ini.</p>
          <p class="mt-1 text-sm text-muted">
            {#if payable}
              Catat pembayaran saat dana diterima. {isManager ? "Pembayaran yang Anda catat akan menunggu verifikasi keuangan." : "Pembayaran dapat langsung dikonfirmasi atau menunggu verifikasi keuangan."}
            {:else}
              Tagihan ini tidak menerima pembayaran baru.
            {/if}
          </p>
          {#if payable}
            <button type="button" class="btn btn-primary mt-4" onclick={openPay}>
              <Icon name="wallet" size={17} /> Catat pembayaran
            </button>
          {/if}
        </div>
      {:else}
        <div class="table-scroll">
          <table class="data responsive">
            <thead>
              <tr>
                <th>Pembayaran</th>
                <th>Tanggal bayar</th>
                <th>Metode</th>
                <th class="text-right">Jumlah</th>
                <th>Status</th>
                {#if canVerify}
                  <th data-label="">Aksi</th>
                {/if}
              </tr>
            </thead>
            <tbody>
              {#each payments as payment (payment.id)}
                <tr>
                  <td data-label="Pembayaran" class="cell-block">
                    <span class="tabular font-bold text-ink">{paymentCode(payment)}</span>
                    {#if payment.reference}
                      <span class="mt-0.5 block text-xs font-semibold text-muted">Ref. {payment.reference}</span>
                    {/if}
                  </td>
                  <td data-label="Tanggal bayar">
                    <div class="text-left sm:text-right">
                      <p class="font-semibold text-ink">{formatDate(payment.paidAt)}</p>
                      {#if descriptionFor(payment)}
                        <p class="mt-0.5 max-w-60 text-xs leading-relaxed font-semibold text-muted">{descriptionFor(payment)}</p>
                      {/if}
                    </div>
                  </td>
                  <td data-label="Metode" class="font-semibold text-ink">
                    {payment.paymentMethodName}
                    {#if payment.notes}
                      <span class="mt-0.5 block max-w-52 text-xs leading-relaxed font-semibold text-muted">{payment.notes}</span>
                    {/if}
                  </td>
                  <td data-label="Jumlah" class="num font-bold text-ink">{formatMoney(payment.amount)}</td>
                  <td data-label="Status">
                    <StatusBadge kind="payment" value={payment.status} />
                    {#if payment.status === "rejected" && payment.rejectReason}
                      <span class="mt-1 block max-w-52 text-xs leading-relaxed font-semibold text-clay">{payment.rejectReason}</span>
                    {:else if payment.status === "voided" && payment.voidReason}
                      <span class="mt-1 block max-w-52 text-xs leading-relaxed font-semibold text-muted">{payment.voidReason}</span>
                    {/if}
                  </td>
                  {#if canVerify}
                    <td data-label="Aksi">
                      <div class="flex flex-wrap gap-1.5 sm:justify-end">
                        {#if payment.status === "pending"}
                          <button type="button" class="btn btn-primary btn-sm min-h-9" onclick={() => askConfirm(payment)}>
                            <Icon name="check" size={14} /> Konfirmasi
                          </button>
                          <button type="button" class="btn btn-quiet-danger btn-sm min-h-9" onclick={() => askReason("reject", payment)}>
                            Tolak
                          </button>
                        {:else if payment.status === "confirmed"}
                          <button type="button" class="btn btn-secondary btn-sm min-h-9" onclick={() => askReason("voidPayment", payment)}>
                            Void
                          </button>
                        {:else}
                          <span class="text-xs font-semibold text-muted">—</span>
                        {/if}
                      </div>
                    </td>
                  {/if}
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
      <h2 class="panel-title">Posisi tagihan</h2>
      <p class="tabular mt-4 font-display text-3xl leading-none font-semibold {invoice.status === 'void' ? 'text-muted line-through decoration-2' : invoice.remaining > 0 ? 'text-ink' : 'text-forest'}">
        {invoice.status === "void" ? formatMoney(invoice.totalAmount) : formatMoney(invoice.remaining)}
      </p>
      <p class="mt-1.5 text-xs font-semibold text-muted">
        {invoice.status === "void" ? "Tagihan di-void" : invoice.remaining > 0 ? "Sisa tagihan yang belum lunas" : "Tagihan sudah lunas"}
      </p>

      <div class="mt-4 h-2 overflow-hidden rounded-full bg-soft" role="progressbar" aria-label="Progres pembayaran tagihan" aria-valuemin="0" aria-valuemax="100" aria-valuenow={progress}>
        <div class="h-full rounded-full bg-forest transition-[width]" style="width: {progress}%"></div>
      </div>
      <p class="mt-1.5 text-xs font-semibold text-muted">{progress}% dari total tagihan sudah terbayar</p>

      <dl class="mt-4 space-y-3 border-t border-line pt-4 text-sm">
        <div class="flex items-center justify-between gap-3">
          <dt class="font-semibold text-muted">Total tagihan</dt>
          <dd class="tabular font-bold text-ink">{formatMoney(invoice.totalAmount)}</dd>
        </div>
        <div class="flex items-center justify-between gap-3">
          <dt class="font-semibold text-muted">Terkonfirmasi</dt>
          <dd class="tabular font-bold text-forest">{formatMoney(confirmedTotal)}</dd>
        </div>
        {#if pendingTotal > 0}
          <div class="flex items-center justify-between gap-3">
            <dt class="font-semibold text-muted">Menunggu verifikasi</dt>
            <dd class="tabular font-bold text-brass-dark">{formatMoney(pendingTotal)}</dd>
          </div>
        {/if}
        {#if payable}
          <div class="flex items-center justify-between gap-3 border-t border-line pt-3">
            <dt class="font-semibold text-ink">Dapat dicatat</dt>
            <dd class="tabular font-bold text-ink">{formatMoney(availableToRecord)}</dd>
          </div>
        {/if}
      </dl>

      {#if payable}
        <button type="button" class="btn btn-primary mt-4 w-full" onclick={openPay}>
          <Icon name="wallet" size={16} /> Catat pembayaran
        </button>
        <p class="mt-2.5 flex items-start gap-2 text-xs leading-relaxed text-muted">
          <Icon name="info" size={14} class="mt-0.5 shrink-0" />
          <span>
            {#if isManager}
              Pembayaran yang Anda catat berstatus menunggu verifikasi keuangan.
            {:else if isInstallment}
              Tagihan angsuran boleh dibayar sebagian, maksimal sebesar sisa yang dapat dicatat.
            {:else}
              Tagihan {invoice.kind === "full" ? "penuh" : "uang muka"} wajib dibayar tepat sebesar sisa yang dapat dicatat.
            {/if}
          </span>
        </p>
      {/if}
    </section>

    <section class="panel panel-pad">
      <h2 class="panel-title">Tautan terkait</h2>
      <ul class="mt-3 space-y-1 text-sm">
        <li>
          <a href="/app/pemesanan/{invoice.orderId}" class="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 font-semibold text-ink transition hover:bg-ivory">
            <span class="inline-flex items-center gap-2"><Icon name="orders" size={16} class="text-muted" /> Pesanan {invoice.orderCode}</span>
            <Icon name="chevron-right" size={15} class="text-muted" />
          </a>
        </li>
        <li>
          <a href="/app/pelanggan/{invoice.customer.id}" class="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 font-semibold text-ink transition hover:bg-ivory">
            <span class="inline-flex items-center gap-2"><Icon name="users" size={16} class="text-muted" /> Profil pelanggan</span>
            <Icon name="chevron-right" size={15} class="text-muted" />
          </a>
        </li>
        <li>
          <a href="/app/tagihan?q={encodeURIComponent(invoice.orderCode)}" class="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 font-semibold text-ink transition hover:bg-ivory">
            <span class="inline-flex items-center gap-2"><Icon name="invoice" size={16} class="text-muted" /> Tagihan pesanan ini</span>
            <Icon name="chevron-right" size={15} class="text-muted" />
          </a>
        </li>
      </ul>
      {#if site.banks.length > 0}
        <div class="mt-4 rounded-xl border border-line bg-ivory/60 p-4">
          <p class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Rekening pembayaran</p>
          <ul class="mt-2 space-y-2.5">
            {#each site.banks as bank (bank.id)}
              <li class="text-sm">
                <p class="font-bold text-ink">{bank.bankName} <span class="tabular">{bank.accountNumber}</span></p>
                <p class="text-xs font-semibold text-muted">a.n. {bank.accountHolder}{bank.isPrimary ? " · utama" : ""}</p>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    </section>
  </aside>
</div>

<!-- Modal catat pembayaran -->
<Modal open={payOpen} size="default" title="Catat pembayaran" description="Tagihan {invoice.code} · {invoice.customer.fullName}" onclose={closePay}>
  <form class="space-y-4" novalidate onsubmit={submitPay}>
    {#if payError}
      <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
        <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{payError}</span>
      </div>
    {/if}

    <div class="rounded-xl border border-line bg-ivory/60 px-4 py-3 text-sm">
      <div class="flex items-center justify-between gap-3">
        <span class="font-semibold text-muted">Sisa tagihan</span>
        <span class="tabular font-bold text-ink">{formatMoney(invoice.remaining)}</span>
      </div>
      {#if pendingTotal > 0}
        <div class="mt-1.5 flex items-center justify-between gap-3">
          <span class="font-semibold text-muted">Menunggu verifikasi</span>
          <span class="tabular font-semibold text-brass-dark">− {formatMoney(pendingTotal)}</span>
        </div>
      {/if}
      <div class="mt-1.5 flex items-center justify-between gap-3 border-t border-line pt-1.5">
        <span class="font-bold text-ink">Dapat dicatat</span>
        <span class="tabular font-bold text-forest">{formatMoney(availableToRecord)}</span>
      </div>
    </div>

    {#if availableToRecord <= 0}
      <p class="rounded-lg border border-brass/30 bg-brass-soft/70 px-3.5 py-3 text-sm leading-relaxed font-semibold text-brass-dark">
        Sisa tagihan sudah tertutup pembayaran yang menunggu verifikasi. Konfirmasi atau tolak pembayaran tersebut terlebih dahulu.
      </p>
    {/if}

    <div class="grid gap-4 sm:grid-cols-2">
      <div>
        <div class="flex items-center justify-between gap-2">
          <label class="label" for="pay-amount">Jumlah (Rp) <span class="text-clay">*</span></label>
          {#if availableToRecord > 0}
            <button type="button" class="mb-1.5 text-xs font-bold text-forest underline decoration-forest/30 underline-offset-2 hover:decoration-forest" onclick={useAvailable}>
              Pakai batas maksimal
            </button>
          {/if}
        </div>
        <input
          id="pay-amount"
          class="input tabular {payErrors.amount ? 'input-invalid' : ''}"
          type="number"
          min="1"
          max={availableToRecord > 0 ? availableToRecord : undefined}
          step="1"
          inputmode="numeric"
          placeholder={availableToRecord > 0 ? String(availableToRecord) : "0"}
          bind:value={amount}
          oninput={() => clearPayError("amount")}
        />
        {#if payErrors.amount}
          <p class="field-error">{payErrors.amount}</p>
        {:else if Number.isInteger(amountNumber) && amountNumber > 0 && amountNumber <= availableToRecord && availableToRecord > 0}
          <p class="hint">
            {#if isInstallment}
              {#if pendingAfter === 0}
                Melunasi sisa tagihan yang belum tercatat.
              {:else}
                Sisa setelah pembayaran ini {formatMoney(pendingAfter ?? 0)}.
              {/if}
            {:else}
              Tepat sebesar sisa tagihan.
            {/if}
          </p>
        {:else}
          <p class="hint">
            {isInstallment ? "Boleh sebagian, maksimal " : "Wajib tepat "}
            <strong class="font-bold text-ink">{formatMoney(availableToRecord)}</strong>.
          </p>
        {/if}
      </div>

      <div>
        <label class="label" for="pay-date">Tanggal pembayaran <span class="text-clay">*</span></label>
        <input
          id="pay-date"
          class="input {payErrors.paidAt ? 'input-invalid' : ''}"
          type="date"
          max={today}
          bind:value={paidAt}
          oninput={() => clearPayError("paidAt")}
        />
        {#if payErrors.paidAt}<p class="field-error">{payErrors.paidAt}</p>{/if}
        <p class="hint">Tanggal dana diterima, paling lambat hari ini.</p>
      </div>

      <div>
        <label class="label" for="pay-method">Metode pembayaran <span class="text-clay">*</span></label>
        <select
          id="pay-method"
          class="select {payErrors.paymentMethodId ? 'input-invalid' : ''}"
          bind:value={paymentMethodId}
          onchange={() => clearPayError("paymentMethodId")}
        >
          <option value="">— Pilih metode —</option>
          {#each reference.paymentMethods as method (method.id)}
            <option value={String(method.id)}>{method.name}</option>
          {/each}
        </select>
        {#if payErrors.paymentMethodId}<p class="field-error">{payErrors.paymentMethodId}</p>{/if}
      </div>

      <div>
        <label class="label" for="pay-ref">Referensi</label>
        <input
          id="pay-ref"
          class="input {payErrors.reference ? 'input-invalid' : ''}"
          type="text"
          maxlength="120"
          autocomplete="off"
          placeholder="No. transaksi, no. kuitansi, atau nama pengirim"
          bind:value={referenceNo}
          oninput={() => clearPayError("reference")}
        />
        {#if payErrors.reference}<p class="field-error">{payErrors.reference}</p>{/if}
      </div>
    </div>

    <div>
      <label class="label" for="pay-notes">Catatan</label>
      <textarea
        id="pay-notes"
        class="textarea {payErrors.notes ? 'input-invalid' : ''}"
        rows="2"
        maxlength="500"
        placeholder="Catatan internal pembayaran (opsional)"
        bind:value={notes}
        oninput={() => clearPayError("notes")}
      ></textarea>
      {#if payErrors.notes}<p class="field-error">{payErrors.notes}</p>{/if}
    </div>

    {#if isManager}
      <div class="flex items-start gap-2.5 rounded-xl border border-brass/30 bg-brass-soft/60 px-4 py-3 text-sm text-brass-dark">
        <Icon name="clock" size={17} class="mt-0.5 shrink-0" />
        <p class="leading-relaxed">
          <strong class="font-bold">Menunggu verifikasi keuangan.</strong> Pembayaran yang dicatat manajer tidak langsung mengurangi sisa tagihan sampai dikonfirmasi oleh tim keuangan.
        </p>
      </div>
    {:else}
      <fieldset class="rounded-xl border border-line bg-ivory/60 p-4">
        <legend class="px-1 text-xs font-extrabold tracking-wider text-muted uppercase">Status setelah dicatat</legend>
        <div class="mt-2 grid gap-2 sm:grid-cols-2">
          <label class="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition {immediate ? 'border-forest bg-forest-soft/50' : 'border-line bg-paper hover:border-forest/35'}">
            <input type="radio" class="mt-1 size-4 accent-forest" name="pay-status" value="confirmed" checked={immediate} onchange={() => (immediate = true)} />
            <span>
              <span class="block text-sm font-bold text-ink">Terkonfirmasi</span>
              <span class="mt-0.5 block text-xs leading-relaxed text-muted">Dana sudah diterima. Sisa tagihan dan status pesanan langsung diperbarui.</span>
            </span>
          </label>
          <label class="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition {!immediate ? 'border-forest bg-forest-soft/50' : 'border-line bg-paper hover:border-forest/35'}">
            <input type="radio" class="mt-1 size-4 accent-forest" name="pay-status" value="pending" checked={!immediate} onchange={() => (immediate = false)} />
            <span>
              <span class="block text-sm font-bold text-ink">Menunggu verifikasi</span>
              <span class="mt-0.5 block text-xs leading-relaxed text-muted">Perlu dicek ulang sebelum dihitung ke tagihan.</span>
            </span>
          </label>
        </div>
      </fieldset>
    {/if}

    <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
      <button type="button" class="btn btn-secondary" onclick={closePay} disabled={payBusy}>Batal</button>
      <button type="submit" class="btn btn-primary" disabled={payBusy || availableToRecord <= 0}>
        {#if payBusy}
          Menyimpan…
        {:else}
          <Icon name="check" size={16} /> Simpan pembayaran
        {/if}
      </button>
    </div>
  </form>
</Modal>

<!-- Modal konfirmasi pembayaran -->
<Modal open={confirmTarget !== null} size="narrow" title={confirmTarget ? `Konfirmasi pembayaran ${confirmTarget.code}?` : "Konfirmasi pembayaran"} onclose={closeConfirm}>
  {#if confirmTarget}
    <div class="space-y-4">
      {#if confirmError}
        <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
          <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{confirmError}</span>
        </div>
      {/if}
      <dl class="space-y-2.5 rounded-xl border border-line bg-ivory/60 p-4 text-sm">
        <div class="flex items-center justify-between gap-3">
          <dt class="font-semibold text-muted">Jumlah</dt>
          <dd class="tabular font-bold text-ink">{formatMoney(confirmTarget.amount)}</dd>
        </div>
        <div class="flex items-center justify-between gap-3">
          <dt class="font-semibold text-muted">Tanggal bayar</dt>
          <dd class="font-semibold text-ink">{formatDate(confirmTarget.paidAt)}</dd>
        </div>
        <div class="flex items-center justify-between gap-3">
          <dt class="font-semibold text-muted">Metode</dt>
          <dd class="font-semibold text-ink">{confirmTarget.paymentMethodName}</dd>
        </div>
        <div class="flex items-center justify-between gap-3">
          <dt class="font-semibold text-muted">Sisa tagihan saat ini</dt>
          <dd class="tabular font-bold text-ink">{formatMoney(invoice.remaining)}</dd>
        </div>
      </dl>
      <p class="text-sm leading-relaxed text-muted">
        Setelah dikonfirmasi, pembayaran dihitung ke tagihan dan status tagihan serta pesanan dihitung ulang. Bila tagihan menjadi lunas, kavling berstatus terjual.
      </p>
      <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <button type="button" class="btn btn-secondary" onclick={closeConfirm} disabled={confirmBusy}>Kembali</button>
        <button type="button" class="btn btn-primary" onclick={runConfirm} disabled={confirmBusy}>
          {confirmBusy ? "Memproses…" : "Konfirmasi pembayaran"}
        </button>
      </div>
    </div>
  {/if}
</Modal>

<!-- Modal alasan tolak / void -->
<Modal open={reasonState !== null} size="narrow" title={reasonMeta.title} description={reasonMeta.description} onclose={closeReason}>
  {#if reasonState}
    <form class="space-y-4" novalidate onsubmit={submitReason}>
      {#if reasonError}
        <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
          <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{reasonError}</span>
        </div>
      {/if}
      <div>
        <label class="label" for="reason-text">{reasonMeta.label} <span class="text-clay">*</span></label>
        <textarea
          id="reason-text"
          class="textarea"
          rows="3"
          maxlength="500"
          placeholder="Tuliskan alasan singkat yang jelas"
          bind:value={reasonValue}
        ></textarea>
        <p class="hint">Minimal 3 karakter. Alasan tercatat di audit log.</p>
      </div>
      <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <button type="button" class="btn btn-secondary" onclick={closeReason} disabled={reasonBusy}>Kembali</button>
        <button type="submit" class="btn btn-danger" disabled={reasonBusy}>
          {reasonBusy ? "Memproses…" : reasonMeta.confirm}
        </button>
      </div>
    </form>
  {/if}
</Modal>

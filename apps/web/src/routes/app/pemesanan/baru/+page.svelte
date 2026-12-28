<script lang="ts">
  import { goto } from "$app/navigation";
  import { api, ApiError, errorMessage, newIdempotencyKey } from "$lib/api";
  import CustomerFields from "$lib/components/CustomerFields.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import { customerPayload, emptyCustomerValue, validateCustomerValue, type CustomerFormValue } from "$lib/customer-form";
  import { formatMoney, formatNumber, REQUEST_STATUS } from "$lib/format";
  import { toastSuccess } from "$lib/toast.svelte";
  import type { CustomerListItem, PlotItem } from "$lib/types";

  let { data } = $props();

  const availablePlots: PlotItem[] = data.plots;
  const customers: CustomerListItem[] = data.customers;
  const reference = data.reference;
  const presetCustomer = data.presetCustomer;
  const request = data.request;

  let linkableRequest = $derived(request && request.status !== "closed" && request.status !== "converted" ? request : null);
  let requestPlotUnavailable = $derived(Boolean(request?.plot && !availablePlots.some((plot) => plot.id === request!.plot!.id)));

  /* ---------- Kavling ---------- */
  function initialPlotId(): string {
    const wanted = [data.plotId, request?.plot?.id ?? ""].filter(Boolean);
    return wanted.find((id) => availablePlots.some((plot) => plot.id === id)) ?? "";
  }

  let plotId = $state(initialPlotId());
  let plotQuery = $state("");
  let plotWasPreselected = initialPlotId() !== "";
  let missingRequestedPlot = $derived(!plotId && !plotWasPreselected && Boolean(data.plotId || request?.plot?.id));

  let selectedPlot = $derived(availablePlots.find((plot) => plot.id === plotId) ?? null);

  let plotOptions = $derived.by(() => {
    const term = plotQuery.trim().toLowerCase();
    const list = term
      ? availablePlots.filter(
          (plot) =>
            plot.code.toLowerCase().includes(term) ||
            plot.type.name.toLowerCase().includes(term) ||
            plot.cluster.name.toLowerCase().includes(term) ||
            plot.block.name.toLowerCase().includes(term),
        )
      : availablePlots;
    const selected = selectedPlot;
    return selected && !list.some((plot) => plot.id === selected.id) ? [selected, ...list] : list;
  });

  let groupedPlots = $derived.by(() => {
    const groups: { key: string; label: string; plots: PlotItem[] }[] = [];
    for (const plot of plotOptions) {
      const key = `${plot.cluster.id}:${plot.block.id}`;
      let group = groups.find((item) => item.key === key);
      if (!group) {
        group = { key, label: `${plot.cluster.name} · Blok ${plot.block.name}`, plots: [] };
        groups.push(group);
      }
      group.plots.push(plot);
    }
    return groups;
  });

  /* ---------- Pelanggan ---------- */
  let mode = $state<"registered" | "new">(request ? "new" : "registered");
  let customerId = $state(presetCustomer?.customer.id ?? "");
  let customerQuery = $state("");

  function initialCustomerValue(): CustomerFormValue {
    const value = emptyCustomerValue();
    if (request && !presetCustomer) {
      value.fullName = request.name;
      value.phone = request.phone;
      value.email = request.email ?? "";
    }
    return value;
  }

  let customerValue = $state<CustomerFormValue>(initialCustomerValue());

  let allCustomers = $derived.by(() => {
    const list: CustomerListItem[] = [...customers];
    if (presetCustomer && !list.some((item) => item.id === presetCustomer.customer.id)) {
      const c = presetCustomer.customer;
      list.unshift({
        id: c.id,
        code: c.code,
        fullName: c.fullName,
        degreeName: c.degreeName,
        identityTypeName: c.identityTypeName,
        identityNumber: c.identityNumber,
        phone: c.phone,
        email: c.email,
        archivedAt: c.archivedAt,
        createdAt: c.createdAt,
        orderCount: presetCustomer.orders.length,
        activeOrderCount: presetCustomer.orders.filter((order) => order.status === "booking" || order.status === "active").length,
      });
    }
    return list;
  });

  let customerOptions = $derived.by(() => {
    const term = customerQuery.trim().toLowerCase();
    const list = term
      ? allCustomers.filter(
          (item) =>
            item.fullName.toLowerCase().includes(term) ||
            item.phone.toLowerCase().includes(term) ||
            item.code.toLowerCase().includes(term) ||
            (item.identityNumber ?? "").toLowerCase().includes(term),
        )
      : allCustomers;
    const base = list.slice(0, 100);
    const selected = allCustomers.find((item) => item.id === customerId);
    return selected && !base.some((item) => item.id === selected.id) ? [selected, ...base] : base;
  });

  let selectedCustomer = $derived(allCustomers.find((item) => item.id === customerId) ?? null);

  function customerLabel(item: CustomerListItem): string {
    return `${item.fullName}${item.degreeName ? `, ${item.degreeName}` : ""} — ${item.phone} (${item.code})`;
  }

  /* ---------- Skema pembayaran ---------- */
  let scheme = $state<"full" | "installment">("full");
  let adminFee = $state("0");
  let downPayment = $state("");
  let tenor = $state("12");
  let notes = $state("");

  let fieldErrors = $state<Record<string, string | undefined>>({});
  let formError = $state("");
  let saving = $state(false);

  function clearError(key: string) {
    if (fieldErrors[key]) fieldErrors = { ...fieldErrors, [key]: undefined };
  }

  let feeValue = $derived(Number(adminFee === "" ? 0 : adminFee));
  let totalValue = $derived(
    selectedPlot ? selectedPlot.type.price + (Number.isInteger(feeValue) && feeValue >= 0 ? feeValue : 0) : 0,
  );
  let minDp = $derived(totalValue > 0 ? Math.ceil((totalValue * 0.1) / 1000) * 1000 : 0);

  let plan = $derived.by(() => {
    if (scheme !== "installment" || totalValue <= 0) return null;
    const dp = Number(downPayment);
    const t = Number(tenor);
    if (downPayment === "" || !Number.isInteger(dp) || dp <= 0 || dp >= totalValue) return null;
    if (!Number.isInteger(t) || t < 1 || t > 36) return null;
    const remaining = totalValue - dp;
    const base = Math.floor(remaining / t);
    if (base < 1) return null;
    return { dp, remaining, tenor: t, base, final: remaining - base * (t - 1) };
  });

  const tenorOptions = [3, 6, 12, 24, 36];

  function applyMinDp() {
    if (minDp > 0) {
      downPayment = String(minDp);
      clearError("downPayment");
    }
  }

  /* ---------- Kirim ---------- */
  let lastSignature = "";
  let idemKey = "";

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (saving) return;
    formError = "";
    const errors: Record<string, string | undefined> = {};

    const plot = selectedPlot;
    if (!plot) {
      errors.plotId = plotId
        ? "Kavling yang dipilih sudah tidak tersedia. Pilih kavling lain dari daftar."
        : "Pilih kavling yang akan dipesan.";
    }

    if (mode === "registered") {
      if (!customerId) errors.customerId = "Pilih pelanggan terdaftar atau pindah ke tab Pelanggan baru.";
    } else {
      const customerErrors = validateCustomerValue(customerValue, "customer.");
      Object.assign(errors, customerErrors);
    }

    const fee = Number(adminFee === "" ? 0 : adminFee);
    if (!Number.isInteger(fee) || fee < 0) errors.adminFee = "Biaya administrasi harus bilangan bulat minimal 0.";

    let dp: number | undefined;
    let tenorNum: number | undefined;
    if (scheme === "installment" && plot) {
      const total = plot.type.price + (Number.isInteger(fee) && fee >= 0 ? fee : 0);
      const min = Math.ceil((total * 0.1) / 1000) * 1000;
      dp = Number(downPayment);
      tenorNum = Number(tenor);
      if (downPayment === "" || !Number.isInteger(dp) || dp < 1) {
        errors.downPayment = "Uang muka wajib diisi bilangan bulat rupiah.";
      } else if (dp < min) {
        errors.downPayment = `Uang muka minimal ${formatMoney(min)} (10% total, dibulatkan ke atas ke kelipatan Rp1.000).`;
      } else if (dp >= total) {
        errors.downPayment = "Uang muka harus lebih kecil dari total pesanan. Gunakan skema penuh untuk melunasi sekaligus.";
      } else if (!Number.isInteger(tenorNum) || tenorNum < 1 || tenorNum > 36) {
        errors.tenor = "Tenor harus bilangan bulat 1–36 bulan.";
      } else if (Math.floor((total - dp) / tenorNum) < 1) {
        errors.tenor = "Tenor terlalu panjang untuk sisa pembayaran setelah DP. Kurangi tenor.";
      }
    }

    fieldErrors = errors;
    if (Object.keys(errors).length > 0) {
      formError = "Periksa kembali isian yang ditandai.";
      return;
    }

    const payload: Record<string, unknown> = {
      plotId,
      scheme,
      adminFee: fee,
    };
    if (mode === "registered") payload.customerId = customerId;
    else payload.customer = customerPayload(customerValue);
    if (scheme === "installment") {
      payload.downPayment = dp;
      payload.tenor = tenorNum;
    }
    if (notes.trim()) payload.notes = notes.trim();
    if (linkableRequest) payload.requestId = linkableRequest.id;

    const signature = JSON.stringify(payload);
    if (signature !== lastSignature) {
      lastSignature = signature;
      idemKey = newIdempotencyKey("order");
    }

    saving = true;
    try {
      const result = await api<{ id: string; code: string; replayed: boolean }>("/orders", {
        method: "POST",
        body: payload,
        idempotencyKey: idemKey,
      });
      toastSuccess(
        result.replayed ? "Pesanan sudah tercatat" : "Pesanan dibuat",
        `Pesanan ${result.code} tersimpan. Lanjutkan pencatatan pembayaran pada tagihan pertama.`,
      );
      await goto(`/app/pemesanan/${result.id}`);
    } catch (error) {
      if (error instanceof ApiError) {
        const known = new Set(["plotId", "customerId", "scheme", "adminFee", "downPayment", "tenor", "notes", "requestId"]);
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) {
          if (known.has(item.path) || item.path.startsWith("customer.")) mapped[item.path] = item.message;
        }
        if (error.code === "PLOT_NOT_AVAILABLE") mapped.plotId = error.message;
        fieldErrors = mapped;
        formError = errorMessage(error);
      } else {
        formError = errorMessage(error);
      }
    } finally {
      saving = false;
    }
  }
</script>

<svelte:head><title>Buat Pesanan | Pusara</title></svelte:head>

<nav class="mb-5 flex items-center gap-1.5 text-xs font-semibold text-muted" aria-label="Breadcrumb">
  <a href="/app/pemesanan" class="link-quiet">Pemesanan</a>
  <Icon name="chevron-right" size={13} />
  <span class="text-ink">Buat pesanan</span>
</nav>

<header>
  <p class="eyebrow">Pemesanan</p>
  <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Buat pesanan</h1>
  <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
    Pilih kavling tersedia, tentukan pelanggan, lalu atur skema pembayaran. Kavling langsung berstatus dipesan dan tagihan pertama terbit dengan jatuh tempo 3 hari.
  </p>
</header>

{#if request}
  {#if linkableRequest}
    <div class="mt-5 rounded-xl border border-brass/30 bg-brass-soft/70 px-4 py-3.5 sm:px-5">
      <div class="flex flex-wrap items-center gap-2 text-xs font-extrabold tracking-wider text-brass-dark uppercase">
        <Icon name="clipboard" size={15} /> Dari permintaan publik {request.code}
      </div>
      <p class="mt-1.5 text-sm font-semibold text-ink">{request.name} · {request.phone}{request.email ? ` · ${request.email}` : ""}</p>
      {#if request.message}
        <p class="mt-2 max-w-3xl rounded-lg bg-paper/70 px-3.5 py-2.5 text-sm leading-relaxed text-ink">“{request.message}”</p>
      {/if}
      {#if requestPlotUnavailable && request.plot}
        <p class="mt-2.5 flex items-start gap-2 text-sm font-semibold text-brass-dark">
          <Icon name="alert" size={16} class="mt-0.5 shrink-0" />
          Kavling {request.plot.code} yang diminta sudah tidak tersedia. Pilih kavling tersedia lain; permintaan tetap ditautkan ke pesanan ini.
        </p>
      {/if}
    </div>
  {:else}
    <div class="mt-5 flex items-start gap-2.5 rounded-xl border border-line bg-soft/70 px-4 py-3.5 text-sm text-muted">
      <Icon name="info" size={18} class="mt-0.5 shrink-0" />
      <span>
        Permintaan {request.code} berstatus <strong class="font-bold text-ink">{REQUEST_STATUS[request.status] ?? request.status}</strong>, sehingga tidak dapat ditautkan ke pesanan baru. Pesanan tetap dapat dibuat tanpa permintaan.
      </span>
    </div>
  {/if}
{/if}

<form class="mt-6 grid gap-5 xl:grid-cols-3" novalidate onsubmit={submit}>
  {#if formError}
    <div class="flex items-start gap-2.5 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3.5 text-sm font-semibold text-clay xl:col-span-3" role="alert">
      <Icon name="alert" size={18} class="mt-0.5 shrink-0" /> <span>{formError}</span>
    </div>
  {/if}

  <div class="space-y-5 xl:col-span-2">
    <!-- 1. Kavling -->
    <section class="panel panel-pad">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex items-start gap-3">
          <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-forest font-display text-sm font-semibold text-paper">1</span>
          <div>
            <h2 class="font-display text-xl font-semibold text-ink">Pilih kavling</h2>
            <p class="mt-0.5 text-xs leading-relaxed text-muted">{availablePlots.length} kavling tersedia untuk dipesan.</p>
          </div>
        </div>
      </div>

      {#if availablePlots.length === 0}
        <div class="mt-4 rounded-lg border border-dashed border-line bg-ivory/60 px-4 py-5 text-sm text-muted">
          Tidak ada kavling berstatus tersedia. Tambah kavling baru atau buka blokir kavling di menu Kavling terlebih dahulu.
        </div>
      {:else}
        <div class="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label class="label" for="order-plot-search">Saring daftar kavling</label>
            <input
              id="order-plot-search"
              class="input"
              type="search"
              placeholder="Kode, klaster, atau tipe"
              autocomplete="off"
              bind:value={plotQuery}
            />
          </div>
          <div>
            <label class="label" for="order-plot">Kavling <span class="text-clay">*</span></label>
            <select
              id="order-plot"
              class="select {fieldErrors.plotId ? 'input-invalid' : ''}"
              bind:value={plotId}
              onchange={() => {
                plotWasPreselected = false;
                clearError("plotId");
              }}
            >
              <option value="">— Pilih kavling —</option>
              {#each groupedPlots as group (group.key)}
                <optgroup label={group.label}>
                  {#each group.plots as plot (plot.id)}
                    <option value={plot.id}>{plot.code} · {plot.type.name} · {formatMoney(plot.type.price)}</option>
                  {/each}
                </optgroup>
              {/each}
            </select>
            {#if fieldErrors.plotId}<p class="field-error">{fieldErrors.plotId}</p>{/if}
            {#if !selectedPlot && plotQuery.trim() && plotOptions.length === 0}
              <p class="hint">Tidak ada kavling tersedia yang cocok dengan “{plotQuery.trim()}”.</p>
            {/if}
            {#if missingRequestedPlot && fieldErrors.plotId === undefined}
              <p class="hint">Kavling yang diminta sebelumnya sudah tidak tersedia.</p>
            {/if}
          </div>
        </div>

        {#if selectedPlot}
          <div class="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-forest/20 bg-forest-soft/40 px-4 py-3.5">
            <div class="flex items-center gap-3">
              <span class="flex size-11 shrink-0 items-center justify-center rounded-lg bg-forest text-paper">
                <Icon name="map" size={20} />
              </span>
              <div>
                <p class="text-sm font-bold text-ink">{selectedPlot.code}</p>
                <p class="text-xs font-semibold text-muted">
                  {selectedPlot.cluster.name} · Blok {selectedPlot.block.name} · {selectedPlot.type.name} ({selectedPlot.type.widthCm} × {selectedPlot.type.heightCm} cm)
                </p>
              </div>
            </div>
            <p class="tabular font-display text-xl font-semibold text-forest">{formatMoney(selectedPlot.type.price)}</p>
          </div>
        {/if}
      {/if}
    </section>

    <!-- 2. Pelanggan -->
    <section class="panel panel-pad">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex items-start gap-3">
          <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-forest font-display text-sm font-semibold text-paper">2</span>
          <div>
            <h2 class="font-display text-xl font-semibold text-ink">Pelanggan</h2>
            <p class="mt-0.5 text-xs leading-relaxed text-muted">Pilih pelanggan yang sudah terdaftar atau isi data pelanggan baru. Pelanggan baru otomatis tersimpan bersama pesanan.</p>
          </div>
        </div>
      </div>

      <div class="mt-4 inline-flex w-full rounded-xl border border-line bg-ivory p-1 sm:w-auto" role="group" aria-label="Jenis pelanggan">
        <button
          type="button"
          class="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-sm font-bold transition sm:flex-none {mode === 'registered' ? 'bg-forest text-paper' : 'text-muted hover:text-ink'}"
          aria-pressed={mode === "registered"}
          onclick={() => {
            mode = "registered";
            formError = "";
          }}
        >
          <Icon name="users" size={16} /> Pelanggan terdaftar
        </button>
        <button
          type="button"
          class="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg px-4 text-sm font-bold transition sm:flex-none {mode === 'new' ? 'bg-forest text-paper' : 'text-muted hover:text-ink'}"
          aria-pressed={mode === "new"}
          onclick={() => {
            mode = "new";
            formError = "";
          }}
        >
          <Icon name="plus" size={16} /> Pelanggan baru
        </button>
      </div>

      {#if mode === "registered"}
        {#if allCustomers.length === 0}
          <div class="mt-4 rounded-lg border border-dashed border-line bg-ivory/60 px-4 py-5 text-sm text-muted">
            Belum ada pelanggan aktif yang terdaftar.
            <button type="button" class="link ml-1" onclick={() => (mode = "new")}>Isi pelanggan baru</button>.
          </div>
        {:else}
          <div class="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label class="label" for="order-customer-search">Saring pelanggan</label>
              <input
                id="order-customer-search"
                class="input"
                type="search"
                placeholder="Nama, telepon, kode, atau identitas"
                autocomplete="off"
                bind:value={customerQuery}
              />
            </div>
            <div>
              <label class="label" for="order-customer">Pelanggan <span class="text-clay">*</span></label>
              <select
                id="order-customer"
                class="select {fieldErrors.customerId ? 'input-invalid' : ''}"
                bind:value={customerId}
                onchange={() => clearError("customerId")}
              >
                <option value="">— Pilih pelanggan —</option>
                {#each customerOptions as item (item.id)}
                  <option value={item.id}>{customerLabel(item)}</option>
                {/each}
              </select>
              {#if fieldErrors.customerId}<p class="field-error">{fieldErrors.customerId}</p>{/if}
              {#if customerQuery.trim() && customerOptions.length === 0}
                <p class="hint">Tidak ada pelanggan aktif yang cocok. Pindah ke tab Pelanggan baru bila belum terdaftar.</p>
              {/if}
            </div>
          </div>

          {#if selectedCustomer}
            <div class="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-ivory/60 px-4 py-3.5">
              <div class="min-w-0">
                <p class="text-sm font-bold text-ink">
                  {selectedCustomer.fullName}{selectedCustomer.degreeName ? `, ${selectedCustomer.degreeName}` : ""}
                </p>
                <p class="mt-0.5 text-xs font-semibold text-muted">
                  {selectedCustomer.code} · {selectedCustomer.phone}{selectedCustomer.email ? ` · ${selectedCustomer.email}` : ""}
                </p>
                <p class="mt-0.5 text-xs font-semibold text-muted">
                  {selectedCustomer.orderCount} pesanan tercatat{selectedCustomer.activeOrderCount > 0 ? ` · ${selectedCustomer.activeOrderCount} masih berjalan` : ""}
                </p>
              </div>
              <a href="/app/pelanggan/{selectedCustomer.id}" class="link text-xs">Lihat profil</a>
            </div>
          {/if}
        {/if}
      {:else}
        <div class="mt-5">
          <CustomerFields
            bind:value={customerValue}
            errors={fieldErrors}
            {reference}
            errorPrefix="customer."
            heading="Data pelanggan baru"
            contactHint="Kontak darurat opsional. Kontak pertama otomatis menjadi kontak utama."
          />
        </div>
      {/if}
    </section>

    <!-- 3. Skema pembayaran -->
    <section class="panel panel-pad">
      <div class="flex items-start gap-3">
        <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-forest font-display text-sm font-semibold text-paper">3</span>
        <div>
          <h2 class="font-display text-xl font-semibold text-ink">Skema pembayaran</h2>
          <p class="mt-0.5 text-xs leading-relaxed text-muted">Harga kavling disalin ke pesanan saat dibuat, sehingga perubahan harga tipe tidak memengaruhi pesanan ini.</p>
        </div>
      </div>

      <div class="mt-4 grid gap-3 sm:grid-cols-2" role="group" aria-label="Skema pembayaran">
        <button
          type="button"
          class="rounded-xl border p-4 text-left transition {scheme === 'full' ? 'border-forest bg-forest-soft/50 ring-2 ring-forest/15' : 'border-line bg-paper hover:border-forest/35'}"
          aria-pressed={scheme === "full"}
          onclick={() => {
            scheme = "full";
            clearError("downPayment");
            clearError("tenor");
          }}
        >
          <span class="flex items-center gap-2 text-sm font-bold text-ink">
            <span class="flex size-5 items-center justify-center rounded-full border {scheme === 'full' ? 'border-forest bg-forest text-paper' : 'border-line'}">
              {#if scheme === "full"}<Icon name="check" size={12} />{/if}
            </span>
            Bayar penuh
          </span>
          <span class="mt-1.5 block text-xs leading-relaxed text-muted">Satu tagihan sebesar total pesanan, jatuh tempo 3 hari setelah pesanan dibuat.</span>
        </button>
        <button
          type="button"
          class="rounded-xl border p-4 text-left transition {scheme === 'installment' ? 'border-forest bg-forest-soft/50 ring-2 ring-forest/15' : 'border-line bg-paper hover:border-forest/35'}"
          aria-pressed={scheme === "installment"}
          onclick={() => {
            scheme = "installment";
            formError = "";
          }}
        >
          <span class="flex items-center gap-2 text-sm font-bold text-ink">
            <span class="flex size-5 items-center justify-center rounded-full border {scheme === 'installment' ? 'border-forest bg-forest text-paper' : 'border-line'}">
              {#if scheme === "installment"}<Icon name="check" size={12} />{/if}
            </span>
            Cicilan
          </span>
          <span class="mt-1.5 block text-xs leading-relaxed text-muted">Uang muka minimal 10% (dibulatkan ke atas kelipatan Rp1.000), sisa dibagi rata dengan tenor 1–36 bulan.</span>
        </button>
      </div>

      <div class="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <label class="label" for="order-admin-fee">Biaya administrasi (Rp)</label>
          <input
            id="order-admin-fee"
            class="input tabular {fieldErrors.adminFee ? 'input-invalid' : ''}"
            type="number"
            min="0"
            step="1000"
            inputmode="numeric"
            bind:value={adminFee}
            oninput={() => clearError("adminFee")}
          />
          {#if fieldErrors.adminFee}<p class="field-error">{fieldErrors.adminFee}</p>{/if}
          <p class="hint">Opsional. Isi 0 bila tidak ada biaya administrasi.</p>
        </div>
        <div>
          <label class="label" for="order-notes">Catatan</label>
          <textarea
            id="order-notes"
            class="textarea min-h-11 {fieldErrors.notes ? 'input-invalid' : ''}"
            rows="1"
            maxlength="1000"
            placeholder="Catatan internal pesanan (opsional)"
            bind:value={notes}
            oninput={() => clearError("notes")}
          ></textarea>
          {#if fieldErrors.notes}<p class="field-error">{fieldErrors.notes}</p>{/if}
        </div>
      </div>

      {#if scheme === "installment"}
        <div class="mt-5 rounded-xl border border-line bg-ivory/50 p-4 sm:p-5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="font-display text-lg font-semibold text-ink">Uang muka & tenor</h3>
            {#if selectedPlot}
              <p class="text-xs font-semibold text-muted">
                DP minimal: <strong class="tabular text-ink">{formatMoney(minDp)}</strong>
              </p>
            {/if}
          </div>

          <div class="mt-3 grid gap-4 sm:grid-cols-2">
            <div>
              <div class="flex items-center justify-between gap-2">
                <label class="label" for="order-dp">Uang muka (Rp) <span class="text-clay">*</span></label>
                {#if selectedPlot}
                  <button type="button" class="mb-1.5 text-xs font-bold text-forest underline decoration-forest/30 underline-offset-2 hover:decoration-forest" onclick={applyMinDp}>
                    Pakai DP minimum
                  </button>
                {/if}
              </div>
              <input
                id="order-dp"
                class="input tabular {fieldErrors.downPayment ? 'input-invalid' : ''}"
                type="number"
                min={minDp || 1}
                step="1000"
                inputmode="numeric"
                placeholder={minDp ? String(minDp) : "0"}
                bind:value={downPayment}
                oninput={() => clearError("downPayment")}
              />
              {#if fieldErrors.downPayment}<p class="field-error">{fieldErrors.downPayment}</p>{/if}
              {#if downPayment !== "" && Number.isInteger(Number(downPayment)) && Number(downPayment) > 0}
                <p class="hint">Tertulis {formatMoney(Number(downPayment))}.</p>
              {/if}
            </div>
            <div>
              <label class="label" for="order-tenor">Tenor (bulan) <span class="text-clay">*</span></label>
              <input
                id="order-tenor"
                class="input tabular {fieldErrors.tenor ? 'input-invalid' : ''}"
                type="number"
                min="1"
                max="36"
                step="1"
                inputmode="numeric"
                bind:value={tenor}
                oninput={() => clearError("tenor")}
              />
              {#if fieldErrors.tenor}<p class="field-error">{fieldErrors.tenor}</p>{/if}
              <div class="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Pilihan cepat tenor">
                {#each tenorOptions as option (option)}
                  <button
                    type="button"
                    class="min-h-8 rounded-lg border px-2.5 text-xs font-bold transition {Number(tenor) === option ? 'border-forest bg-forest text-paper' : 'border-line bg-paper text-muted hover:border-forest/35 hover:text-ink'}"
                    aria-pressed={Number(tenor) === option}
                    onclick={() => {
                      tenor = String(option);
                      clearError("tenor");
                    }}
                  >
                    {option} bln
                  </button>
                {/each}
              </div>
            </div>
          </div>

          {#if plan}
            <dl class="mt-4 grid gap-3 border-t border-line pt-4 text-sm sm:grid-cols-3">
              <div>
                <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Sisa pokok</dt>
                <dd class="tabular mt-0.5 font-bold text-ink">{formatMoney(plan.remaining)}</dd>
              </div>
              <div>
                <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Angsuran per bulan</dt>
                <dd class="tabular mt-0.5 font-bold text-ink">{formatMoney(plan.base)}</dd>
              </div>
              <div>
                <dt class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Angsuran terakhir (bulan ke-{plan.tenor})</dt>
                <dd class="tabular mt-0.5 font-bold text-ink">{formatMoney(plan.final)}</dd>
              </div>
            </dl>
            {#if plan.final !== plan.base}
              <p class="hint">Angsuran terakhir menyerap selisih pembulatan sebesar {formatMoney(plan.final - plan.base)}.</p>
            {/if}
          {:else if selectedPlot}
            <p class="hint">Isi uang muka (minimal {formatMoney(minDp)}) dan tenor 1–36 untuk melihat simulasi angsuran.</p>
          {/if}
        </div>
      {/if}
    </section>
  </div>

  <!-- Ringkasan -->
  <aside class="xl:col-span-1">
    <div class="space-y-4 xl:sticky xl:top-6">
      <section class="panel overflow-hidden">
        <div class="panel-head">
          <h2 class="panel-title">Ringkasan pesanan</h2>
        </div>
        <div class="space-y-4 p-5">
          <dl class="space-y-3 text-sm">
            <div class="flex items-start justify-between gap-3">
              <dt class="font-semibold text-muted">Kavling</dt>
              <dd class="text-right font-bold text-ink">
                {#if selectedPlot}
                  {selectedPlot.code}
                  <span class="block text-xs font-semibold text-muted">{selectedPlot.cluster.name} · Blok {selectedPlot.block.name}</span>
                {:else}
                  <span class="font-semibold text-muted">Belum dipilih</span>
                {/if}
              </dd>
            </div>
            {#if selectedPlot}
              <div class="flex items-start justify-between gap-3">
                <dt class="font-semibold text-muted">Tipe</dt>
                <dd class="text-right font-bold text-ink">
                  {selectedPlot.type.name}
                  <span class="block text-xs font-semibold text-muted">{selectedPlot.type.widthCm} × {selectedPlot.type.heightCm} cm</span>
                </dd>
              </div>
            {/if}
            <div class="flex items-start justify-between gap-3">
              <dt class="font-semibold text-muted">Pelanggan</dt>
              <dd class="max-w-[60%] text-right font-bold text-ink">
                {#if mode === "registered"}
                  {#if selectedCustomer}
                    {selectedCustomer.fullName}
                    <span class="block text-xs font-semibold text-muted">{selectedCustomer.code}</span>
                  {:else}
                    <span class="font-semibold text-muted">Belum dipilih</span>
                  {/if}
                {:else if customerValue.fullName.trim()}
                  {customerValue.fullName.trim()}
                  <span class="block text-xs font-semibold text-muted">Pelanggan baru</span>
                {:else}
                  <span class="font-semibold text-muted">Pelanggan baru</span>
                {/if}
              </dd>
            </div>
            <div class="flex items-start justify-between gap-3">
              <dt class="font-semibold text-muted">Skema</dt>
              <dd class="text-right font-bold text-ink">{scheme === "full" ? "Bayar penuh" : "Cicilan"}</dd>
            </div>
          </dl>

          <div class="space-y-2.5 border-t border-line pt-4 text-sm">
            <div class="flex items-center justify-between gap-3">
              <span class="font-semibold text-muted">Harga kavling</span>
              <span class="tabular font-semibold text-ink">{selectedPlot ? formatMoney(selectedPlot.type.price) : "—"}</span>
            </div>
            <div class="flex items-center justify-between gap-3">
              <span class="font-semibold text-muted">Biaya administrasi</span>
              <span class="tabular font-semibold text-ink">{formatMoney(Number.isInteger(feeValue) && feeValue > 0 ? feeValue : 0)}</span>
            </div>
          </div>

          {#if scheme === "installment" && selectedPlot}
            <div class="space-y-2.5 border-t border-line pt-4 text-sm">
              <div class="flex items-center justify-between gap-3">
                <span class="font-semibold text-muted">Uang muka</span>
                <span class="tabular font-semibold text-ink">{plan ? formatMoney(plan.dp) : "—"}</span>
              </div>
              <div class="flex items-center justify-between gap-3">
                <span class="font-semibold text-muted">Sisa pokok</span>
                <span class="tabular font-semibold text-ink">{plan ? formatMoney(plan.remaining) : "—"}</span>
              </div>
              <div class="flex items-center justify-between gap-3">
                <span class="font-semibold text-muted">Angsuran / bulan</span>
                <span class="tabular font-semibold text-ink">{plan ? formatMoney(plan.base) : "—"}</span>
              </div>
              <div class="flex items-center justify-between gap-3">
                <span class="font-semibold text-muted">Angsuran terakhir</span>
                <span class="tabular font-semibold text-ink">{plan ? formatMoney(plan.final) : "—"}</span>
              </div>
            </div>
          {/if}

          <div class="flex items-baseline justify-between gap-3 border-t border-line pt-4">
            <span class="text-sm font-bold text-ink">Total pesanan</span>
            <span class="tabular font-display text-2xl font-semibold text-forest">{selectedPlot ? formatMoney(totalValue) : "—"}</span>
          </div>

          <p class="flex items-start gap-2 rounded-lg bg-ivory px-3.5 py-3 text-xs leading-relaxed text-muted">
            <Icon name="calendar" size={15} class="mt-0.5 shrink-0" />
            <span>
              {#if scheme === "installment"}
                Tagihan uang muka dan angsuran pertama jatuh tempo 3 hari setelah pesanan dibuat; angsuran berikutnya tiap bulan pada tanggal yang sama.
              {:else}
                Tagihan penuh jatuh tempo 3 hari setelah pesanan dibuat.
              {/if}
              Booking kedaluwarsa otomatis bila belum ada pembayaran sampai batas waktu.
            </span>
          </p>
        </div>
      </section>

      <div class="flex flex-col gap-2">
        <button type="submit" class="btn btn-primary w-full" disabled={saving || availablePlots.length === 0}>
          {#if saving}
            Menyimpan…
          {:else}
            <Icon name="check" size={17} /> Buat pesanan
          {/if}
        </button>
        <a href="/app/pemesanan" class="btn btn-secondary w-full">Batal</a>
      </div>
    </div>
  </aside>
</form>

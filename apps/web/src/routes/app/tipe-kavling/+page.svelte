<script lang="ts">
  import { api, ApiError, errorMessage } from "$lib/api";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import Modal from "$lib/components/Modal.svelte";
  import { canOperate, formatNumber, formatMoney } from "$lib/format";
  import { toastSuccess } from "$lib/toast.svelte";
  import type { PlotTypeItem } from "$lib/types";

  let { data } = $props();

  let canEdit = $derived(canOperate(data.user.role));
  let items = $state<PlotTypeItem[]>(data.items);
  let loadError = $state("");

  let activeCount = $derived(items.filter((item) => item.isActive).length);
  let totalPlots = $derived(items.reduce((sum, item) => sum + item.plotCount, 0));
  let availablePlots = $derived(items.reduce((sum, item) => sum + item.availableCount, 0));

  async function reload() {
    loadError = "";
    try {
      const result = await api<{ items: PlotTypeItem[] }>("/plot-types");
      items = result.items;
    } catch (error) {
      loadError = errorMessage(error, "Daftar tipe kavling gagal dimuat.");
    }
  }

  /* ---------- Form tambah / ubah ---------- */
  let formOpen = $state(false);
  let editing = $state<PlotTypeItem | null>(null);
  let form = $state({ name: "", widthCm: "100", heightCm: "200", price: "", description: "", isActive: true });
  let fieldErrors = $state<Record<string, string | undefined>>({});
  let formError = $state("");
  let saving = $state(false);

  function openCreate() {
    editing = null;
    form = { name: "", widthCm: "100", heightCm: "200", price: "", description: "", isActive: true };
    fieldErrors = {};
    formError = "";
    formOpen = true;
  }

  function openEdit(item: PlotTypeItem) {
    editing = item;
    form = {
      name: item.name,
      widthCm: String(item.widthCm),
      heightCm: String(item.heightCm),
      price: String(item.price),
      description: item.description ?? "",
      isActive: item.isActive,
    };
    fieldErrors = {};
    formError = "";
    formOpen = true;
  }

  function closeForm() {
    if (saving) return;
    formOpen = false;
  }

  async function submitForm(event: SubmitEvent) {
    event.preventDefault();
    formError = "";
    const errors: Record<string, string | undefined> = {};
    const width = Number(form.widthCm);
    const height = Number(form.heightCm);
    const price = Number(form.price);
    if (form.name.trim().length < 2) errors.name = "Nama tipe minimal 2 karakter.";
    if (!Number.isInteger(width) || width < 10 || width > 2000) errors.widthCm = "Lebar 10–2000 cm (bilangan bulat).";
    if (!Number.isInteger(height) || height < 10 || height > 5000) errors.heightCm = "Panjang 10–5000 cm (bilangan bulat).";
    if (!Number.isInteger(price) || price < 1) errors.price = "Harga wajib bilangan bulat rupiah minimal 1.";
    fieldErrors = errors;
    if (Object.keys(errors).length > 0) return;

    saving = true;
    const payload: Record<string, unknown> = {
      name: form.name.trim(),
      widthCm: width,
      heightCm: height,
      price,
      description: form.description.trim() || null,
      isActive: form.isActive,
    };
    try {
      if (editing) {
        await api(`/plot-types/${editing.id}`, { method: "PATCH", body: payload });
        toastSuccess("Tipe kavling diperbarui", `${form.name.trim()} berhasil disimpan.`);
      } else {
        await api("/plot-types", { method: "POST", body: payload });
        toastSuccess("Tipe kavling ditambahkan", `${form.name.trim()} siap dipakai untuk kavling baru.`);
      }
      formOpen = false;
      await reload();
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) mapped[item.path] = item.message;
        fieldErrors = mapped;
        formError = error.errors.length ? "" : error.message;
      } else {
        formError = errorMessage(error);
      }
    } finally {
      saving = false;
    }
  }

  async function toggleActive(item: PlotTypeItem) {
    loadError = "";
    try {
      await api(`/plot-types/${item.id}`, { method: "PATCH", body: { isActive: !item.isActive } });
      toastSuccess(item.isActive ? "Tipe dinonaktifkan" : "Tipe diaktifkan", `${item.name} ${item.isActive ? "tidak tampil di katalog publik" : "kembali tampil di katalog publik"}.`);
      await reload();
    } catch (error) {
      loadError = errorMessage(error);
    }
  }

  /* ---------- Hapus ---------- */
  let deleting = $state<PlotTypeItem | null>(null);
  let deleteError = $state("");
  let deleteBusy = $state(false);

  function askDelete(item: PlotTypeItem) {
    deleting = item;
    deleteError = "";
  }

  function closeDelete() {
    if (deleteBusy) return;
    deleting = null;
  }

  async function confirmDelete() {
    if (!deleting) return;
    deleteBusy = true;
    deleteError = "";
    try {
      await api(`/plot-types/${deleting.id}`, { method: "DELETE" });
      toastSuccess("Tipe kavling dihapus", `${deleting.name} telah dihapus.`);
      deleting = null;
      await reload();
    } catch (error) {
      deleteError = errorMessage(error);
    } finally {
      deleteBusy = false;
    }
  }
</script>

<svelte:head><title>Tipe Kavling | Pusara</title></svelte:head>

<header class="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
  <div>
    <p class="eyebrow">Operasional</p>
    <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Tipe kavling</h1>
    <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
      Ukuran dan harga per tipe. Harga tipe disalin ke pesanan saat pesanan dibuat sehingga perubahan harga tidak mengubah pesanan lama.
    </p>
  </div>
  {#if canEdit}
    <button type="button" class="btn btn-primary shrink-0" onclick={openCreate}>
      <Icon name="plus" size={17} /> Tambah tipe
    </button>
  {/if}
</header>

<section class="mt-6 grid grid-cols-3 gap-3 sm:max-w-xl">
  <div class="panel px-4 py-3.5">
    <p class="tabular font-display text-2xl leading-none font-semibold text-ink">{activeCount}</p>
    <p class="mt-1 text-xs font-semibold text-muted">Tipe aktif</p>
  </div>
  <div class="panel px-4 py-3.5">
    <p class="tabular font-display text-2xl leading-none font-semibold text-ink">{formatNumber(totalPlots)}</p>
    <p class="mt-1 text-xs font-semibold text-muted">Total kavling</p>
  </div>
  <div class="panel px-4 py-3.5">
    <p class="tabular font-display text-2xl leading-none font-semibold text-forest">{formatNumber(availablePlots)}</p>
    <p class="mt-1 text-xs font-semibold text-muted">Tersedia</p>
  </div>
</section>

{#if loadError}
  <div class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay">
    <span>{loadError}</span>
    <button type="button" class="btn btn-quiet-danger btn-sm" onclick={() => void reload()}>Coba lagi</button>
  </div>
{/if}

{#if items.length === 0}
  <div class="mt-6">
    <EmptyState icon="layers" title="Belum ada tipe kavling" message="Tambahkan tipe pertama dengan ukuran dan harga agar kavling dapat dibuat.">
      {#if canEdit}
        <button type="button" class="btn btn-primary" onclick={openCreate}><Icon name="plus" size={16} /> Tambah tipe</button>
      {/if}
    </EmptyState>
  </div>
{:else}
  <div class="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
    {#each items as item (item.id)}
      <article class="panel flex flex-col p-5 {item.isActive ? '' : 'bg-ivory/60'}">
        <div class="flex items-start justify-between gap-3">
          <div class="flex size-11 items-center justify-center rounded-xl bg-forest-soft text-forest">
            <Icon name="layers" size={20} />
          </div>
          {#if item.isActive}
            <span class="badge badge-green">Aktif</span>
          {:else}
            <span class="badge badge-muted">Nonaktif</span>
          {/if}
        </div>
        <h2 class="mt-4 font-display text-2xl font-semibold text-ink">{item.name}</h2>
        <p class="mt-1 text-sm font-semibold text-muted">{item.widthCm} × {item.heightCm} cm</p>
        {#if item.description}
          <p class="mt-3 flex-1 text-sm leading-relaxed text-muted">{item.description}</p>
        {:else}
          <p class="mt-3 flex-1 text-sm leading-relaxed text-muted/70">Tanpa deskripsi.</p>
        {/if}

        <dl class="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-ivory/70 px-3 py-2.5 text-xs">
          <div>
            <dt class="font-bold tracking-wider text-muted uppercase">Kavling</dt>
            <dd class="tabular mt-0.5 text-sm font-bold text-ink">{item.plotCount}</dd>
          </div>
          <div>
            <dt class="font-bold tracking-wider text-muted uppercase">Tersedia</dt>
            <dd class="tabular mt-0.5 text-sm font-bold text-forest">{item.availableCount}</dd>
          </div>
          <div>
            <dt class="font-bold tracking-wider text-muted uppercase">Harga</dt>
            <dd class="tabular mt-0.5 text-sm font-bold text-ink">{formatMoney(item.price)}</dd>
          </div>
        </dl>

        {#if canEdit}
          <div class="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
            <button type="button" class="btn btn-secondary btn-sm" onclick={() => openEdit(item)}>
              <Icon name="edit" size={15} /> Ubah
            </button>
            <button type="button" class="btn btn-secondary btn-sm" onclick={() => void toggleActive(item)}>
              <Icon name={item.isActive ? "block" : "check"} size={15} /> {item.isActive ? "Nonaktifkan" : "Aktifkan"}
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-sm ml-auto text-clay hover:bg-clay-soft"
              onclick={() => askDelete(item)}
              aria-label="Hapus tipe {item.name}"
            >
              <Icon name="trash" size={15} />
            </button>
          </div>
        {/if}
      </article>
    {/each}
  </div>
{/if}

<!-- Modal form -->
<Modal
  open={formOpen}
  title={editing ? `Ubah tipe ${editing.name}` : "Tambah tipe kavling"}
  description={editing ? "Perubahan harga hanya berlaku untuk pesanan baru." : "Tipe aktif langsung tampil di katalog publik bila memiliki kavling tersedia."}
  onclose={closeForm}
>
  <form class="space-y-4" novalidate onsubmit={submitForm}>
    {#if formError}
      <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
        <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{formError}</span>
      </div>
    {/if}
    <div>
      <label class="label" for="pt-name">Nama tipe <span class="text-clay">*</span></label>
      <input id="pt-name" class="input {fieldErrors.name ? 'input-invalid' : ''}" type="text" maxlength="80" placeholder="Contoh: Medium" bind:value={form.name} />
      {#if fieldErrors.name}<p class="field-error">{fieldErrors.name}</p>{/if}
    </div>
    <div class="grid gap-4 sm:grid-cols-2">
      <div>
        <label class="label" for="pt-width">Lebar (cm) <span class="text-clay">*</span></label>
        <input id="pt-width" class="input {fieldErrors.widthCm ? 'input-invalid' : ''}" type="number" min="10" max="2000" step="1" bind:value={form.widthCm} />
        {#if fieldErrors.widthCm}<p class="field-error">{fieldErrors.widthCm}</p>{/if}
      </div>
      <div>
        <label class="label" for="pt-height">Panjang (cm) <span class="text-clay">*</span></label>
        <input id="pt-height" class="input {fieldErrors.heightCm ? 'input-invalid' : ''}" type="number" min="10" max="5000" step="1" bind:value={form.heightCm} />
        {#if fieldErrors.heightCm}<p class="field-error">{fieldErrors.heightCm}</p>{/if}
      </div>
    </div>
    <div>
      <label class="label" for="pt-price">Harga (Rp) <span class="text-clay">*</span></label>
      <input id="pt-price" class="input {fieldErrors.price ? 'input-invalid' : ''}" type="number" min="1" step="1000" placeholder="25000000" bind:value={form.price} />
      {#if fieldErrors.price}<p class="field-error">{fieldErrors.price}</p>{/if}
      {#if form.price && Number(form.price) > 0}
        <p class="hint">Tampil sebagai {formatMoney(Number(form.price))}.</p>
      {/if}
    </div>
    <div>
      <label class="label" for="pt-desc">Deskripsi</label>
      <textarea id="pt-desc" class="textarea {fieldErrors.description ? 'input-invalid' : ''}" rows="3" maxlength="500" bind:value={form.description}></textarea>
      {#if fieldErrors.description}<p class="field-error">{fieldErrors.description}</p>{/if}
    </div>
    <label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-line bg-ivory/60 px-3.5 py-2.5 text-sm font-semibold text-ink">
      <input type="checkbox" class="checkbox" bind:checked={form.isActive} />
      Aktif — tampil di katalog publik dan dapat dipakai untuk kavling baru
    </label>
    <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
      <button type="button" class="btn btn-secondary" onclick={closeForm} disabled={saving}>Batal</button>
      <button type="submit" class="btn btn-primary" disabled={saving}>
        {#if saving}Menyimpan…{:else}{editing ? "Simpan perubahan" : "Tambah tipe"}{/if}
      </button>
    </div>
  </form>
</Modal>

<!-- Modal hapus -->
<Modal open={deleting !== null} size="narrow" title="Hapus tipe kavling?" onclose={closeDelete}>
  {#if deleting}
    <p class="text-sm leading-relaxed text-muted">
      Tipe <strong class="font-bold text-ink">{deleting.name}</strong> akan dihapus permanen. Tipe yang masih dipakai kavling tidak dapat dihapus; nonaktifkan saja.
    </p>
    {#if deleteError}
      <div class="mt-4 flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
        <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{deleteError}</span>
      </div>
    {/if}
    <div class="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <button type="button" class="btn btn-secondary" onclick={closeDelete} disabled={deleteBusy}>Batal</button>
      <button type="button" class="btn btn-danger" onclick={confirmDelete} disabled={deleteBusy}>
        {deleteBusy ? "Menghapus…" : "Hapus tipe"}
      </button>
    </div>
  {/if}
</Modal>

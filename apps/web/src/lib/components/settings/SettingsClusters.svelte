<script lang="ts">
  import { invalidateAll } from "$app/navigation";
  import { api, ApiError, errorMessage } from "$lib/api";
  import Icon from "$lib/components/Icon.svelte";
  import Modal from "$lib/components/Modal.svelte";
  import { formatNumber } from "$lib/format";
  import { toastSuccess } from "$lib/toast.svelte";
  import type { ClusterBlock, ClusterItem } from "$lib/types";

  let { clusters, canEdit }: { clusters: ClusterItem[]; canEdit: boolean } = $props();

  let items = $state<ClusterItem[]>(clusters);
  let reloadError = $state("");

  async function reload() {
    reloadError = "";
    try {
      const result = await api<{ items: ClusterItem[] }>("/clusters");
      items = result.items;
      void invalidateAll();
    } catch (error) {
      reloadError = errorMessage(error, "Data klaster gagal dimuat ulang.");
    }
  }

  let totals = $derived.by(() => {
    let blocks = 0;
    let plots = 0;
    let available = 0;
    for (const cluster of items) {
      blocks += cluster.blocks.length;
      for (const block of cluster.blocks) {
        plots += block.plotCount;
        available += block.counts.available;
      }
    }
    return { clusters: items.length, blocks, plots, available };
  });

  /* ---------- Form klaster ---------- */
  let clusterModal = $state<{ mode: "create" } | { mode: "edit"; id: string } | null>(null);
  let cf = $state({ code: "", name: "", description: "", sortOrder: "" });
  let cErrors = $state<Record<string, string | undefined>>({});
  let cError = $state("");
  let cBusy = $state(false);

  function clearCError(key: string) {
    if (cErrors[key]) cErrors = { ...cErrors, [key]: undefined };
  }

  function openClusterCreate() {
    cf = { code: "", name: "", description: "", sortOrder: "" };
    cErrors = {};
    cError = "";
    clusterModal = { mode: "create" };
  }

  function openClusterEdit(cluster: ClusterItem) {
    cf = { code: cluster.code, name: cluster.name, description: cluster.description ?? "", sortOrder: String(cluster.sortOrder) };
    cErrors = {};
    cError = "";
    clusterModal = { mode: "edit", id: cluster.id };
  }

  function closeCluster() {
    if (cBusy) return;
    clusterModal = null;
  }

  async function submitCluster(event: SubmitEvent) {
    event.preventDefault();
    if (!clusterModal || cBusy) return;
    cError = "";
    const code = cf.code.trim().toUpperCase();
    const name = cf.name.trim();
    const description = cf.description.trim();
    const sortRaw = cf.sortOrder.trim();
    const errors: Record<string, string | undefined> = {};
    if (!/^[A-Z]{2,4}$/.test(code)) errors.code = "Kode klaster 2–4 huruf kapital (A–Z).";
    if (name.length < 2) errors.name = "Nama klaster minimal 2 karakter.";
    else if (name.length > 80) errors.name = "Nama klaster maksimal 80 karakter.";
    let sortOrder: number | undefined;
    if (sortRaw !== "") {
      if (!/^\d+$/.test(sortRaw) || Number(sortRaw) > 999) errors.sortOrder = "Urutan harus bilangan bulat 0–999.";
      else sortOrder = Number(sortRaw);
    }
    cErrors = errors;
    if (Object.keys(errors).length > 0) {
      cError = "Periksa kembali isian yang ditandai.";
      return;
    }

    const payload: Record<string, unknown> = { code, name, description };
    if (sortOrder !== undefined) payload.sortOrder = sortOrder;

    cBusy = true;
    try {
      if (clusterModal.mode === "create") {
        await api("/clusters", { method: "POST", body: payload });
        toastSuccess("Klaster ditambahkan", `Klaster ${name} (${code}) siap diberi blok dan kavling.`);
      } else {
        await api(`/clusters/${clusterModal.id}`, { method: "PATCH", body: payload });
        toastSuccess("Klaster diperbarui", `Perubahan klaster ${name} (${code}) disimpan.`);
      }
      clusterModal = null;
      await reload();
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) {
          if (["code", "name", "description", "sortOrder"].includes(item.path)) mapped[item.path] = item.message;
        }
        cErrors = mapped;
        cError = Object.keys(mapped).length > 0 ? "Periksa kembali isian yang ditandai." : errorMessage(error);
      } else {
        cError = errorMessage(error);
      }
    } finally {
      cBusy = false;
    }
  }

  /* ---------- Form blok ---------- */
  let blockModal = $state<{ mode: "create" | "edit"; clusterId: string; clusterName: string; blockId?: string; hasPlots: boolean } | null>(null);
  let bf = $state({ name: "", capacity: "20" });
  let bErrors = $state<Record<string, string | undefined>>({});
  let bError = $state("");
  let bBusy = $state(false);

  function clearBError(key: string) {
    if (bErrors[key]) bErrors = { ...bErrors, [key]: undefined };
  }

  function openBlockCreate(cluster: ClusterItem) {
    bf = { name: "", capacity: "20" };
    bErrors = {};
    bError = "";
    blockModal = { mode: "create", clusterId: cluster.id, clusterName: `${cluster.name} (${cluster.code})`, hasPlots: false };
  }

  function openBlockEdit(cluster: ClusterItem, block: ClusterBlock) {
    bf = { name: block.name, capacity: String(block.capacity) };
    bErrors = {};
    bError = "";
    blockModal = { mode: "edit", clusterId: cluster.id, clusterName: `${cluster.name} (${cluster.code})`, blockId: block.id, hasPlots: block.plotCount > 0 };
  }

  function closeBlock() {
    if (bBusy) return;
    blockModal = null;
  }

  async function submitBlock(event: SubmitEvent) {
    event.preventDefault();
    if (!blockModal || bBusy) return;
    bError = "";
    const name = bf.name.trim().toUpperCase();
    const capacityRaw = bf.capacity.trim();
    const errors: Record<string, string | undefined> = {};
    if (!/^[A-Z0-9]{1,2}$/.test(name)) errors.name = "Nama blok 1–2 karakter huruf kapital atau angka (A–Z, 0–9).";
    let capacity: number | undefined;
    if (capacityRaw === "" || !/^\d+$/.test(capacityRaw) || Number(capacityRaw) < 1 || Number(capacityRaw) > 500) {
      errors.capacity = "Kapasitas blok harus bilangan bulat 1–500.";
    } else {
      capacity = Number(capacityRaw);
    }
    bErrors = errors;
    if (Object.keys(errors).length > 0) {
      bError = "Periksa kembali isian yang ditandai.";
      return;
    }

    bBusy = true;
    try {
      if (blockModal.mode === "create") {
        await api(`/clusters/${blockModal.clusterId}/blocks`, { method: "POST", body: { name, capacity } });
        toastSuccess("Blok ditambahkan", `Blok ${name} di klaster ${blockModal.clusterName} siap diisi kavling.`);
      } else if (blockModal.blockId) {
        const payload: Record<string, unknown> = { capacity };
        if (!blockModal.hasPlots) payload.name = name;
        await api(`/blocks/${blockModal.blockId}`, { method: "PATCH", body: payload });
        toastSuccess("Blok diperbarui", `Perubahan blok ${name} disimpan.`);
      }
      blockModal = null;
      await reload();
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) {
          if (["name", "capacity"].includes(item.path)) mapped[item.path] = item.message;
        }
        bErrors = mapped;
        bError = Object.keys(mapped).length > 0 ? "Periksa kembali isian yang ditandai." : errorMessage(error);
      } else {
        bError = errorMessage(error);
      }
    } finally {
      bBusy = false;
    }
  }

  /* ---------- Hapus klaster / blok ---------- */
  let deleteTarget = $state<
    | { kind: "cluster"; id: string; title: string; detail: string }
    | { kind: "block"; id: string; title: string; detail: string }
    | null
  >(null);
  let deleteError = $state("");
  let deleteBusy = $state(false);

  function askDeleteCluster(cluster: ClusterItem) {
    deleteError = "";
    deleteTarget = {
      kind: "cluster",
      id: cluster.id,
      title: `Hapus klaster ${cluster.name} (${cluster.code})?`,
      detail:
        cluster.blocks.length > 0
          ? `Klaster masih memiliki ${cluster.blocks.length} blok. Klaster hanya dapat dihapus bila tidak ada kavling di dalamnya; hapus blok kosong terlebih dahulu.`
          : "Klaster akan dihapus permanen. Tindakan ini tidak dapat diurungkan.",
    };
  }

  function askDeleteBlock(cluster: ClusterItem, block: ClusterBlock) {
    deleteError = "";
    deleteTarget = {
      kind: "block",
      id: block.id,
      title: `Hapus blok ${block.name} di ${cluster.name}?`,
      detail:
        block.plotCount > 0
          ? `Blok masih memiliki ${block.plotCount} kavling. Blok hanya dapat dihapus bila tidak ada kavling di dalamnya.`
          : "Blok akan dihapus permanen. Tindakan ini tidak dapat diurungkan.",
    };
  }

  function closeDelete() {
    if (deleteBusy) return;
    deleteTarget = null;
  }

  async function confirmDelete() {
    if (!deleteTarget || deleteBusy) return;
    deleteBusy = true;
    deleteError = "";
    const target = deleteTarget;
    try {
      await api(target.kind === "cluster" ? `/clusters/${target.id}` : `/blocks/${target.id}`, { method: "DELETE" });
      toastSuccess(target.kind === "cluster" ? "Klaster dihapus" : "Blok dihapus", "Struktur wilayah diperbarui.");
      deleteTarget = null;
      await reload();
    } catch (error) {
      deleteError = errorMessage(error);
    } finally {
      deleteBusy = false;
    }
  }
</script>

<div class="space-y-5">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <p class="text-sm font-semibold text-muted">
      {formatNumber(totals.clusters)} klaster · {formatNumber(totals.blocks)} blok · {formatNumber(totals.plots)} kavling · {formatNumber(totals.available)} tersedia
    </p>
    {#if canEdit}
      <button type="button" class="btn btn-primary btn-sm" onclick={openClusterCreate}>
        <Icon name="plus" size={15} /> Tambah klaster
      </button>
    {/if}
  </div>

  {#if !canEdit}
    <div class="flex items-start gap-2.5 rounded-xl border border-line bg-paper px-4 py-3 text-sm text-muted">
      <Icon name="info" size={17} class="mt-0.5 shrink-0" />
      <span>Hanya owner dan developer yang dapat mengubah klaster dan blok. Kode klaster dan nama blok terkunci setelah dipakai pada kavling.</span>
    </div>
  {/if}

  {#if reloadError}
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay" role="alert">
      <span>{reloadError}</span>
      <button type="button" class="btn btn-quiet-danger btn-sm" onclick={() => void reload()}>Coba lagi</button>
    </div>
  {/if}

  {#if items.length === 0}
    <div class="flex flex-col items-center justify-center rounded-xl border border-dashed border-line bg-paper/60 px-6 py-10 text-center">
      <span class="mb-3 flex size-11 items-center justify-center rounded-full bg-soft text-muted"><Icon name="layers" size={20} /></span>
      <p class="font-display text-lg font-semibold text-ink">Belum ada klaster</p>
      <p class="mt-1 max-w-md text-sm leading-relaxed text-muted">Klaster membagi lokasi menjadi wilayah bernama (mis. Asri, Lestari). Setiap klaster berisi blok, dan setiap blok berisi kavling.</p>
      {#if canEdit}
        <button type="button" class="btn btn-primary mt-4" onclick={openClusterCreate}><Icon name="plus" size={16} /> Tambah klaster</button>
      {/if}
    </div>
  {:else}
    {#each items as cluster (cluster.id)}
      <section class="panel">
        <div class="panel-head">
          <div class="flex min-w-0 items-start gap-3">
            <span class="flex h-10 min-w-14 shrink-0 items-center justify-center rounded-lg bg-forest px-2 font-display text-sm font-semibold tracking-wider text-paper">{cluster.code}</span>
            <div class="min-w-0">
              <h2 class="font-display text-xl font-semibold text-ink">{cluster.name}</h2>
              <p class="mt-0.5 text-xs font-semibold text-muted">
                Urutan {cluster.sortOrder} · {cluster.blocks.length} blok{cluster.description ? ` · ${cluster.description}` : ""}
              </p>
            </div>
          </div>
          {#if canEdit}
            <div class="flex shrink-0 gap-1.5">
              <button
                type="button"
                class="btn btn-secondary btn-sm min-h-9 px-2.5"
                aria-label="Ubah klaster {cluster.name}"
                title="Ubah klaster"
                onclick={() => openClusterEdit(cluster)}
              >
                <Icon name="edit" size={15} />
              </button>
              <button
                type="button"
                class="btn btn-quiet-danger btn-sm min-h-9 px-2.5"
                aria-label="Hapus klaster {cluster.name}"
                title="Hapus klaster"
                onclick={() => askDeleteCluster(cluster)}
              >
                <Icon name="trash" size={15} />
              </button>
            </div>
          {/if}
        </div>

        {#if cluster.blocks.length === 0}
          <div class="px-5 py-6 text-sm text-muted sm:px-6">
            Belum ada blok di klaster ini. Tambahkan blok untuk mulai mengisi kavling.
          </div>
        {:else}
          <div class="table-scroll">
            <table class="data responsive">
              <thead>
                <tr>
                  <th>Blok</th>
                  <th class="text-right">Kapasitas</th>
                  <th class="text-right">Kavling</th>
                  <th class="text-right">Tersedia</th>
                  <th class="text-right">Dipesan</th>
                  <th class="text-right">Terjual</th>
                  <th class="text-right">Diblokir</th>
                  {#if canEdit}
                    <th data-label="">Aksi</th>
                  {/if}
                </tr>
              </thead>
              <tbody>
                {#each cluster.blocks as block (block.id)}
                  <tr>
                    <td data-label="Blok" class="cell-block">
                      <span class="font-bold text-ink">Blok {block.name}</span>
                      <span class="mt-0.5 block text-xs font-semibold text-muted">Urutan {block.sortOrder}</span>
                    </td>
                    <td data-label="Kapasitas" class="num font-semibold">{formatNumber(block.capacity)}</td>
                    <td data-label="Kavling" class="num font-semibold">{formatNumber(block.plotCount)}</td>
                    <td data-label="Tersedia" class="num font-bold text-forest">{formatNumber(block.counts.available)}</td>
                    <td data-label="Dipesan" class="num font-semibold text-brass-dark">{formatNumber(block.counts.reserved)}</td>
                    <td data-label="Terjual" class="num font-semibold">{formatNumber(block.counts.sold)}</td>
                    <td data-label="Diblokir" class="num font-semibold text-muted">{formatNumber(block.counts.blocked)}</td>
                    {#if canEdit}
                      <td data-label="Aksi">
                        <div class="flex gap-1.5 sm:justify-end">
                          <button
                            type="button"
                            class="btn btn-secondary btn-sm min-h-9 px-2.5"
                            aria-label="Ubah blok {block.name} klaster {cluster.name}"
                            title="Ubah blok"
                            onclick={() => openBlockEdit(cluster, block)}
                          >
                            <Icon name="edit" size={15} />
                          </button>
                          <button
                            type="button"
                            class="btn btn-quiet-danger btn-sm min-h-9 px-2.5"
                            aria-label="Hapus blok {block.name} klaster {cluster.name}"
                            title="Hapus blok"
                            onclick={() => askDeleteBlock(cluster, block)}
                          >
                            <Icon name="trash" size={15} />
                          </button>
                        </div>
                      </td>
                    {/if}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}

        {#if canEdit}
          <div class="flex justify-end border-t border-line px-5 py-3 sm:px-6">
            <button type="button" class="btn btn-secondary btn-sm min-h-9" onclick={() => openBlockCreate(cluster)}>
              <Icon name="plus" size={15} /> Tambah blok di {cluster.name}
            </button>
          </div>
        {/if}
      </section>
    {/each}
  {/if}
</div>

<!-- Modal klaster -->
<Modal
  open={clusterModal !== null}
  size="default"
  title={clusterModal?.mode === "edit" ? "Ubah klaster" : "Tambah klaster"}
  description={clusterModal?.mode === "edit"
    ? "Kode klaster terkunci bila sudah dipakai pada kode kavling."
    : "Klaster adalah wilayah bernama dengan kode 2–4 huruf kapital, mis. ASRI."}
  onclose={closeCluster}
>
  {#if clusterModal}
    <form class="space-y-4" novalidate onsubmit={submitCluster}>
      {#if cError}
        <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
          <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{cError}</span>
        </div>
      {/if}
      <div class="grid gap-4 sm:grid-cols-3">
        <div>
          <label class="label" for="cluster-code">Kode <span class="text-clay">*</span></label>
          <input
            id="cluster-code"
            class="input uppercase {cErrors.code ? 'input-invalid' : ''}"
            type="text"
            maxlength="4"
            autocomplete="off"
            placeholder="ASRI"
            bind:value={cf.code}
            oninput={() => clearCError("code")}
          />
          {#if cErrors.code}<p class="field-error">{cErrors.code}</p>{/if}
          <p class="hint">2–4 huruf kapital.</p>
        </div>
        <div class="sm:col-span-2">
          <label class="label" for="cluster-name">Nama klaster <span class="text-clay">*</span></label>
          <input
            id="cluster-name"
            class="input {cErrors.name ? 'input-invalid' : ''}"
            type="text"
            maxlength="80"
            placeholder="Contoh: Klaster Asri"
            bind:value={cf.name}
            oninput={() => clearCError("name")}
          />
          {#if cErrors.name}<p class="field-error">{cErrors.name}</p>{/if}
        </div>
      </div>
      <div>
        <label class="label" for="cluster-description">Deskripsi</label>
        <textarea
          id="cluster-description"
          class="textarea {cErrors.description ? 'input-invalid' : ''}"
          rows="2"
          maxlength="500"
          placeholder="Opsional, tampil di situs publik"
          bind:value={cf.description}
          oninput={() => clearCError("description")}
        ></textarea>
        {#if cErrors.description}<p class="field-error">{cErrors.description}</p>{/if}
      </div>
      <div class="sm:w-40">
        <label class="label" for="cluster-sort">Urutan</label>
        <input
          id="cluster-sort"
          class="input tabular {cErrors.sortOrder ? 'input-invalid' : ''}"
          type="number"
          min="0"
          max="999"
          step="1"
          placeholder="Otomatis"
          bind:value={cf.sortOrder}
          oninput={() => clearCError("sortOrder")}
        />
        {#if cErrors.sortOrder}<p class="field-error">{cErrors.sortOrder}</p>{/if}
        <p class="hint">Kosongkan agar diletakkan di urutan terakhir.</p>
      </div>
      <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <button type="button" class="btn btn-secondary" onclick={closeCluster} disabled={cBusy}>Batal</button>
        <button type="submit" class="btn btn-primary" disabled={cBusy}>
          {cBusy ? "Menyimpan…" : clusterModal.mode === "edit" ? "Simpan perubahan" : "Tambah klaster"}
        </button>
      </div>
    </form>
  {/if}
</Modal>

<!-- Modal blok -->
<Modal
  open={blockModal !== null}
  size="narrow"
  title={blockModal?.mode === "edit" ? "Ubah blok" : "Tambah blok"}
  description={blockModal ? `Klaster ${blockModal.clusterName}` : ""}
  onclose={closeBlock}
>
  {#if blockModal}
    <form class="space-y-4" novalidate onsubmit={submitBlock}>
      {#if bError}
        <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
          <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{bError}</span>
        </div>
      {/if}
      <div class="grid gap-4 sm:grid-cols-2">
        <div>
          <label class="label" for="block-name">Nama blok <span class="text-clay">*</span></label>
          <input
            id="block-name"
            class="input uppercase {bErrors.name ? 'input-invalid' : ''}"
            type="text"
            maxlength="2"
            autocomplete="off"
            placeholder="A"
            disabled={blockModal.mode === "edit" && blockModal.hasPlots}
            bind:value={bf.name}
            oninput={() => clearBError("name")}
          />
          {#if bErrors.name}<p class="field-error">{bErrors.name}</p>{/if}
          {#if blockModal.mode === "edit" && blockModal.hasPlots}
            <p class="hint">Nama blok terkunci karena sudah dipakai pada kode kavling.</p>
          {:else}
            <p class="hint">1–2 karakter huruf kapital atau angka.</p>
          {/if}
        </div>
        <div>
          <label class="label" for="block-capacity">Kapasitas kavling <span class="text-clay">*</span></label>
          <input
            id="block-capacity"
            class="input tabular {bErrors.capacity ? 'input-invalid' : ''}"
            type="number"
            min="1"
            max="500"
            step="1"
            inputmode="numeric"
            bind:value={bf.capacity}
            oninput={() => clearBError("capacity")}
          />
          {#if bErrors.capacity}<p class="field-error">{bErrors.capacity}</p>{/if}
          <p class="hint">Batas jumlah kavling yang boleh dibuat di blok ini (1–500).</p>
        </div>
      </div>
      <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <button type="button" class="btn btn-secondary" onclick={closeBlock} disabled={bBusy}>Batal</button>
        <button type="submit" class="btn btn-primary" disabled={bBusy}>
          {bBusy ? "Menyimpan…" : blockModal.mode === "edit" ? "Simpan perubahan" : "Tambah blok"}
        </button>
      </div>
    </form>
  {/if}
</Modal>

<!-- Modal hapus -->
<Modal open={deleteTarget !== null} size="narrow" title={deleteTarget?.title ?? "Hapus"} onclose={closeDelete}>
  {#if deleteTarget}
    <div class="space-y-4">
      {#if deleteError}
        <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
          <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{deleteError}</span>
        </div>
      {/if}
      <p class="text-sm leading-relaxed text-muted">{deleteTarget.detail}</p>
      <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <button type="button" class="btn btn-secondary" onclick={closeDelete} disabled={deleteBusy}>Kembali</button>
        <button type="button" class="btn btn-danger" onclick={confirmDelete} disabled={deleteBusy}>
          {deleteBusy ? "Menghapus…" : deleteTarget.kind === "cluster" ? "Hapus klaster" : "Hapus blok"}
        </button>
      </div>
    </div>
  {/if}
</Modal>

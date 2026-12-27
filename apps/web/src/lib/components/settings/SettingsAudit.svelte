<script lang="ts">
  import { api, errorMessage } from "$lib/api";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import { formatDateTime, formatNumber } from "$lib/format";
  import type { AuditItem, ReferenceData } from "$lib/types";

  let { reference, audit, canAudit }: { reference: ReferenceData; audit: AuditItem[]; canAudit: boolean } = $props();

  const ENTITY_OPTIONS = [
    { value: "", label: "Semua jenis" },
    { value: "order", label: "Pesanan" },
    { value: "invoice", label: "Tagihan" },
    { value: "payment", label: "Pembayaran" },
    { value: "plot", label: "Kavling" },
    { value: "plot_type", label: "Tipe kavling" },
    { value: "burial", label: "Pemakaman" },
    { value: "customer", label: "Pelanggan" },
    { value: "request", label: "Permintaan publik" },
    { value: "cluster", label: "Klaster" },
    { value: "block", label: "Blok" },
    { value: "site", label: "Profil lokasi" },
    { value: "bank", label: "Rekening bank" },
    { value: "user", label: "Pengguna" },
    { value: "auth", label: "Autentikasi" },
  ];
  const ENTITY_LABEL: Record<string, string> = Object.fromEntries(
    ENTITY_OPTIONS.filter((item) => item.value).map((item) => [item.value, item.label]),
  );
  const LIMITS = ["25", "50", "100", "200"];

  /* ---------- Audit log ---------- */
  let logs = $state<AuditItem[]>(audit);
  let entityType = $state("");
  let limit = $state("50");
  let loading = $state(false);
  let loadError = $state("");

  async function loadLogs() {
    if (!canAudit) return;
    loading = true;
    loadError = "";
    try {
      const qs = new URLSearchParams({ limit });
      if (entityType) qs.set("entityType", entityType);
      const result = await api<{ items: AuditItem[] }>(`/audit-logs?${qs.toString()}`);
      logs = result.items;
    } catch (error) {
      loadError = errorMessage(error, "Audit log gagal dimuat.");
    } finally {
      loading = false;
    }
  }

  function pickEntity(event: Event) {
    entityType = (event.currentTarget as HTMLSelectElement).value;
    void loadLogs();
  }

  function pickLimit(event: Event) {
    limit = (event.currentTarget as HTMLSelectElement).value;
    void loadLogs();
  }

  function actionTone(action: string): string {
    if (/(deleted|voided|rejected|cancelled|expired|failed)/.test(action)) return "badge-red";
    if (/(created|confirmed|completed|recorded_confirmed)/.test(action)) return "badge-green";
    if (/(login|logout)/.test(action)) return "badge-muted";
    return "badge-brass";
  }

  function actionLabel(action: string): string {
    const [group, verb] = action.split(".");
    const groupText = ENTITY_LABEL[group] ?? "Sistem";
    const verbMap: Record<string, string> = {
      created: "dibuat",
      updated: "diperbarui",
      deleted: "dihapus",
      voided: "di-void",
      confirmed: "dikonfirmasi",
      rejected: "ditolak",
      recorded_confirmed: "dicatat & dikonfirmasi",
      recorded_pending: "dicatat, menunggu verifikasi",
      cancelled: "dibatalkan",
      expired: "kedaluwarsa",
      completed: "diselesaikan",
      submitted: "dikirim",
      login: "masuk",
      login_failed: "gagal masuk",
      logout: "keluar",
    };
    return verb ? `${groupText} ${verbMap[verb] ?? verb}` : action;
  }

  function shortId(value: string | null): string {
    return value ? value.slice(0, 8) : "";
  }
</script>

<div class="space-y-5">
  <!-- Referensi -->
  <section class="panel">
    <div class="panel-head">
      <div>
        <h2 class="panel-title">Data referensi</h2>
        <p class="mt-1 text-sm leading-relaxed text-muted">Master data siap pakai untuk pilihan formulir. Dikelola melalui migrasi basis data, bukan dari layar ini.</p>
      </div>
    </div>
    <div class="grid gap-4 p-5 sm:p-6 lg:grid-cols-2">
      <div class="rounded-xl border border-line bg-ivory/50 p-4">
        <p class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Metode pembayaran ({reference.paymentMethods.length})</p>
        <ul class="mt-3 flex flex-wrap gap-2">
          {#each reference.paymentMethods as method (method.id)}
            <li class="rounded-lg border border-line bg-paper px-3 py-2 text-sm">
              <span class="font-bold text-ink">{method.name}</span>
              <span class="ml-1.5 text-xs font-bold tracking-wider text-muted uppercase">{method.code}</span>
            </li>
          {/each}
        </ul>
        <p class="mt-3 text-xs leading-relaxed font-semibold text-muted">Urutan pertama menjadi pilihan awal pada formulir pencatatan pembayaran.</p>
      </div>

      <div class="rounded-xl border border-line bg-ivory/50 p-4">
        <p class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Bank ({reference.banks.length})</p>
        <ul class="mt-3 grid gap-2 sm:grid-cols-2">
          {#each reference.banks as bank (bank.id)}
            <li class="flex items-center gap-2 rounded-lg border border-line bg-paper px-3 py-2 text-sm">
              <span class="font-bold text-ink">{bank.short_name}</span>
              <span class="min-w-0 truncate text-xs font-semibold text-muted">{bank.name}</span>
            </li>
          {/each}
        </ul>
        <p class="mt-3 text-xs leading-relaxed font-semibold text-muted">Dipakai untuk rekening pembayaran lokasi dan pilihan bank pelanggan.</p>
      </div>

      <div class="rounded-xl border border-line bg-ivory/50 p-4">
        <p class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Data pelanggan</p>
        <dl class="mt-3 space-y-3 text-sm">
          <div>
            <dt class="text-xs font-bold text-muted">Gelar ({reference.degrees.length})</dt>
            <dd class="mt-1.5 flex flex-wrap gap-1.5">
              {#each reference.degrees as degree (degree.id)}
                <span class="rounded-md bg-paper px-2 py-1 text-xs font-semibold text-ink ring-1 ring-line">{degree.name}</span>
              {/each}
            </dd>
          </div>
          <div>
            <dt class="text-xs font-bold text-muted">Jenis identitas ({reference.identityTypes.length})</dt>
            <dd class="mt-1.5 flex flex-wrap gap-1.5">
              {#each reference.identityTypes as identity (identity.id)}
                <span class="rounded-md bg-paper px-2 py-1 text-xs font-semibold text-ink ring-1 ring-line">{identity.name}</span>
              {/each}
            </dd>
          </div>
          <div>
            <dt class="text-xs font-bold text-muted">Hubungan kontak darurat ({reference.relationships.length})</dt>
            <dd class="mt-1.5 flex flex-wrap gap-1.5">
              {#each reference.relationships as relationship (relationship.id)}
                <span class="rounded-md bg-paper px-2 py-1 text-xs font-semibold text-ink ring-1 ring-line">{relationship.name}</span>
              {/each}
            </dd>
          </div>
        </dl>
      </div>

      <div class="rounded-xl border border-line bg-ivory/50 p-4">
        <p class="text-[0.6875rem] font-extrabold tracking-wider text-muted uppercase">Wilayah administratif</p>
        <dl class="mt-3 grid grid-cols-3 gap-3 text-center">
          <div class="rounded-lg border border-line bg-paper px-2 py-3">
            <dt class="text-[0.6875rem] font-bold text-muted">Provinsi</dt>
            <dd class="tabular mt-1 font-display text-2xl leading-none font-semibold text-ink">{formatNumber(reference.provinces.length)}</dd>
          </div>
          <div class="rounded-lg border border-line bg-paper px-2 py-3">
            <dt class="text-[0.6875rem] font-bold text-muted">Kota/kab.</dt>
            <dd class="tabular mt-1 font-display text-2xl leading-none font-semibold text-ink">{formatNumber(reference.cities.length)}</dd>
          </div>
          <div class="rounded-lg border border-line bg-paper px-2 py-3">
            <dt class="text-[0.6875rem] font-bold text-muted">Kecamatan</dt>
            <dd class="tabular mt-1 font-display text-2xl leading-none font-semibold text-ink">{formatNumber(reference.districts.length)}</dd>
          </div>
        </dl>
        <p class="mt-3 text-xs leading-relaxed font-semibold text-muted">Dipakai pada pilihan alamat pelanggan (provinsi → kota → kecamatan) dan dapat dicari pada formulir pelanggan.</p>
      </div>
    </div>
  </section>

  <!-- Audit log -->
  <section class="panel">
    <div class="panel-head">
      <div>
        <h2 class="panel-title">Audit log</h2>
        <p class="mt-1 text-sm leading-relaxed text-muted">Jejak aktivitas penting: pembuatan dan perubahan pesanan, tagihan, pembayaran, kavling, pengguna, dan pengaturan.</p>
      </div>
      {#if canAudit}
        <div class="flex flex-wrap items-end gap-2">
          <div>
            <label class="label" for="audit-entity">Jenis objek</label>
            <select id="audit-entity" class="select min-h-10 min-w-40 text-sm" value={entityType} onchange={pickEntity} disabled={loading}>
              {#each ENTITY_OPTIONS as option (option.value)}
                <option value={option.value}>{option.label}</option>
              {/each}
            </select>
          </div>
          <div>
            <label class="label" for="audit-limit">Tampilkan</label>
            <select id="audit-limit" class="select min-h-10 text-sm" value={limit} onchange={pickLimit} disabled={loading}>
              {#each LIMITS as value (value)}
                <option value={value}>{value} terbaru</option>
              {/each}
            </select>
          </div>
          <button
            type="button"
            class="btn btn-secondary min-h-10 px-3"
            aria-label="Muat ulang audit log"
            title="Muat ulang"
            onclick={() => void loadLogs()}
            disabled={loading}
          >
            <Icon name="refresh" size={16} />
          </button>
        </div>
      {/if}
    </div>

    {#if !canAudit}
      <div class="flex items-start gap-2.5 px-5 py-5 text-sm leading-relaxed text-muted sm:px-6">
        <Icon name="lock" size={17} class="mt-0.5 shrink-0" />
        <span>Audit log hanya dapat dilihat oleh peran keuangan, owner, dan developer. Data referensi di atas dapat dilihat semua pengguna yang masuk.</span>
      </div>
    {:else}
      {#if loadError}
        <div class="mx-5 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay sm:mx-6" role="alert">
          <span>{loadError}</span>
          <button type="button" class="btn btn-quiet-danger btn-sm" onclick={() => void loadLogs()}>Coba lagi</button>
        </div>
      {/if}

      {#if logs.length === 0}
        <div class="p-5 sm:p-6">
          <EmptyState
            icon="shield"
            title="Belum ada catatan audit"
            message={entityType
              ? "Tidak ada aktivitas untuk jenis objek ini. Pilih jenis objek lain atau tampilkan semua."
              : "Aktivitas pengguna akan tercatat di sini secara otomatis saat pesanan, pembayaran, atau pengaturan dibuat dan diubah."}
          >
            {#if entityType}
              <button
                type="button"
                class="btn btn-secondary"
                onclick={() => {
                  entityType = "";
                  void loadLogs();
                }}
              >
                Tampilkan semua jenis
              </button>
            {/if}
          </EmptyState>
        </div>
      {:else}
        <div class="table-scroll {loading ? 'opacity-60 transition-opacity' : ''}">
          <table class="data responsive">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Pelaku</th>
                <th>Aktivitas</th>
                <th>Ringkasan</th>
              </tr>
            </thead>
            <tbody>
              {#each logs as log (log.id)}
                <tr>
                  <td data-label="Waktu" class="cell-block text-xs font-semibold text-muted sm:whitespace-nowrap">{formatDateTime(log.createdAt)}</td>
                  <td data-label="Pelaku"><span class="min-w-0 font-semibold text-ink">{log.actorName}</span></td>
                  <td data-label="Aktivitas">
                    <div class="min-w-0">
                      <span class="badge {actionTone(log.action)} text-left leading-snug whitespace-normal sm:whitespace-nowrap">{actionLabel(log.action)}</span>
                      <span class="mt-1 block font-mono text-[0.6875rem] font-semibold break-all text-muted">
                        {log.action}{log.entityId ? ` · ${shortId(log.entityId)}` : ""}
                      </span>
                    </div>
                  </td>
                  <td data-label="Ringkasan" class="text-sm leading-relaxed text-ink sm:max-w-md"><span class="min-w-0">{log.summary}</span></td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <p class="border-t border-line px-5 py-3 text-xs font-semibold text-muted sm:px-6">
          {logs.length} catatan terbaru ditampilkan{entityType ? ` untuk jenis ${ENTITY_LABEL[entityType] ?? entityType}` : ""}.
        </p>
      {/if}
    {/if}
  </section>
</div>

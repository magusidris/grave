<script lang="ts">
  import { goto } from "$app/navigation";
  import { api, ApiError, errorMessage } from "$lib/api";
  import CustomerFields from "$lib/components/CustomerFields.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import { customerPayload, emptyCustomerValue, validateCustomerValue, type CustomerFormValue } from "$lib/customer-form";
  import { toastSuccess } from "$lib/toast.svelte";

  let { data } = $props();

  let value = $state<CustomerFormValue>(emptyCustomerValue());
  let errors = $state<Record<string, string | undefined>>({});
  let formError = $state("");
  let saving = $state(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    formError = "";
    const clientErrors = validateCustomerValue(value);
    errors = clientErrors;
    if (Object.keys(clientErrors).length > 0) {
      formError = "Periksa kembali isian yang ditandai.";
      return;
    }
    saving = true;
    try {
      const detail = await api<{ customer: { id: string; fullName: string; code: string } }>("/customers", {
        method: "POST",
        body: customerPayload(value),
      });
      toastSuccess("Pelanggan ditambahkan", `${detail.customer.fullName} (${detail.customer.code}) tersimpan.`);
      await goto(`/app/pelanggan/${detail.customer.id}`);
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) mapped[item.path] = item.message;
        errors = mapped;
        formError = error.errors.length ? "Periksa kembali isian yang ditandai." : error.message;
      } else {
        formError = errorMessage(error);
      }
    } finally {
      saving = false;
    }
  }
</script>

<svelte:head><title>Tambah Pelanggan | Pusara</title></svelte:head>

<nav class="mb-5 flex items-center gap-1.5 text-xs font-semibold text-muted" aria-label="Breadcrumb">
  <a href="/app/pelanggan" class="link-quiet">Pelanggan</a>
  <Icon name="chevron-right" size={13} />
  <span class="text-ink">Tambah</span>
</nav>

<header>
  <p class="eyebrow">Pelanggan</p>
  <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Tambah pelanggan</h1>
  <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">Isi data pemesan. Kode pelanggan dibuat otomatis oleh sistem.</p>
</header>

<form class="mt-6 space-y-5" novalidate onsubmit={submit}>
  {#if formError}
    <div class="flex items-start gap-2.5 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay" role="alert">
      <Icon name="alert" size={18} class="mt-0.5 shrink-0" /> <span>{formError}</span>
    </div>
  {/if}

  <div class="panel panel-pad">
    <CustomerFields bind:value errors={errors} reference={data.reference} />
  </div>

  <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
    <a href="/app/pelanggan" class="btn btn-secondary">Batal</a>
    <button type="submit" class="btn btn-primary" disabled={saving}>
      {#if saving}Menyimpan…{:else}<Icon name="check" size={17} /> Simpan pelanggan{/if}
    </button>
  </div>
</form>

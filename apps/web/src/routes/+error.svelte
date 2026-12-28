<script lang="ts">
  import { page } from "$app/state";
  import Logo from "$lib/components/Logo.svelte";
  import Icon from "$lib/components/Icon.svelte";

  let status = $derived(page.status);
  let message = $derived(
    page.error?.message && page.error.message !== "Not Found" && page.error.message !== "Internal Error"
      ? page.error.message
      : status === 404
        ? "Halaman yang Anda cari tidak ditemukan atau sudah dipindahkan."
        : "Terjadi kesalahan pada aplikasi. Coba muat ulang beberapa saat lagi.",
  );
  let title = $derived(status === 404 ? "Halaman tidak ditemukan" : status === 403 ? "Akses ditolak" : "Ada yang tidak beres");
</script>

<svelte:head><title>Error {status} | Pusara</title></svelte:head>

<main class="flex min-h-dvh flex-col items-center justify-center bg-ivory px-4 py-16 text-center">
  <a href="/app" aria-label="Pusara - Dashboard" class="mb-8">
    <Logo size={44} wordmark />
  </a>
  <p class="eyebrow">Kode {status}</p>
  <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">{title}</h1>
  <p class="mt-3 max-w-md text-sm leading-relaxed text-muted">{message}</p>
  <div class="mt-7 flex flex-wrap justify-center gap-2">
    <a href="/app" class="btn btn-primary"><Icon name="home" size={18} /> Back to Dashboard</a>
    <a href="/masuk" class="btn btn-secondary"><Icon name="log-in" size={18} /> Masuk</a>
  </div>
</main>

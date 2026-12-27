<script lang="ts">
  import Icon from "$lib/components/Icon.svelte";
  import { toasts } from "$lib/toast.svelte";
</script>

<div
  class="pointer-events-none fixed inset-x-3 bottom-3 z-[100] flex flex-col items-end gap-2 sm:inset-x-auto sm:right-5 sm:bottom-5"
  aria-live="polite"
  aria-atomic="false"
>
  {#each toasts.items as toast (toast.id)}
    <div
      class="toast toast-{toast.type}"
      role={toast.type === "error" ? "alert" : "status"}
    >
      <span
        class="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full {toast.type === 'success'
          ? 'bg-forest-soft text-forest'
          : toast.type === 'error'
            ? 'bg-clay-soft text-clay'
            : 'bg-brass-soft text-brass-dark'}"
      >
        <Icon name={toast.type === "success" ? "check" : toast.type === "error" ? "alert" : "info"} size={16} strokeWidth={2.1} />
      </span>
      <div class="min-w-0 flex-1">
        <p class="font-bold text-ink">{toast.title}</p>
        {#if toast.message}
          <p class="mt-0.5 text-xs leading-relaxed text-muted">{toast.message}</p>
        {/if}
      </div>
      <button
        type="button"
        class="-mr-1 flex size-9 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-soft hover:text-ink"
        aria-label="Tutup notifikasi"
        onclick={() => toasts.dismiss(toast.id)}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  {/each}
</div>

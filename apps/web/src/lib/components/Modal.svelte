<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "$lib/components/Icon.svelte";

  let {
    open = false,
    title,
    description = "",
    size = "default",
    onclose,
    children,
    footer,
  }: {
    open?: boolean;
    title: string;
    description?: string;
    size?: "narrow" | "default" | "wide";
    onclose: () => void;
    children: Snippet;
    footer?: Snippet;
  } = $props();

  let dialog: HTMLDialogElement | undefined = $state();

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      document.body.style.overflow = "hidden";
    } else if (!open && dialog.open) {
      dialog.close();
    }
    if (!open) document.body.style.overflow = "";
  });

  $effect(() => {
    return () => {
      document.body.style.overflow = "";
    };
  });

  function handleCancel(event: Event) {
    event.preventDefault();
    onclose();
  }

  function handleClick(event: MouseEvent) {
    // Klik pada elemen <dialog> itu sendiri berarti klik di backdrop (di luar kartu).
    if (event.target === dialog) onclose();
  }
</script>

<dialog
  bind:this={dialog}
  class="modal {size === 'wide' ? 'modal-wide' : size === 'narrow' ? 'modal-narrow' : ''}"
  oncancel={handleCancel}
  onclick={handleClick}
  aria-label={title}
>
  {#if open}
    <div class="modal-card">
      <div class="modal-head">
        <div class="min-w-0">
          <h2 class="font-display text-xl font-semibold text-ink">{title}</h2>
          {#if description}
            <p class="mt-1 text-sm leading-relaxed text-muted">{description}</p>
          {/if}
        </div>
        <button
          type="button"
          class="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-soft hover:text-ink"
          aria-label="Close"
          onclick={onclose}
        >
          <Icon name="close" size={20} />
        </button>
      </div>
      <div class="modal-body">
        {@render children()}
      </div>
      {#if footer}
        <div class="modal-foot">
          {@render footer()}
        </div>
      {/if}
    </div>
  {/if}
</dialog>

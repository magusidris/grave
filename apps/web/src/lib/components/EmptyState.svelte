<script lang="ts">
  import type { Snippet } from "svelte";
  import type { IconName } from "$lib/icons";
  import Icon from "$lib/components/Icon.svelte";

  let {
    icon = "info",
    title,
    message = "",
    children,
  }: { icon?: IconName; title: string; message?: string; children?: Snippet } = $props();
</script>

<div class="flex flex-col items-center justify-center rounded-xl border border-dashed border-line bg-paper/60 px-6 py-10 text-center">
  <span class="mb-3 flex size-11 items-center justify-center rounded-full bg-soft text-muted">
    <Icon name={icon} size={20} />
  </span>
  <p class="font-display text-lg font-semibold text-ink">{title}</p>
  {#if message}
    <p class="mt-1 max-w-md text-sm leading-relaxed text-muted">{message}</p>
  {/if}
  {#if children}
    <div class="mt-4 flex flex-wrap justify-center gap-2">{@render children()}</div>
  {/if}
</div>

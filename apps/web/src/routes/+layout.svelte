<script lang="ts">
  import "../app.css";
  import { onMount } from "svelte";
  import { navigating, page } from "$app/state";
  import Toaster from "$lib/components/Toaster.svelte";
  import { applyDocumentTheme, initTheme } from "$lib/theme.svelte";

  let { children } = $props();

  // Selaraskan tema setiap route berubah: hanya `/app` (dashboard) yang boleh gelap.
  $effect(() => {
    applyDocumentTheme(page.url.pathname);
  });

  onMount(() => {
    initTheme();
  });
</script>

{#if navigating.to}
  <div class="route-progress" aria-hidden="true"></div>
{/if}

{@render children()}

<Toaster />

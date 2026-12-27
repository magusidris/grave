<script lang="ts">
  import "../app.css";
  import { onMount } from "svelte";
  import { navigating } from "$app/state";
  import Toaster from "$lib/components/Toaster.svelte";
  import { initTheme } from "$lib/theme.svelte";

  let { children } = $props();

  onMount(() => {
    initTheme();
  });
</script>

{#if navigating.to}
  <div class="route-progress" aria-hidden="true"></div>
{/if}

{@render children()}

<Toaster />

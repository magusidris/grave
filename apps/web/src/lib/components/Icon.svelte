<script lang="ts">
  import { ICONS, type IconName } from "$lib/icons";

  let {
    name,
    size = 20,
    class: className = "",
    strokeWidth = 1.8,
  }: { name: IconName; size?: number; class?: string; strokeWidth?: number } = $props();
</script>

<svg
  xmlns="http://www.w3.org/2000/svg"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={strokeWidth}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  class={className}
>
  {@html ICONS[name]}
</svg>

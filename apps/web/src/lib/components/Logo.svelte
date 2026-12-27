<script lang="ts">
  let { size = 32, wordmark = false, tone = "dark" }: { size?: number; wordmark?: boolean; tone?: "dark" | "light" } = $props();
</script>

<span class="inline-flex items-center gap-2.5">
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 40 40"
    role="img"
    aria-label="Pusara"
    class="shrink-0"
  >
    <rect width="40" height="40" rx="10" fill={tone === "light" ? "#FFFDF9" : "#1F4D3D"} />
    <rect x="7" y="7" width="11.5" height="11.5" rx="2.5" fill={tone === "light" ? "#1F4D3D" : "#FFFDF9"} />
    <rect x="21.5" y="7" width="11.5" height="11.5" rx="2.5" fill={tone === "light" ? "#1F4D3D" : "#FFFDF9"} opacity="0.62" />
    <rect x="7" y="21.5" width="11.5" height="11.5" rx="2.5" fill={tone === "light" ? "#1F4D3D" : "#FFFDF9"} opacity="0.62" />
    <rect x="21.5" y="21.5" width="11.5" height="11.5" rx="2.5" fill="#C98A4B" />
  </svg>
  {#if wordmark}
    <span class="font-display text-[1.35rem] leading-none font-semibold tracking-tight {tone === 'light' ? 'text-paper' : 'text-ink'}">
      Pusara
    </span>
  {/if}
</span>

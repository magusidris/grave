<script lang="ts">
  import { LABELS, TONES } from "$lib/format";

  let {
    kind,
    value,
    label,
    plain = false,
  }: { kind: "plot" | "plotDisplay" | "order" | "invoice" | "payment" | "request" | "role"; value: string; label?: string; plain?: boolean } = $props();

  let text = $derived(label ?? LABELS[kind]?.[value] ?? value);
  let tone = $derived(TONES[kind]?.[value] ?? "muted");
</script>

<span class="badge badge-{tone} {plain || kind === 'role' ? 'badge-plain' : ''}">{text}</span>

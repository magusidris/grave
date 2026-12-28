<script lang="ts">
  import Icon from "$lib/components/Icon.svelte";
  import SettingsAudit from "$lib/components/settings/SettingsAudit.svelte";
  import SettingsClusters from "$lib/components/settings/SettingsClusters.svelte";
  import SettingsSite from "$lib/components/settings/SettingsSite.svelte";
  import SettingsUsers from "$lib/components/settings/SettingsUsers.svelte";
  import { canAdmin, canFinance, canOperate, roleLabel } from "$lib/format";
  import type { IconName } from "$lib/icons";

  let { data } = $props();

  const user = data.user;

  type TabKey = "lokasi" | "wilayah" | "pengguna" | "referensi";
  interface TabItem {
    key: TabKey;
    label: string;
    shortLabel: string;
    icon: IconName;
  }

  let canEdit = $derived(canAdmin(user.role));
  let canEditRegion = $derived(canOperate(user.role));
  let canAudit = $derived(canFinance(user.role));

  let tabs = $derived.by(() => {
    const list: TabItem[] = [
      { key: "lokasi", label: "Lokasi & rekening", shortLabel: "Lokasi", icon: "building" },
      { key: "wilayah", label: "Klaster & blok", shortLabel: "Wilayah", icon: "layers" },
    ];
    if (canEdit) list.push({ key: "pengguna", label: "Pengguna", shortLabel: "Pengguna", icon: "users" });
    list.push({
      key: "referensi",
      label: canAudit ? "Referensi & audit" : "Data referensi",
      shortLabel: canAudit ? "Referensi & audit" : "Referensi",
      icon: "shield",
    });
    return list;
  });

  let selected = $state<TabKey>((["lokasi", "wilayah", "pengguna", "referensi"] as const).includes(data.tab as TabKey) ? (data.tab as TabKey) : "lokasi");
  let active = $derived(tabs.some((item) => item.key === selected) ? selected : "lokasi");

  function pickTab(next: TabKey) {
    if (next === active) return;
    selected = next;
    history.replaceState(history.state, "", next === "lokasi" ? "/app/pengaturan" : `/app/pengaturan?tab=${next}`);
  }
</script>

<svelte:head><title>Pengaturan | Pusara</title></svelte:head>

<header>
  <p class="eyebrow">Sistem</p>
  <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Pengaturan</h1>
  <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
    Profil lokasi, rekening pembayaran, struktur klaster dan blok, akun pengguna, serta data referensi dan audit log.
  </p>
</header>

{#if !canEdit}
  <div class="mt-5 flex items-start gap-2.5 rounded-xl border border-line bg-paper px-4 py-3.5 text-sm leading-relaxed text-muted">
    <Icon name="lock" size={17} class="mt-0.5 shrink-0" />
    <span>
      {#if canEditRegion}
        Anda masuk sebagai <strong class="font-bold text-ink">{roleLabel(user.role)}</strong>. Anda dapat mengelola klaster dan blok; profil lokasi, rekening, dan pengguna hanya dapat diubah owner atau developer.
      {:else}
        Anda masuk sebagai <strong class="font-bold text-ink">{roleLabel(user.role)}</strong>. Pengaturan hanya dapat dilihat; perubahan profil lokasi, rekening, wilayah, dan pengguna memerlukan peran owner, developer, atau manajer.
      {/if}
    </span>
  </div>
{/if}

<nav class="mt-6 flex flex-wrap gap-1.5 rounded-xl border border-line bg-paper p-1.5" aria-label="Bagian pengaturan">
  {#each tabs as item (item.key)}
    <button
      type="button"
      class="inline-flex min-h-10 items-center gap-2 rounded-lg px-3.5 text-sm font-bold transition {active === item.key ? 'bg-forest text-paper' : 'text-muted hover:bg-ivory hover:text-ink'}"
      aria-current={active === item.key ? "page" : undefined}
      onclick={() => pickTab(item.key)}
    >
      <Icon name={item.icon} size={17} />
      <span class="hidden sm:inline">{item.label}</span>
      <span class="sm:hidden">{item.shortLabel}</span>
    </button>
  {/each}
</nav>

<div class="mt-5">
  {#if active === "lokasi"}
    <SettingsSite site={data.site.site} banks={data.site.banks} reference={data.reference} canEdit={canEdit} />
  {:else if active === "wilayah"}
    <SettingsClusters clusters={data.clusters} canEdit={canEditRegion} />
  {:else if active === "pengguna" && canEdit}
    <SettingsUsers users={data.users} currentUser={{ id: user.id, role: user.role }} />
  {:else}
    <SettingsAudit reference={data.reference} audit={data.audit} canAudit={canAudit} />
  {/if}
</div>

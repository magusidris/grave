<script lang="ts">
  import { onMount, tick } from "svelte";
  import { page } from "$app/state";
  import { api, errorMessage } from "$lib/api";
  import Icon from "$lib/components/Icon.svelte";
  import Logo from "$lib/components/Logo.svelte";
  import { roleLabel } from "$lib/format";
  import { toastError } from "$lib/toast.svelte";
  import type { IconName } from "$lib/icons";

  let { data, children } = $props();

  interface NavItem {
    href: string;
    label: string;
    icon: IconName;
    exact?: boolean;
  }
  interface NavGroup {
    title: string;
    items: NavItem[];
  }

  const SIDEBAR_STORAGE_KEY = "psr-sidebar-collapsed";

  const navGroups: NavGroup[] = [
    { title: "Ringkasan", items: [{ href: "/app", label: "Dashboard", icon: "dashboard", exact: true }] },
    {
      title: "Operasional",
      items: [
        { href: "/app/kavling", label: "Kavling", icon: "map" },
        { href: "/app/tipe-kavling", label: "Tipe Kavling", icon: "layers" },
        { href: "/app/pelanggan", label: "Pelanggan", icon: "users" },
        { href: "/app/pemesanan", label: "Pemesanan", icon: "orders" },
      ],
    },
    {
      title: "Keuangan",
      items: [
        { href: "/app/tagihan", label: "Tagihan", icon: "invoice" },
        { href: "/app/laporan", label: "Laporan", icon: "report" },
      ],
    },
    { title: "Sistem", items: [{ href: "/app/pengaturan", label: "Pengaturan", icon: "settings" }] },
  ];

  const SEGMENT_LABELS: Record<string, string> = {
    kavling: "Kavling",
    "tipe-kavling": "Tipe Kavling",
    pelanggan: "Pelanggan",
    pemesanan: "Pemesanan",
    tagihan: "Tagihan",
    laporan: "Laporan",
    pengaturan: "Pengaturan",
    settings: "Settings",
    baru: "Baru",
  };

  let pathname = $derived(page.url.pathname);
  let user = $derived(data.user);
  let site = $derived(data.site);

  function isActive(item: NavItem): boolean {
    if (item.exact) return pathname === item.href;
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  }

  let initials = $derived(
    user.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join(""),
  );

  let crumbs = $derived.by(() => {
    const list: { label: string; href: string }[] = [{ label: "Dashboard", href: "/app" }];
    const segments = pathname.split("/").filter(Boolean);
    if (segments[0] !== "app") return list;
    let href = "/app";
    for (const segment of segments.slice(1)) {
      href += `/${segment}`;
      const isId = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(segment);
      const label = isId
        ? "Detail"
        : (SEGMENT_LABELS[segment] ?? segment.charAt(0).toUpperCase() + segment.slice(1));
      list.push({ label, href });
    }
    return list;
  });

  let collapsed = $state(false);
  let drawerOpen = $state(false);
  let userMenuOpen = $state(false);
  let loggingOut = $state(false);
  let drawerCloseButton: HTMLButtonElement | undefined = $state();
  let userMenuRoot: HTMLDivElement | undefined = $state();

  onMount(() => {
    try {
      collapsed = window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
    } catch {
      collapsed = false;
    }
  });

  function toggleSidebar() {
    collapsed = !collapsed;
    userMenuOpen = false;
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "1" : "0");
    } catch {
      // Abaikan; state sesi tetap berlaku.
    }
  }

  async function openDrawer() {
    drawerOpen = true;
    userMenuOpen = false;
    await tick();
    drawerCloseButton?.focus();
  }

  function closeDrawer() {
    drawerOpen = false;
    userMenuOpen = false;
  }

  function toggleUserMenu() {
    userMenuOpen = !userMenuOpen;
  }

  $effect(() => {
    if (!drawerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  });

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (drawerOpen) closeDrawer();
    else if (userMenuOpen) userMenuOpen = false;
  }

  function onWindowClick(event: MouseEvent) {
    if (!userMenuOpen) return;
    if (userMenuRoot && !userMenuRoot.contains(event.target as Node)) userMenuOpen = false;
  }

  async function logout() {
    if (loggingOut) return;
    loggingOut = true;
    try {
      await api("/auth/logout", { method: "POST" });
      window.location.assign("/masuk");
    } catch (error) {
      loggingOut = false;
      toastError("Gagal keluar", errorMessage(error));
    }
  }
</script>

{#snippet sidebar(compact: boolean, mobile: boolean)}
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex items-center {compact ? 'justify-center' : 'justify-between'} gap-2 px-4 pt-5 pb-4">
      <a href="/app" class="rounded-lg" aria-label="Pusara - Dashboard" onclick={() => mobile && closeDrawer()}>
        <Logo size={34} wordmark={!compact} />
      </a>
      {#if mobile}
        <button
          bind:this={drawerCloseButton}
          type="button"
          class="flex size-11 items-center justify-center rounded-lg text-muted transition hover:bg-soft hover:text-ink"
          aria-label="Close navigation"
          onclick={closeDrawer}
        >
          <Icon name="close" size={20} />
        </button>
      {/if}
    </div>

    {#if !compact}
      <div class="mx-4 mb-3 rounded-lg border border-line bg-ivory/70 px-3 py-2">
        <p class="truncate text-xs font-bold text-ink">{site.name}</p>
        <p class="truncate text-[0.6875rem] font-semibold text-muted">Site code {site.code} · {site.timezone}</p>
      </div>
    {:else}
      <div
        class="mx-auto mb-3 flex size-9 items-center justify-center rounded-lg border border-line bg-ivory/70 font-display text-[0.6875rem] font-bold text-muted"
        data-tooltip={site.name}
      >
        {site.code}
      </div>
    {/if}

    <nav class="flex-1 space-y-5 overflow-y-auto px-3 pb-4" aria-label="Workspace navigation">
      {#each navGroups as group (group.title)}
        <div>
          {#if !compact}
            <p class="mb-1.5 px-3 text-[0.6875rem] font-extrabold tracking-[0.14em] text-muted uppercase">{group.title}</p>
          {/if}
          <ul class="space-y-0.5">
            {#each group.items as item (item.href)}
              <li>
                <a
                  href={item.href}
                  class="nav-item {compact ? 'justify-center px-0' : ''}"
                  aria-current={isActive(item) ? "page" : undefined}
                  aria-label={compact ? item.label : undefined}
                  data-tooltip={compact ? item.label : undefined}
                  onclick={() => mobile && closeDrawer()}
                >
                  <Icon name={item.icon} size={19} />
                  {#if !compact}<span>{item.label}</span>{/if}
                </a>
              </li>
            {/each}
          </ul>
        </div>
      {/each}
    </nav>

    <div class="relative border-t border-line p-3" bind:this={userMenuRoot}>
      {#if userMenuOpen}
        <div
          class="dropdown-menu absolute bottom-[calc(100%+0.25rem)] {compact ? 'left-2' : 'inset-x-3'} z-50 w-64 rounded-xl border border-line bg-paper p-1.5 shadow-[var(--shadow-float)]"
          role="menu"
          aria-label="User menu"
        >
          <div class="flex items-center gap-3 px-2.5 py-2.5">
            <span class="flex size-10 shrink-0 items-center justify-center rounded-full bg-forest-soft font-display text-sm font-semibold text-forest">
              {initials}
            </span>
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-bold text-ink">{user.name}</p>
              <p class="truncate text-xs font-semibold text-muted">{user.email}</p>
              <p class="mt-0.5 text-[0.6875rem] font-bold text-brass">{roleLabel(user.role)}</p>
            </div>
          </div>
          <div class="my-1 border-t border-line"></div>
          <a
            href="/app/settings"
            role="menuitem"
            class="flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 text-sm font-bold text-ink transition hover:bg-ivory"
            onclick={() => {
              userMenuOpen = false;
              if (mobile) closeDrawer();
            }}
          >
            <Icon name="settings" size={17} /> Settings
          </a>
          <button
            type="button"
            role="menuitem"
            class="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-bold text-clay transition hover:bg-clay-soft disabled:opacity-60"
            onclick={logout}
            disabled={loggingOut}
          >
            <Icon name="logout" size={17} /> {loggingOut ? "Logging out..." : "Log out"}
          </button>
        </div>
      {/if}
      <button
        type="button"
        class="flex min-h-12 w-full items-center {compact ? 'justify-center' : 'gap-3'} rounded-lg px-1.5 py-1.5 text-left transition hover:bg-ivory"
        aria-haspopup="menu"
        aria-expanded={userMenuOpen}
        aria-label={compact ? `User menu: ${user.name}` : undefined}
        data-tooltip={compact ? user.name : undefined}
        onclick={toggleUserMenu}
      >
        <span class="flex size-10 shrink-0 items-center justify-center rounded-full bg-forest-soft font-display text-sm font-semibold text-forest">
          {initials}
        </span>
        {#if !compact}
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-bold text-ink">{user.name}</span>
            <span class="block truncate text-xs font-semibold text-muted">{roleLabel(user.role)}</span>
          </span>
          <Icon name={userMenuOpen ? "chevron-down" : "chevron-up"} size={16} class="shrink-0 text-muted" />
        {/if}
      </button>
    </div>
  </div>
{/snippet}

<svelte:window onkeydown={onKeydown} onclick={onWindowClick} />

<a
  href="#main-content"
  class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[90] focus:rounded-lg focus:bg-forest focus:px-4 focus:py-2.5 focus:text-sm focus:font-bold focus:text-on-forest"
>
  Skip to main content
</a>

<!-- Desktop sidebar -->
<aside
  id="app-sidebar"
  class="sidebar-shell fixed inset-y-0 left-0 z-30 hidden border-r border-line bg-paper lg:block {collapsed ? 'w-[76px]' : 'w-64'}"
  aria-label="Sidebar"
>
  {@render sidebar(collapsed, false)}
</aside>

<div class="app-shell min-h-dvh {collapsed ? 'lg:pl-[76px]' : 'lg:pl-64'}">
  <!-- Topbar: sidebar toggle di dekat breadcrumb -->
  <header class="sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-line bg-paper/90 px-3 backdrop-blur sm:gap-3 sm:px-6">
    <button
      type="button"
      class="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-soft hover:text-ink lg:hidden"
      aria-label={drawerOpen ? "Close navigation" : "Open navigation"}
      aria-expanded={drawerOpen}
      aria-controls="app-drawer"
      onclick={openDrawer}
    >
      <Icon name="menu" size={20} />
    </button>
    <button
      type="button"
      class="hidden size-10 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-soft hover:text-ink lg:flex"
      aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      aria-expanded={!collapsed}
      aria-controls="app-sidebar"
      title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      onclick={toggleSidebar}
    >
      <Icon name={collapsed ? "sidebar-expand" : "sidebar-collapse"} size={20} />
    </button>

    <nav aria-label="Breadcrumb" class="min-w-0 flex-1">
      <ol class="flex items-center gap-1.5 text-sm">
        {#each crumbs as crumb, index (crumb.href)}
          <li class="flex min-w-0 items-center gap-1.5">
            {#if index > 0}<Icon name="chevron-right" size={14} class="shrink-0 text-muted" />{/if}
            {#if index === crumbs.length - 1}
              <span class="truncate font-bold text-ink" aria-current="page">{crumb.label}</span>
            {:else}
              <a href={crumb.href} class="truncate font-semibold text-muted transition hover:text-forest">{crumb.label}</a>
            {/if}
          </li>
        {/each}
      </ol>
    </nav>

    <span
      class="hidden shrink-0 items-center gap-1.5 rounded-full border border-line bg-ivory/70 px-3 py-1.5 text-xs font-bold text-muted sm:inline-flex"
      title="Active site"
    >
      <Icon name="building" size={14} /> {site.code}
    </span>
  </header>

  <main id="main-content" class="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
    {#key pathname}
      <div class="page-enter">{@render children()}</div>
    {/key}
  </main>
</div>

<!-- Mobile navigation drawer -->
{#if drawerOpen}
  <div id="app-drawer" class="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation drawer">
    <button
      type="button"
      class="absolute inset-0 h-full w-full cursor-default bg-[rgb(10_20_15/0.6)] backdrop-blur-[2px]"
      aria-label="Close navigation"
      tabindex="-1"
      onclick={closeDrawer}
    ></button>
    <div class="absolute inset-y-0 left-0 w-[min(86vw,19rem)] border-r border-line bg-paper shadow-[var(--shadow-float)]">
      {@render sidebar(false, true)}
    </div>
  </div>
{/if}

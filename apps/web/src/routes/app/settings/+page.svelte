<script lang="ts">
  import { invalidateAll } from "$app/navigation";
  import { page } from "$app/state";
  import { api, ApiError, errorMessage } from "$lib/api";
  import Icon from "$lib/components/Icon.svelte";
  import Modal from "$lib/components/Modal.svelte";
  import { formatDate, formatDateTime, roleLabel } from "$lib/format";
  import type { IconName } from "$lib/icons";
  import { setThemePreference, theme, type ThemePreference } from "$lib/theme.svelte";
  import { toastError, toastSuccess } from "$lib/toast.svelte";

  let { data } = $props();

  type TabKey = "profile" | "password" | "two-factor" | "appearance";
  interface TabItem {
    key: TabKey;
    label: string;
    icon: IconName;
  }

  const TABS: TabItem[] = [
    { key: "profile", label: "Profile", icon: "user" },
    { key: "password", label: "Password", icon: "lock" },
    { key: "two-factor", label: "Two-Factor Auth", icon: "shield" },
    { key: "appearance", label: "Appearance", icon: "sun" },
  ];

  const THEME_OPTIONS: { key: ThemePreference; label: string; description: string; icon: IconName }[] = [
    { key: "light", label: "Light", description: "Tampilan terang gading untuk ruang kerja sepanjang hari.", icon: "sun" },
    { key: "dark", label: "Dark", description: "Tampilan gelap untuk mengurangi silau di malam hari.", icon: "moon" },
    { key: "system", label: "System", description: "Mengikuti pengaturan tema perangkat Anda.", icon: "monitor" },
  ];

  function resolveInitialTab(): TabKey {
    const requested = page.url.searchParams.get("tab");
    return TABS.some((item) => item.key === requested) ? (requested as TabKey) : "profile";
  }

  let active = $state<TabKey>(resolveInitialTab());

  function pickTab(next: TabKey) {
    if (next === active) return;
    active = next;
    history.replaceState(history.state, "", next === "profile" ? "/app/settings" : `/app/settings?tab=${next}`);
  }

  // ---------- Profile ----------
  let profile = $state({ ...data.profile });
  let profileForm = $state({ name: data.profile.name, email: data.profile.email });
  let profileErrors = $state<Record<string, string | undefined>>({});
  let savingProfile = $state(false);

  async function saveProfile(event: SubmitEvent) {
    event.preventDefault();
    if (savingProfile) return;
    profileErrors = {};
    const errors: Record<string, string | undefined> = {};
    if (profileForm.name.trim().length < 2) errors.name = "Nama minimal 2 karakter.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profileForm.email.trim())) errors.email = "Email tidak valid.";
    profileErrors = errors;
    if (Object.keys(errors).length > 0) return;

    savingProfile = true;
    try {
      const result = await api<{ profile: typeof profile }>("/auth/profile", {
        method: "PATCH",
        body: { name: profileForm.name.trim(), email: profileForm.email.trim() },
      });
      profile = result.profile;
      profileForm = { name: result.profile.name, email: result.profile.email };
      toastSuccess("Profile updated", "Perubahan profil akun telah disimpan.");
      await invalidateAll();
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) mapped[item.path] = item.message;
        profileErrors = mapped;
        if (error.errors.length === 0) toastError("Gagal memperbarui profil", error.message);
      } else {
        toastError("Gagal memperbarui profil", errorMessage(error));
      }
    } finally {
      savingProfile = false;
    }
  }

  // ---------- Password ----------
  let passwordForm = $state({ currentPassword: "", newPassword: "", confirmPassword: "" });
  let passwordErrors = $state<Record<string, string | undefined>>({});
  let savingPassword = $state(false);
  let showPasswords = $state(false);

  async function savePassword(event: SubmitEvent) {
    event.preventDefault();
    if (savingPassword) return;
    const errors: Record<string, string | undefined> = {};
    if (!passwordForm.currentPassword) errors.currentPassword = "Kata sandi saat ini wajib diisi.";
    if (passwordForm.newPassword.length < 8) errors.newPassword = "Kata sandi baru minimal 8 karakter.";
    if (passwordForm.newPassword !== passwordForm.confirmPassword) errors.confirmPassword = "Konfirmasi kata sandi baru tidak cocok.";
    passwordErrors = errors;
    if (Object.keys(errors).length > 0) return;

    savingPassword = true;
    try {
      await api("/auth/password", { method: "POST", body: passwordForm });
      passwordForm = { currentPassword: "", newPassword: "", confirmPassword: "" };
      toastSuccess("Kata sandi diperbarui", "Sesi di perangkat lain telah dikeluarkan.");
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) mapped[item.path] = item.message;
        passwordErrors = mapped;
        if (error.errors.length === 0) toastError("Gagal mengganti kata sandi", error.message);
      } else {
        toastError("Gagal mengganti kata sandi", errorMessage(error));
      }
    } finally {
      savingPassword = false;
    }
  }

  // ---------- Two-Factor Auth ----------
  type ConfirmKind = "enable" | "regenerate" | "disable";

  let twoFactor = $state({
    enabled: data.twoFactor.enabled,
    enabledAt: data.twoFactor.enabledAt,
    recoveryCodesRemaining: data.twoFactor.recoveryCodesRemaining,
  });
  let confirmModal = $state<ConfirmKind | null>(null);
  let confirmPassword = $state("");
  let confirmErrors = $state<Record<string, string | undefined>>({});
  let confirmBusy = $state(false);

  let enableOpen = $state(false);
  let setup = $state<{ secret: string; otpauthUrl: string; qrSvg: string; account: string } | null>(null);
  let verifyCode = $state("");
  let verifyError = $state("");
  let enabling = $state(false);

  let recoveryCodes = $state<string[] | null>(null);
  let recoveryVisible = $state(false);
  let loadingCodes = $state(false);

  let confirmTitle = $derived(
    confirmModal === "enable"
      ? "Enable 2FA"
      : confirmModal === "regenerate"
        ? "Regenerate Codes"
        : "Disable 2FA",
  );
  let confirmDescription = $derived(
    confirmModal === "enable"
      ? "Konfirmasi kata sandi akun Anda untuk melanjutkan pengaturan two-factor authentication."
      : confirmModal === "regenerate"
        ? "Kode lama akan langsung tidak berlaku. Konfirmasi kata sandi untuk membuat 8 recovery code baru."
        : "Setelah dinonaktifkan, masuk ke workspace hanya memerlukan kata sandi. Konfirmasi kata sandi untuk melanjutkan.",
  );
  let confirmLabel = $derived(
    confirmModal === "enable" ? "Continue" : confirmModal === "regenerate" ? "Regenerate Codes" : "Disable 2FA",
  );

  function openConfirm(kind: ConfirmKind) {
    confirmModal = kind;
    confirmPassword = "";
    confirmErrors = {};
  }

  function closeConfirm() {
    if (confirmBusy) return;
    confirmModal = null;
    confirmPassword = "";
    confirmErrors = {};
  }

  async function submitConfirm() {
    if (!confirmModal || confirmBusy) return;
    if (!confirmPassword) {
      confirmErrors = { password: "Kata sandi wajib diisi." };
      return;
    }
    confirmErrors = {};
    confirmBusy = true;
    const kind = confirmModal;
    try {
      if (kind === "enable") {
        const result = await api<{ secret: string; otpauthUrl: string; qrSvg: string; account: string }>(
          "/auth/2fa/setup",
          { method: "POST", body: { password: confirmPassword } },
        );
        setup = result;
        verifyCode = "";
        verifyError = "";
        confirmModal = null;
        confirmPassword = "";
        enableOpen = true;
      } else if (kind === "regenerate") {
        const result = await api<{ recoveryCodes: string[] }>("/auth/2fa/recovery-codes/regenerate", {
          method: "POST",
          body: { password: confirmPassword },
        });
        recoveryCodes = result.recoveryCodes;
        recoveryVisible = true;
        twoFactor.recoveryCodesRemaining = result.recoveryCodes.length;
        confirmModal = null;
        confirmPassword = "";
        toastSuccess("Recovery codes dibuat ulang", "Simpan 8 kode baru di tempat aman.");
      } else {
        await api("/auth/2fa/disable", { method: "POST", body: { password: confirmPassword } });
        twoFactor = { enabled: false, enabledAt: null, recoveryCodesRemaining: 0 };
        recoveryCodes = null;
        recoveryVisible = false;
        confirmModal = null;
        confirmPassword = "";
        toastSuccess("Two-factor authentication dinonaktifkan", "Akun kembali memakai kata sandi saja.");
        await invalidateAll();
      }
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) mapped[item.path] = item.message;
        confirmErrors = { ...mapped, form: error.errors.length ? undefined : error.message };
      } else {
        confirmErrors = { form: errorMessage(error) };
      }
    } finally {
      confirmBusy = false;
    }
  }

  function closeEnableModal() {
    if (enabling) return;
    enableOpen = false;
    setup = null;
    verifyCode = "";
    verifyError = "";
  }

  async function addRecoveryCodeToSetup() {
    if (!setup || enabling) return;
    if (!/^\d{6}$/.test(verifyCode.trim())) {
      verifyError = "Kode verifikasi harus 6 digit angka.";
      return;
    }
    verifyError = "";
    enabling = true;
    try {
      const result = await api<{ enabled: boolean; enabledAt: string; recoveryCodes: string[] }>("/auth/2fa/enable", {
        method: "POST",
        body: { code: verifyCode.trim() },
      });
      twoFactor = { enabled: true, enabledAt: result.enabledAt, recoveryCodesRemaining: result.recoveryCodes.length };
      recoveryCodes = result.recoveryCodes;
      recoveryVisible = true;
      enableOpen = false;
      setup = null;
      verifyCode = "";
      toastSuccess("Two-factor authentication aktif", "Simpan recovery codes di tempat aman.");
      await invalidateAll();
    } catch (error) {
      if (error instanceof ApiError) {
        verifyError = error.field("code") ?? error.message;
      } else {
        verifyError = errorMessage(error);
      }
    } finally {
      enabling = false;
    }
  }

  async function copySetupKey() {
    if (!setup) return;
    try {
      await navigator.clipboard.writeText(setup.secret);
      toastSuccess("Setup key disalin", "Tempelkan di aplikasi authenticator bila memilih input manual.");
    } catch {
      toastError("Gagal menyalin setup key", "Pilih teks setup key lalu salin secara manual.");
    }
  }

  async function toggleRecoveryCodes() {
    if (recoveryVisible) {
      recoveryVisible = false;
      return;
    }
    if (recoveryCodes === null) {
      loadingCodes = true;
      try {
        const result = await api<{ codes: string[]; remaining: number }>("/auth/2fa/recovery-codes");
        recoveryCodes = result.codes;
        twoFactor.recoveryCodesRemaining = result.remaining;
      } catch (error) {
        toastError("Gagal memuat recovery codes", errorMessage(error));
        loadingCodes = false;
        return;
      }
      loadingCodes = false;
    }
    recoveryVisible = true;
  }

  async function copyRecoveryCodes() {
    if (!recoveryCodes || recoveryCodes.length === 0) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      toastSuccess("Recovery codes disalin", "Simpan di tempat yang aman dan tidak dibagikan.");
    } catch {
      toastError("Gagal menyalin recovery codes", "Salin kode satu per satu secara manual.");
    }
  }
</script>

<svelte:head><title>Settings | Pusara</title></svelte:head>

<header>
  <p class="eyebrow">Akun</p>
  <h1 class="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Settings</h1>
  <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
    Kelola profil pribadi, kata sandi, verifikasi dua langkah, dan tampilan workspace pada perangkat ini.
  </p>
</header>

<div class="mt-6 flex flex-wrap gap-1.5 rounded-xl border border-line bg-paper p-1.5" role="tablist" aria-label="Settings tabs">
  {#each TABS as tab (tab.key)}
    <button
      type="button"
      role="tab"
      id="settings-tab-{tab.key}"
      class="settings-tab"
      aria-selected={active === tab.key}
      aria-controls="settings-panel-{tab.key}"
      onclick={() => pickTab(tab.key)}
    >
      <Icon name={tab.icon} size={17} />
      {tab.label}
    </button>
  {/each}
</div>

<div class="mt-5">
  {#if active === "profile"}
    <section id="settings-panel-profile" role="tabpanel" aria-labelledby="settings-tab-profile" class="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
      <form class="panel panel-pad" novalidate onsubmit={saveProfile}>
        <h2 class="panel-title">Profile</h2>
        <p class="mt-1 text-sm leading-relaxed text-muted">Nama dan email yang tampil pada workspace serta jejak audit.</p>
        <div class="mt-5 space-y-4">
          <div>
            <label class="label" for="profile-name">Nama</label>
            <input
              id="profile-name"
              class="input {profileErrors.name ? 'input-invalid' : ''}"
              type="text"
              autocomplete="name"
              bind:value={profileForm.name}
              disabled={savingProfile}
            />
            {#if profileErrors.name}<p class="field-error">{profileErrors.name}</p>{/if}
          </div>
          <div>
            <label class="label" for="profile-email">Email</label>
            <input
              id="profile-email"
              class="input {profileErrors.email ? 'input-invalid' : ''}"
              type="email"
              inputmode="email"
              autocomplete="email"
              bind:value={profileForm.email}
              disabled={savingProfile}
            />
            {#if profileErrors.email}<p class="field-error">{profileErrors.email}</p>{/if}
          </div>
        </div>
        <div class="mt-5 flex justify-end">
          <button type="submit" class="btn btn-primary" disabled={savingProfile}>
            {#if savingProfile}Menyimpan...{:else}<Icon name="check" size={17} /> Save Profile{/if}
          </button>
        </div>
      </form>

      <aside class="panel panel-pad h-fit">
        <div class="flex items-center gap-3">
          <span class="flex size-12 shrink-0 items-center justify-center rounded-full bg-forest-soft font-display text-base font-semibold text-forest">
            {profile.name
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((part: string) => part[0]?.toUpperCase() ?? "")
              .join("")}
          </span>
          <div class="min-w-0">
            <p class="truncate font-bold text-ink">{profile.name}</p>
            <p class="truncate text-xs font-semibold text-muted">{profile.email}</p>
          </div>
        </div>
        <dl class="mt-5 space-y-3 border-t border-line pt-4 text-sm">
          <div class="flex items-center justify-between gap-3">
            <dt class="text-muted">Peran</dt>
            <dd class="font-bold text-ink">{roleLabel(profile.role)}</dd>
          </div>
          <div class="flex items-center justify-between gap-3">
            <dt class="text-muted">Terdaftar</dt>
            <dd class="font-semibold text-ink">{formatDate(profile.createdAt)}</dd>
          </div>
          <div class="flex items-center justify-between gap-3">
            <dt class="text-muted">Masuk terakhir</dt>
            <dd class="font-semibold text-ink">{profile.lastLoginAt ? formatDateTime(profile.lastLoginAt) : "Belum pernah"}</dd>
          </div>
          <div class="flex items-center justify-between gap-3">
            <dt class="text-muted">Two-Factor Auth</dt>
            <dd>
              <span class="badge {twoFactor.enabled ? 'badge-green' : 'badge-muted'}">{twoFactor.enabled ? "Enabled" : "Disabled"}</span>
            </dd>
          </div>
        </dl>
      </aside>
    </section>
  {:else if active === "password"}
    <section id="settings-panel-password" role="tabpanel" aria-labelledby="settings-tab-password" class="panel panel-pad max-w-2xl">
      <h2 class="panel-title">Password</h2>
      <p class="mt-1 text-sm leading-relaxed text-muted">
        Gunakan minimal 8 karakter. Setelah kata sandi diganti, semua sesi di perangkat lain langsung dikeluarkan.
      </p>
      <form class="mt-5 space-y-4" novalidate onsubmit={savePassword}>
        <div>
          <label class="label" for="password-current">Kata sandi saat ini</label>
          <input
            id="password-current"
            class="input {passwordErrors.currentPassword ? 'input-invalid' : ''}"
            type={showPasswords ? "text" : "password"}
            autocomplete="current-password"
            bind:value={passwordForm.currentPassword}
            disabled={savingPassword}
          />
          {#if passwordErrors.currentPassword}<p class="field-error">{passwordErrors.currentPassword}</p>{/if}
        </div>
        <div>
          <label class="label" for="password-new">Kata sandi baru</label>
          <input
            id="password-new"
            class="input {passwordErrors.newPassword ? 'input-invalid' : ''}"
            type={showPasswords ? "text" : "password"}
            autocomplete="new-password"
            bind:value={passwordForm.newPassword}
            disabled={savingPassword}
          />
          {#if passwordErrors.newPassword}<p class="field-error">{passwordErrors.newPassword}</p>{/if}
        </div>
        <div>
          <label class="label" for="password-confirm">Konfirmasi kata sandi baru</label>
          <input
            id="password-confirm"
            class="input {passwordErrors.confirmPassword ? 'input-invalid' : ''}"
            type={showPasswords ? "text" : "password"}
            autocomplete="new-password"
            bind:value={passwordForm.confirmPassword}
            disabled={savingPassword}
          />
          {#if passwordErrors.confirmPassword}<p class="field-error">{passwordErrors.confirmPassword}</p>{/if}
        </div>
        <label class="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-muted">
          <input type="checkbox" class="checkbox" bind:checked={showPasswords} disabled={savingPassword} />
          Tampilkan kata sandi
        </label>
        <div class="flex justify-end border-t border-line pt-4">
          <button type="submit" class="btn btn-primary" disabled={savingPassword}>
            {#if savingPassword}Menyimpan...{:else}<Icon name="lock" size={17} /> Update Password{/if}
          </button>
        </div>
      </form>
    </section>
  {:else if active === "two-factor"}
    <section id="settings-panel-two-factor" role="tabpanel" aria-labelledby="settings-tab-two-factor" class="grid gap-5">
      <div class="panel panel-pad">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="flex min-w-0 items-start gap-3">
            <span class="flex size-11 shrink-0 items-center justify-center rounded-lg {twoFactor.enabled ? 'bg-forest-soft text-forest' : 'bg-soft text-muted'}">
              <Icon name="shield" size={22} />
            </span>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="panel-title">Two-Factor Auth</h2>
                <span class="badge {twoFactor.enabled ? 'badge-green' : 'badge-muted'}">{twoFactor.enabled ? "Enabled" : "Disabled"}</span>
              </div>
              <p class="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
                Minta kode 6 digit dari aplikasi authenticator setiap kali masuk, sebagai lapisan kedua setelah kata sandi.
              </p>
              {#if twoFactor.enabled && twoFactor.enabledAt}
                <p class="mt-2 text-xs font-semibold text-muted">Aktif sejak {formatDateTime(twoFactor.enabledAt)}</p>
              {/if}
            </div>
          </div>
          {#if !twoFactor.enabled}
            <button type="button" class="btn btn-primary" onclick={() => openConfirm("enable")}>
              <Icon name="shield" size={17} /> Enable 2FA
            </button>
          {/if}
        </div>

        {#if !twoFactor.enabled}
          <ol class="mt-5 grid gap-3 border-t border-line pt-5 text-sm text-muted sm:grid-cols-3">
            <li class="flex gap-2.5"><span class="flex size-6 shrink-0 items-center justify-center rounded-full bg-forest-soft text-xs font-extrabold text-forest">1</span><span>Konfirmasi kata sandi akun.</span></li>
            <li class="flex gap-2.5"><span class="flex size-6 shrink-0 items-center justify-center rounded-full bg-forest-soft text-xs font-extrabold text-forest">2</span><span>Pindai QR atau masukkan setup key ke aplikasi authenticator.</span></li>
            <li class="flex gap-2.5"><span class="flex size-6 shrink-0 items-center justify-center rounded-full bg-forest-soft text-xs font-extrabold text-forest">3</span><span>Verifikasi kode 6 digit untuk mengaktifkan.</span></li>
          </ol>
        {/if}
      </div>

      {#if twoFactor.enabled}
        <div class="panel panel-pad">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brass-soft text-brass">
                  <Icon name="key" size={19} />
                </span>
                <h2 class="panel-title">2FA Recovery Codes</h2>
              </div>
              <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
                Setiap recovery code dapat dipakai satu kali bila aplikasi authenticator tidak tersedia.
                Tersisa <strong class="font-bold text-ink">{twoFactor.recoveryCodesRemaining}</strong> dari 8 kode.
              </p>
            </div>
            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-secondary btn-sm min-h-11" onclick={toggleRecoveryCodes} disabled={loadingCodes}>
                <Icon name={recoveryVisible ? "eye-off" : "eye"} size={16} />
                {recoveryVisible ? "Hide Recovery Codes" : loadingCodes ? "Memuat..." : "View Recovery Codes"}
              </button>
              <button type="button" class="btn btn-secondary btn-sm min-h-11" onclick={() => openConfirm("regenerate")}>
                <Icon name="refresh" size={16} /> Regenerate Codes
              </button>
            </div>
          </div>

          {#if recoveryVisible && recoveryCodes}
            <div class="mt-5 rounded-xl border border-line bg-ivory/60 p-4">
              {#if recoveryCodes.length > 0}
                <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {#each recoveryCodes as code, index (code)}
                    <code class="flex items-center gap-2 rounded-lg border border-line bg-paper px-3 py-2 font-mono text-sm font-bold tracking-wider text-ink">
                      <span class="w-5 shrink-0 text-xs font-bold text-muted">{index + 1}.</span>
                      {code}
                    </code>
                  {/each}
                </div>
                <div class="mt-4 flex justify-end">
                  <button type="button" class="btn btn-secondary btn-sm" onclick={copyRecoveryCodes}>
                    <Icon name="copy" size={15} /> Copy codes
                  </button>
                </div>
              {:else}
                <p class="text-sm font-semibold text-muted">Semua recovery code sudah terpakai. Tekan Regenerate Codes untuk membuat 8 kode baru.</p>
              {/if}
            </div>
          {/if}

          <div class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
            <p class="text-xs leading-relaxed text-muted">Menonaktifkan 2FA membuat akun hanya dilindungi kata sandi.</p>
            <button type="button" class="btn btn-quiet-danger btn-sm min-h-11" onclick={() => openConfirm("disable")}>
              <Icon name="block" size={16} /> Disable 2FA
            </button>
          </div>
        </div>
      {/if}
    </section>
  {:else}
    <section id="settings-panel-appearance" role="tabpanel" aria-labelledby="settings-tab-appearance" class="panel panel-pad max-w-4xl">
      <h2 class="panel-title">Appearance</h2>
      <p class="mt-1 text-sm leading-relaxed text-muted">
        Pilih tema tampilan workspace. Preferensi disimpan di perangkat ini dan diterapkan sebelum halaman dirender.
      </p>
      <div class="mt-5 grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Theme">
        {#each THEME_OPTIONS as option (option.key)}
          <button
            type="button"
            role="radio"
            aria-checked={theme.preference === option.key}
            class="flex flex-col items-start gap-2 rounded-xl border p-4 text-left transition duration-150 {theme.preference === option.key ? 'border-forest bg-forest-soft/60 ring-2 ring-forest/25' : 'border-line bg-paper hover:border-forest/40 hover:bg-ivory'}"
            onclick={() => setThemePreference(option.key)}
          >
            <span class="flex w-full items-center justify-between">
              <span class="flex size-10 items-center justify-center rounded-lg {theme.preference === option.key ? 'bg-forest text-on-forest' : 'bg-soft text-muted'}">
                <Icon name={option.icon} size={20} />
              </span>
              {#if theme.preference === option.key}
                <span class="flex size-6 items-center justify-center rounded-full bg-forest text-on-forest"><Icon name="check" size={14} /></span>
              {/if}
            </span>
            <span class="text-sm font-bold text-ink">{option.label}</span>
            <span class="text-xs leading-relaxed text-muted">{option.description}</span>
          </button>
        {/each}
      </div>
    </section>
  {/if}
</div>

<Modal open={confirmModal !== null} title={confirmTitle} description={confirmDescription} size="narrow" onclose={closeConfirm}>
  <form id="confirm-password-form" class="space-y-4" novalidate onsubmit={(event) => { event.preventDefault(); submitConfirm(); }}>
    {#if confirmErrors.form}
      <div class="flex items-start gap-2.5 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay" role="alert">
        <Icon name="alert" size={18} class="mt-0.5 shrink-0" />
        <span>{confirmErrors.form}</span>
      </div>
    {/if}
    <div>
      <label class="label" for="confirm-password">Kata sandi</label>
      <input
        id="confirm-password"
        class="input {confirmErrors.password ? 'input-invalid' : ''}"
        type="password"
        autocomplete="current-password"
        bind:value={confirmPassword}
        disabled={confirmBusy}
      />
      {#if confirmErrors.password}<p class="field-error">{confirmErrors.password}</p>{/if}
    </div>
  </form>
  {#snippet footer()}
    <button type="button" class="btn btn-secondary btn-sm" onclick={closeConfirm} disabled={confirmBusy}>Cancel</button>
    <button type="submit" form="confirm-password-form" class="btn {confirmModal === 'disable' ? 'btn-danger' : 'btn-primary'} btn-sm" disabled={confirmBusy}>
      {#if confirmBusy}Memproses...{:else}{confirmLabel}{/if}
    </button>
  {/snippet}
</Modal>

<Modal open={enableOpen} title="Enable 2FA" description="Pindai QR dengan aplikasi authenticator, lalu masukkan kode 6 digit untuk verifikasi." onclose={closeEnableModal}>
  {#if setup}
    <div class="space-y-5">
      <div class="flex flex-col items-center gap-3 rounded-xl border border-line bg-ivory/60 p-4">
        <div class="size-52 rounded-lg bg-white p-2 [&>svg]:h-full [&>svg]:w-full" aria-label="QR code authenticator">{@html setup.qrSvg}</div>
        <p class="text-xs font-semibold text-muted">Scan QR dengan Google Authenticator, Authy, atau aplikasi TOTP lain.</p>
      </div>
      <div>
        <p class="label">Setup key</p>
        <div class="flex items-center gap-2">
          <code class="min-w-0 flex-1 rounded-lg border border-line bg-ivory/60 px-3 py-2.5 font-mono text-sm font-bold tracking-wider break-all text-ink">{setup.secret}</code>
          <button type="button" class="btn btn-secondary btn-sm min-h-11 shrink-0" onclick={copySetupKey} aria-label="Copy setup key" title="Copy setup key">
            <Icon name="copy" size={16} /> Copy
          </button>
        </div>
        <p class="hint">or, enter the code manually</p>
      </div>
      <form id="enable-2fa-form" novalidate onsubmit={(event) => { event.preventDefault(); addRecoveryCodeToSetup(); }}>
        <label class="label" for="enable-code">Kode verifikasi</label>
        <input
          id="enable-code"
          class="input {verifyError ? 'input-invalid' : ''}"
          type="text"
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength="6"
          placeholder="6 digit kode"
          bind:value={verifyCode}
          disabled={enabling}
        />
        {#if verifyError}<p class="field-error">{verifyError}</p>{/if}
      </form>
    </div>
  {/if}
  {#snippet footer()}
    <button type="button" class="btn btn-secondary btn-sm" onclick={closeEnableModal} disabled={enabling}>Cancel</button>
    <button type="submit" form="enable-2fa-form" class="btn btn-primary btn-sm" disabled={enabling || !setup}>
      {#if enabling}Memverifikasi...{:else}<Icon name="check" size={16} /> Verify &amp; enable{/if}
    </button>
  {/snippet}
</Modal>

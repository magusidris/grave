<script lang="ts">
  import { tick } from "svelte";
  import { api, ApiError, errorMessage } from "$lib/api";
  import Icon from "$lib/components/Icon.svelte";
  import Logo from "$lib/components/Logo.svelte";

  let { data } = $props();

  let email = $state("");
  let password = $state("");
  let showPassword = $state(false);
  let submitting = $state(false);
  let formError = $state("");
  let fieldErrors = $state<Record<string, string | undefined>>({});

  let step = $state<"credentials" | "two-factor">("credentials");
  let challengeToken = $state("");
  let code = $state("");
  let codeInput: HTMLInputElement | undefined = $state();

  const demoAccounts = [
    { role: "Owner", email: "pemilik@pusarasejahtera.id", password: "Pusara2026!", note: "Pemilik lokasi" },
    { role: "Manajer", email: "manajer@pusarasejahtera.id", password: "Pusara2026!", note: "Operasional harian" },
    { role: "Keuangan", email: "keuangan@pusarasejahtera.id", password: "Pusara2026!", note: "Verifikasi pembayaran" },
    { role: "Developer", email: "nuxtcraft@gmail.com", password: "Tidaktau", note: "Akun teknis" },
  ];

  function fill(account: (typeof demoAccounts)[number]) {
    email = account.email;
    password = account.password;
    formError = "";
    fieldErrors = {};
  }

  function resetToCredentials() {
    step = "credentials";
    challengeToken = "";
    code = "";
    formError = "";
    fieldErrors = {};
  }

  async function submitCredentials(event: SubmitEvent) {
    event.preventDefault();
    formError = "";
    const errors: Record<string, string | undefined> = {};
    if (!email.trim()) errors.email = "Email wajib diisi.";
    if (!password) errors.password = "Kata sandi wajib diisi.";
    fieldErrors = errors;
    if (Object.keys(errors).length > 0) return;

    submitting = true;
    try {
      const result = await api<{ twoFactorRequired?: boolean; challengeToken?: string }>("/auth/login", {
        method: "POST",
        body: { email: email.trim(), password },
      });
      if (result.twoFactorRequired && result.challengeToken) {
        challengeToken = result.challengeToken;
        code = "";
        step = "two-factor";
        submitting = false;
        await tick();
        codeInput?.focus();
        return;
      }
      window.location.assign(data.next || "/app");
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) mapped[item.path] = item.message;
        fieldErrors = mapped;
        formError = error.errors.length ? "" : error.message || "Tidak dapat masuk. Coba lagi.";
      } else {
        formError = errorMessage(error);
      }
      submitting = false;
    }
  }

  async function submitTwoFactor(event: SubmitEvent) {
    event.preventDefault();
    formError = "";
    const trimmed = code.trim();
    if (!trimmed) {
      fieldErrors = { code: "Kode verifikasi wajib diisi." };
      return;
    }
    fieldErrors = {};
    submitting = true;
    try {
      await api("/auth/2fa/verify", {
        method: "POST",
        body: { challengeToken, code: trimmed },
      });
      window.location.assign(data.next || "/app");
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === "TWO_FACTOR_CHALLENGE_EXPIRED") {
          resetToCredentials();
          formError = error.message;
        } else {
          formError = error.message;
        }
      } else {
        formError = errorMessage(error);
      }
      submitting = false;
    }
  }
</script>

<svelte:head>
  <title>Masuk Staf · Pusara</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<main class="grid min-h-dvh bg-ivory lg:grid-cols-[1.05fr_1fr]">
  <!-- Panel merek -->
  <section class="relative hidden overflow-hidden bg-forest-dark p-10 text-ivory lg:flex lg:flex-col lg:justify-between xl:p-14">
    <div class="paper-grain pointer-events-none absolute inset-0 opacity-20" aria-hidden="true"></div>
    <div class="relative">
      <span class="inline-flex rounded-lg" aria-label="Pusara">
        <Logo size={40} wordmark tone="light" />
      </span>
    </div>

    <div class="relative max-w-lg">
      <div class="grid w-fit grid-cols-2 gap-2" aria-hidden="true">
        <span class="size-10 rounded-lg bg-paper"></span>
        <span class="size-10 rounded-lg bg-paper/55"></span>
        <span class="size-10 rounded-lg bg-paper/55"></span>
        <span class="size-10 rounded-lg bg-[#c98a4b]"></span>
      </div>
      <h1 class="mt-8 font-display text-4xl leading-[1.1] font-semibold text-paper xl:text-5xl">
        Catat setiap kavling, pemesanan, dan rupiah di satu tempat yang bisa dipertanggungjawabkan.
      </h1>
      <p class="mt-5 text-base leading-relaxed text-ivory/70">
        Workspace staf Pusara untuk peta kavling, pesanan, tagihan, verifikasi pembayaran, laporan, dan jejak audit.
      </p>
    </div>

    <div class="relative flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-semibold text-ivory/60">
      <span class="inline-flex items-center gap-2"><Icon name="shield" size={15} /> Sesi aman 12 jam</span>
      <span class="inline-flex items-center gap-2"><Icon name="clipboard" size={15} /> Jejak audit setiap perubahan</span>
    </div>
  </section>

  <!-- Formulir -->
  <section class="flex items-center justify-center px-4 py-10 sm:px-8">
    <div class="w-full max-w-md">
      <div class="mb-8 flex items-center justify-between lg:hidden">
        <span class="inline-flex" aria-label="Pusara"><Logo size={36} wordmark /></span>
      </div>

      {#if step === "credentials"}
        <p class="eyebrow">Workspace staf</p>
        <h2 class="mt-2 font-display text-3xl font-semibold text-ink">Masuk ke Pusara</h2>
        <p class="mt-2 text-sm leading-relaxed text-muted">
          Gunakan akun staf yang diberikan pengelola lokasi. Sesi berlaku 12 jam dan berakhir saat Anda keluar.
        </p>

        <form class="mt-7 space-y-5" novalidate onsubmit={submitCredentials}>
          {#if formError}
            <div class="flex items-start gap-2.5 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay" role="alert">
              <Icon name="alert" size={18} class="mt-0.5 shrink-0" />
              <span>{formError}</span>
            </div>
          {/if}

          <div>
            <label class="label" for="login-email">Email</label>
            <input
              id="login-email"
              class="input {fieldErrors.email ? 'input-invalid' : ''}"
              type="email"
              name="email"
              autocomplete="username"
              inputmode="email"
              placeholder="nama@pusarasejahtera.id"
              bind:value={email}
              disabled={submitting}
            />
            {#if fieldErrors.email}<p class="field-error">{fieldErrors.email}</p>{/if}
          </div>

          <div>
            <label class="label" for="login-password">Kata sandi</label>
            <div class="relative">
              <input
                id="login-password"
                class="input pr-12 {fieldErrors.password ? 'input-invalid' : ''}"
                type={showPassword ? "text" : "password"}
                name="password"
                autocomplete="current-password"
                placeholder=" "
                bind:value={password}
                disabled={submitting}
              />
              <button
                type="button"
                class="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-muted transition hover:text-ink"
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                onclick={() => (showPassword = !showPassword)}
              >
                <Icon name={showPassword ? "eye-off" : "eye"} size={18} />
              </button>
            </div>
            {#if fieldErrors.password}<p class="field-error">{fieldErrors.password}</p>{/if}
          </div>

          <button type="submit" class="btn btn-primary min-h-12 w-full text-sm" disabled={submitting}>
            {#if submitting}
              Memeriksa akun...
            {:else}
              Masuk <Icon name="arrow-right" size={17} />
            {/if}
          </button>
        </form>
      {:else}
        <button type="button" class="link-quiet inline-flex items-center gap-1.5 text-sm" onclick={resetToCredentials} disabled={submitting}>
          <Icon name="arrow-left" size={15} /> Back to sign in
        </button>
        <p class="eyebrow mt-6">Verifikasi dua langkah</p>
        <h2 class="mt-2 font-display text-3xl font-semibold text-ink">Masukkan kode verifikasi</h2>
        <p class="mt-2 text-sm leading-relaxed text-muted">
          Buka aplikasi authenticator untuk <strong class="font-bold text-ink">{email.trim()}</strong>, lalu masukkan kode 6 digit.
          Anda juga dapat memakai satu recovery code.
        </p>

        <form class="mt-7 space-y-5" novalidate onsubmit={submitTwoFactor}>
          {#if formError}
            <div class="flex items-start gap-2.5 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay" role="alert">
              <Icon name="alert" size={18} class="mt-0.5 shrink-0" />
              <span>{formError}</span>
            </div>
          {/if}

          <div>
            <label class="label" for="login-code">Kode verifikasi</label>
            <input
              bind:this={codeInput}
              id="login-code"
              class="input {fieldErrors.code ? 'input-invalid' : ''}"
              type="text"
              name="code"
              inputmode="text"
              autocomplete="one-time-code"
              autocapitalize="characters"
              spellcheck="false"
              placeholder="123456 atau XXXX-XXXX"
              maxlength="20"
              bind:value={code}
              disabled={submitting}
            />
            {#if fieldErrors.code}<p class="field-error">{fieldErrors.code}</p>{/if}
          </div>

          <button type="submit" class="btn btn-primary min-h-12 w-full text-sm" disabled={submitting}>
            {#if submitting}
              Memverifikasi kode...
            {:else}
              Verifikasi &amp; Masuk <Icon name="arrow-right" size={17} />
            {/if}
          </button>
        </form>
      {/if}

      {#if data.showDemoAccounts && step === "credentials"}
        <!-- Akun demo lokal (hanya mode pengembangan) -->
        <div class="mt-9 rounded-xl border border-line bg-paper p-4">
          <div class="flex items-center gap-2">
            <Icon name="info" size={16} class="text-brass" />
            <p class="text-xs font-extrabold tracking-wider text-muted uppercase">Akun demo lokal</p>
          </div>
          <p class="mt-1.5 text-xs leading-relaxed text-muted">
            Data contoh dari seed. Pilih salah satu untuk mengisi formulir otomatis.
          </p>
          <div class="mt-3 grid gap-2 sm:grid-cols-2">
            {#each demoAccounts as account (account.email)}
              <button
                type="button"
                class="flex min-h-11 flex-col items-start rounded-lg border border-line bg-ivory/60 px-3 py-2 text-left transition hover:border-forest/40 hover:bg-forest-soft/60 disabled:opacity-60"
                onclick={() => fill(account)}
                disabled={submitting}
              >
                <span class="text-sm font-bold text-ink">{account.role}</span>
                <span class="text-[0.6875rem] font-semibold text-muted">{account.note}</span>
              </button>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  </section>
</main>

<script lang="ts">
  import { invalidateAll } from "$app/navigation";
  import { api, ApiError, errorMessage } from "$lib/api";
  import Icon from "$lib/components/Icon.svelte";
  import Modal from "$lib/components/Modal.svelte";
  import StatusBadge from "$lib/components/StatusBadge.svelte";
  import { formatDateTime, ROLE_DESCRIPTION, ROLE_LABEL, roleLabel } from "$lib/format";
  import { toastSuccess } from "$lib/toast.svelte";
  import type { UserItem } from "$lib/types";

  let { users, currentUser }: { users: UserItem[]; currentUser: { id: string; role: "developer" | "owner" | "manager" | "finance" } } = $props();

  let items = $state<UserItem[]>(users);
  let reloadError = $state("");

  let isDeveloper = $derived(currentUser.role === "developer");
  let allowedRoles = $derived<("developer" | "owner" | "manager" | "finance")[]>(
    isDeveloper ? ["manager", "finance", "owner", "developer"] : ["manager", "finance"],
  );

  function canManage(user: UserItem): boolean {
    if (isDeveloper) return true;
    return user.role !== "owner" && user.role !== "developer";
  }

  async function reload() {
    reloadError = "";
    try {
      const result = await api<{ items: UserItem[] }>("/users");
      items = result.items;
      void invalidateAll();
    } catch (error) {
      reloadError = errorMessage(error, "Daftar pengguna gagal dimuat ulang.");
    }
  }

  let counts = $derived.by(() => {
    const active = items.filter((item) => item.isActive).length;
    return { total: items.length, active, inactive: items.length - active };
  });

  /* ---------- Form tambah pengguna ---------- */
  let createOpen = $state(false);
  let createForm = $state({ name: "", email: "", password: "", role: "manager" as UserItem["role"] });
  let createErrors = $state<Record<string, string | undefined>>({});
  let createError = $state("");
  let createBusy = $state(false);

  function clearCreateError(key: string) {
    if (createErrors[key]) createErrors = { ...createErrors, [key]: undefined };
  }

  function openCreate() {
    createForm = { name: "", email: "", password: "", role: "manager" };
    createErrors = {};
    createError = "";
    createOpen = true;
  }

  function closeCreate() {
    if (createBusy) return;
    createOpen = false;
  }

  async function submitCreate(event: SubmitEvent) {
    event.preventDefault();
    if (createBusy) return;
    createError = "";
    const name = createForm.name.trim();
    const email = createForm.email.trim().toLowerCase();
    const password = createForm.password;
    const errors: Record<string, string | undefined> = {};
    if (name.length < 2) errors.name = "Nama minimal 2 karakter.";
    else if (name.length > 120) errors.name = "Nama maksimal 120 karakter.";
    if (!email) errors.email = "Email wajib diisi.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Email tidak valid.";
    if (password.length < 8) errors.password = "Kata sandi minimal 8 karakter.";
    if (!allowedRoles.includes(createForm.role)) errors.role = isDeveloper ? "Pilih peran yang valid." : "Owner hanya dapat membuat akun manajer atau keuangan.";
    createErrors = errors;
    if (Object.keys(errors).length > 0) {
      createError = "Periksa kembali isian yang ditandai.";
      return;
    }

    createBusy = true;
    try {
      await api<UserItem>("/users", { method: "POST", body: { name, email, password, role: createForm.role } });
      toastSuccess("Pengguna dibuat", `${name} (${email}) dapat masuk dengan peran ${roleLabel(createForm.role)}.`);
      createOpen = false;
      await reload();
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) {
          if (["name", "email", "password", "role"].includes(item.path)) mapped[item.path] = item.message;
        }
        createErrors = mapped;
        createError = Object.keys(mapped).length > 0 ? "Periksa kembali isian yang ditandai." : errorMessage(error);
      } else {
        createError = errorMessage(error);
      }
    } finally {
      createBusy = false;
    }
  }

  /* ---------- Form ubah pengguna ---------- */
  let editTarget = $state<UserItem | null>(null);
  let editForm = $state({ name: "", role: "manager" as UserItem["role"], isActive: true, password: "" });
  let editErrors = $state<Record<string, string | undefined>>({});
  let editError = $state("");
  let editBusy = $state(false);

  let editIsSelf = $derived(editTarget !== null && editTarget.id === currentUser.id);
  let editRoleOptions = $derived.by(() => {
    const target = editTarget;
    if (!target) return allowedRoles;
    return allowedRoles.includes(target.role) ? allowedRoles : [target.role, ...allowedRoles];
  });

  function clearEditError(key: string) {
    if (editErrors[key]) editErrors = { ...editErrors, [key]: undefined };
  }

  function openEdit(user: UserItem) {
    editTarget = user;
    editForm = { name: user.name, role: user.role, isActive: user.isActive, password: "" };
    editErrors = {};
    editError = "";
  }

  function closeEdit() {
    if (editBusy) return;
    editTarget = null;
  }

  /* Dialog ditutup: form hanya dirender saat target ada. */
  async function submitEdit(event: SubmitEvent) {
    event.preventDefault();
    if (!editTarget || editBusy) return;
    editError = "";
    const target = editTarget;
    const self = editIsSelf;
    const name = editForm.name.trim();
    const errors: Record<string, string | undefined> = {};
    if (name.length < 2) errors.name = "Nama minimal 2 karakter.";
    else if (name.length > 120) errors.name = "Nama maksimal 120 karakter.";
    if (!self && !allowedRoles.includes(editForm.role)) {
      errors.role = isDeveloper ? "Pilih peran yang valid." : "Owner hanya dapat memberikan peran manajer atau keuangan.";
    }
    if (editForm.password !== "" && editForm.password.length < 8) errors.password = "Kata sandi baru minimal 8 karakter.";
    editErrors = errors;
    if (Object.keys(errors).length > 0) {
      editError = "Periksa kembali isian yang ditandai.";
      return;
    }

    const payload: Record<string, unknown> = {};
    if (name !== target.name) payload.name = name;
    if (!self && editForm.role !== target.role) payload.role = editForm.role;
    if (!self && editForm.isActive !== target.isActive) payload.isActive = editForm.isActive;
    if (editForm.password !== "") payload.password = editForm.password;

    if (Object.keys(payload).length === 0) {
      editError = "Tidak ada perubahan untuk disimpan.";
      return;
    }
    editBusy = true;
    try {
      await api<UserItem>(`/users/${target.id}`, { method: "PATCH", body: payload });
      const changes: string[] = [];
      if ("name" in payload) changes.push("nama");
      if ("role" in payload) changes.push("peran");
      if ("isActive" in payload) changes.push(editForm.isActive ? "akun diaktifkan" : "akun dinonaktifkan");
      if ("password" in payload) changes.push("kata sandi direset");
      toastSuccess("Pengguna diperbarui", `${name}: ${changes.join(", ")}.${"password" in payload || "isActive" in payload ? " Sesi aktif pengguna tersebut dicabut." : ""}`);
      editTarget = null;
      await reload();
    } catch (error) {
      if (error instanceof ApiError) {
        const mapped: Record<string, string | undefined> = {};
        for (const item of error.errors) {
          if (["name", "role", "isActive", "password"].includes(item.path)) mapped[item.path] = item.message;
        }
        editErrors = mapped;
        editError = Object.keys(mapped).length > 0 ? "Periksa kembali isian yang ditandai." : errorMessage(error);
      } else {
        editError = errorMessage(error);
      }
    } finally {
      editBusy = false;
    }
  }
</script>

<div class="space-y-5">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <p class="text-sm font-semibold text-muted">
      {counts.total} akun · {counts.active} aktif · {counts.inactive} nonaktif
    </p>
    <button type="button" class="btn btn-primary btn-sm" onclick={openCreate}>
      <Icon name="plus" size={15} /> Tambah pengguna
    </button>
  </div>

  {#if reloadError}
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-clay/30 bg-clay-soft px-4 py-3 text-sm font-semibold text-clay" role="alert">
      <span>{reloadError}</span>
      <button type="button" class="btn btn-quiet-danger btn-sm" onclick={() => void reload()}>Coba lagi</button>
    </div>
  {/if}

  <section class="panel">
    <div class="panel-head">
      <h2 class="panel-title">Akun pengguna</h2>
      <span class="badge badge-muted badge-plain">Masuk: {currentUser.role === "developer" ? "Developer" : "Owner"}</span>
    </div>
    <div class="table-scroll">
      <table class="data responsive">
        <thead>
          <tr>
            <th>Pengguna</th>
            <th>Peran</th>
            <th>Status</th>
            <th>Login terakhir</th>
            <th>Dibuat</th>
            <th data-label="">Aksi</th>
          </tr>
        </thead>
        <tbody>
          {#each items as item (item.id)}
            {@const manageable = canManage(item)}
            <tr>
              <td data-label="Pengguna" class="cell-block">
                <span class="font-bold text-ink">{item.name}{#if item.id === currentUser.id}<span class="ml-1.5 text-xs font-semibold text-forest">(Anda)</span>{/if}</span>
                <span class="mt-0.5 block text-xs font-semibold text-muted">{item.email}</span>
              </td>
              <td data-label="Peran"><StatusBadge kind="role" value={item.role} /></td>
              <td data-label="Status">
                {#if item.isActive}
                  <span class="badge badge-green">Aktif</span>
                {:else}
                  <span class="badge badge-muted">Nonaktif</span>
                {/if}
              </td>
              <td data-label="Login terakhir" class="text-xs font-semibold text-muted">
                {item.lastLoginAt ? formatDateTime(item.lastLoginAt) : "Belum pernah"}
              </td>
              <td data-label="Dibuat" class="text-xs font-semibold text-muted">{formatDateTime(item.createdAt)}</td>
              <td data-label="Aksi">
                <div class="flex sm:justify-end">
                  {#if manageable}
                    <button type="button" class="btn btn-secondary btn-sm min-h-9" onclick={() => openEdit(item)}>
                      <Icon name="edit" size={15} /> Ubah
                    </button>
                  {:else}
                    <button
                      type="button"
                      class="btn btn-secondary btn-sm min-h-9"
                      disabled
                      title="Hanya developer yang dapat mengubah akun owner atau developer."
                    >
                      <Icon name="lock" size={14} /> Terkunci
                    </button>
                  {/if}
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if !isDeveloper}
      <p class="border-t border-line px-5 py-3 text-xs leading-relaxed font-semibold text-muted sm:px-6">
        Sebagai owner, Anda dapat mengelola akun manajer dan keuangan. Akun owner dan developer hanya dapat diubah oleh developer.
      </p>
    {/if}
  </section>

  <section class="panel panel-pad">
    <h2 class="panel-title">Peran & akses</h2>
    <dl class="mt-4 grid gap-3 sm:grid-cols-2">
      {#each ["developer", "owner", "manager", "finance"] as role (role)}
        <div class="rounded-xl border border-line bg-ivory/50 p-4">
          <dt><StatusBadge kind="role" value={role} /></dt>
          <dd class="mt-2 text-sm leading-relaxed text-muted">{ROLE_DESCRIPTION[role]}</dd>
        </div>
      {/each}
    </dl>
    <p class="mt-4 flex items-start gap-2 text-xs leading-relaxed text-muted">
      <Icon name="shield" size={15} class="mt-0.5 shrink-0" />
      <span>Developer aktif terakhir tidak dapat diturunkan atau dinonaktifkan. Anda tidak dapat menurunkan peran atau menonaktifkan akun sendiri. Reset kata sandi atau penonaktifan akun langsung mencabut sesi aktif pengguna.</span>
    </p>
  </section>
</div>

<!-- Modal tambah pengguna -->
<Modal open={createOpen} size="default" title="Tambah pengguna" description="Akun baru dapat langsung masuk memakai email dan kata sandi yang Anda tetapkan." onclose={closeCreate}>
  <form class="space-y-4" novalidate onsubmit={submitCreate}>
    {#if createError}
      <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
        <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{createError}</span>
      </div>
    {/if}

    <div class="grid gap-4 sm:grid-cols-2">
      <div>
        <label class="label" for="user-name">Nama lengkap <span class="text-clay">*</span></label>
        <input
          id="user-name"
          class="input {createErrors.name ? 'input-invalid' : ''}"
          type="text"
          maxlength="120"
          autocomplete="off"
          bind:value={createForm.name}
          oninput={() => clearCreateError("name")}
        />
        {#if createErrors.name}<p class="field-error">{createErrors.name}</p>{/if}
      </div>
      <div>
        <label class="label" for="user-email">Email <span class="text-clay">*</span></label>
        <input
          id="user-email"
          class="input {createErrors.email ? 'input-invalid' : ''}"
          type="email"
          maxlength="190"
          autocomplete="off"
          placeholder="nama@contoh.id"
          bind:value={createForm.email}
          oninput={() => clearCreateError("email")}
        />
        {#if createErrors.email}<p class="field-error">{createErrors.email}</p>{/if}
      </div>
      <div>
        <label class="label" for="user-password">Kata sandi awal <span class="text-clay">*</span></label>
        <input
          id="user-password"
          class="input {createErrors.password ? 'input-invalid' : ''}"
          type="password"
          maxlength="200"
          autocomplete="new-password"
          placeholder="Minimal 8 karakter"
          bind:value={createForm.password}
          oninput={() => clearCreateError("password")}
        />
        {#if createErrors.password}<p class="field-error">{createErrors.password}</p>{/if}
        <p class="hint">Sampaikan kepada pengguna lewat jalur aman; minta segera diganti.</p>
      </div>
      <div>
        <label class="label" for="user-role">Peran <span class="text-clay">*</span></label>
        <select
          id="user-role"
          class="select {createErrors.role ? 'input-invalid' : ''}"
          bind:value={createForm.role}
          onchange={() => clearCreateError("role")}
        >
          {#each allowedRoles as role (role)}
            <option value={role}>{ROLE_LABEL[role]}</option>
          {/each}
        </select>
        {#if createErrors.role}<p class="field-error">{createErrors.role}</p>{/if}
      </div>
    </div>

    <p class="rounded-xl border border-line bg-ivory/60 px-4 py-3 text-sm leading-relaxed text-muted">
      <strong class="font-bold text-ink">{ROLE_LABEL[createForm.role]}:</strong>
      {ROLE_DESCRIPTION[createForm.role]}
    </p>

    <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
      <button type="button" class="btn btn-secondary" onclick={closeCreate} disabled={createBusy}>Batal</button>
      <button type="submit" class="btn btn-primary" disabled={createBusy}>
        {createBusy ? "Menyimpan…" : "Buat pengguna"}
      </button>
    </div>
  </form>
</Modal>

<!-- Modal ubah pengguna -->
<Modal
  open={editTarget !== null}
  size="default"
  title={editTarget ? `Ubah pengguna · ${editTarget.name}` : "Ubah pengguna"}
  description={editTarget?.email}
  onclose={closeEdit}
>
  {#if editTarget}
    <form class="space-y-4" novalidate onsubmit={submitEdit}>
      {#if editError}
        <div class="flex items-start gap-2 rounded-lg border border-clay/30 bg-clay-soft px-3.5 py-3 text-sm font-semibold text-clay" role="alert">
          <Icon name="alert" size={17} class="mt-0.5 shrink-0" /> <span>{editError}</span>
        </div>
      {/if}

      <div class="grid gap-4 sm:grid-cols-2">
        <div class="sm:col-span-2">
          <label class="label" for="edit-user-name">Nama lengkap <span class="text-clay">*</span></label>
          <input
            id="edit-user-name"
            class="input {editErrors.name ? 'input-invalid' : ''}"
            type="text"
            maxlength="120"
            autocomplete="off"
            bind:value={editForm.name}
            oninput={() => clearEditError("name")}
          />
          {#if editErrors.name}<p class="field-error">{editErrors.name}</p>{/if}
        </div>
        <div>
          <label class="label" for="edit-user-role">Peran</label>
          <select
            id="edit-user-role"
            class="select {editErrors.role ? 'input-invalid' : ''}"
            disabled={editIsSelf}
            bind:value={editForm.role}
            onchange={() => clearEditError("role")}
          >
            {#each editRoleOptions as role (role)}
              <option value={role}>{ROLE_LABEL[role]}</option>
            {/each}
          </select>
          {#if editErrors.role}<p class="field-error">{editErrors.role}</p>{/if}
          {#if editIsSelf}
            <p class="hint">Anda tidak dapat menurunkan peran akun sendiri.</p>
          {:else}
            <p class="hint">{ROLE_DESCRIPTION[editForm.role]}</p>
          {/if}
        </div>
        <div>
          <label class="label" for="edit-user-password">Kata sandi baru</label>
          <input
            id="edit-user-password"
            class="input {editErrors.password ? 'input-invalid' : ''}"
            type="password"
            maxlength="200"
            autocomplete="new-password"
            placeholder="Kosongkan bila tidak direset"
            bind:value={editForm.password}
            oninput={() => clearEditError("password")}
          />
          {#if editErrors.password}<p class="field-error">{editErrors.password}</p>{/if}
          <p class="hint">Minimal 8 karakter. Mengisi kolom ini mencabut sesi aktif pengguna.</p>
        </div>
      </div>

      <label class="flex items-start gap-2.5 rounded-xl border border-line bg-ivory/60 p-3.5 text-sm {editIsSelf ? 'opacity-70' : ''}">
        <input type="checkbox" class="checkbox mt-0.5" bind:checked={editForm.isActive} disabled={editIsSelf} />
        <span>
          <span class="block font-bold text-ink">Akun aktif</span>
          <span class="mt-0.5 block text-xs leading-relaxed text-muted">
            {editIsSelf
              ? "Anda tidak dapat menonaktifkan akun sendiri."
              : editTarget.role === "developer"
                ? "Developer aktif terakhir tidak dapat dinonaktifkan. Menonaktifkan akun langsung mencabut seluruh sesinya."
                : "Menonaktifkan akun mencabut seluruh sesi aktif dan mencegah pengguna masuk kembali."}
          </span>
        </span>
      </label>

      <div class="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <button type="button" class="btn btn-secondary" onclick={closeEdit} disabled={editBusy}>Batal</button>
        <button type="submit" class="btn btn-primary" disabled={editBusy}>
          {editBusy ? "Menyimpan…" : "Simpan perubahan"}
        </button>
      </div>
    </form>
  {/if}
</Modal>

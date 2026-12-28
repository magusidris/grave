import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { app } from "../src/app";
import { closeDb, createAdminSql, sql } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";
import { DEMO_PASSWORD, runSeed } from "../src/db/seed";
import { invalidateCaches } from "../src/services/cache";
import { runBillingSweep } from "../src/jobs/billing-sweep";
import { addDays, todayIn } from "../src/lib/dates";
import { currentTotpStep, totpCode } from "../src/lib/totp";
import { closeRedis, redis } from "../src/redis";
import {
  ACCOUNT_FAILURE_LIMIT,
  accountFailureKey,
  accountLevelKey,
  accountLockKey,
  accountLockRemaining,
  GLOBAL_RATE_LIMIT,
  LOGIN_IP_BURST_LIMIT,
  LOGIN_IP_LIMIT,
  NETWORK_RATE_LIMIT,
  networkIdentity,
  TWO_FACTOR_VERIFY_LIMIT,
} from "../src/services/rate-limit";

interface ApiResult {
  status: number;
  json: any;
  text: string;
  headers: Headers;
}

async function api(
  method: string,
  path: string,
  options: { token?: string; body?: unknown; headers?: Record<string, string>; rawBody?: string } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const res = await app.handle(
    new Request(`http://pusara.local/api${path}`, {
      method,
      headers,
      body: options.rawBody ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
    }),
  );
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

async function login(email: string, password: string) {
  return api("POST", "/auth/login", { body: { email, password } });
}

const tokens: Record<"owner" | "manager" | "finance" | "developer", string> = {
  owner: "",
  manager: "",
  finance: "",
  developer: "",
};
const state: Record<string, any> = {};

async function plotByCode(code: string) {
  const [row] = await sql<{ id: string; status: string; plot_type_id: string }[]>`
    select id, status, plot_type_id from plots where site_id = ${state.siteId} and code = ${code} limit 1`;
  if (!row) throw new Error(`Plot ${code} tidak ditemukan`);
  return row;
}

async function resetTestDatabase() {
  const admin = createAdminSql();
  try {
    await admin.unsafe("drop schema if exists public cascade");
    await admin.unsafe("create schema public");
  } finally {
    await admin.end({ timeout: 5 });
  }
  await runMigrations();
  await runSeed();
  await invalidateCaches();
}

beforeAll(async () => {
  // Bersihkan key Redis test agar rate limit/cache tidak saling memengaruhi.
  await resetTestDatabase();
  const [site] = await sql<{ id: string }[]>`select id from sites where code = 'TPS' limit 1`;
  state.siteId = site.id;
  state.today = todayIn("Asia/Makassar");
  for (const [role, email, password] of [
    ["owner", "pemilik@pusarasejahtera.id", DEMO_PASSWORD],
    ["manager", "manajer@pusarasejahtera.id", DEMO_PASSWORD],
    ["finance", "keuangan@pusarasejahtera.id", DEMO_PASSWORD],
    ["developer", "nuxtcraft@gmail.com", "Tidaktau"],
  ] as const) {
    const res = await login(email, password);
    expect(res.status).toBe(200);
    tokens[role] = res.json.token;
  }
}, 90000);

afterAll(async () => {
  await Promise.allSettled([closeDb(), closeRedis()]);
});

describe("auth & sesi", () => {
  test("kredensial salah ditolak 401 tanpa membocorkan detail", async () => {
    const res = await login("pemilik@pusarasejahtera.id", "salah-total");
    expect(res.status).toBe(401);
    expect(res.json.code).toBe("INVALID_CREDENTIALS");
    expect(res.json.message).toBe("Email atau kata sandi salah.");
  });

  test("login owner mengatur cookie HttpOnly SameSite=Lax dan /auth/me mengembalikan profil", async () => {
    const res = await login("pemilik@pusarasejahtera.id", DEMO_PASSWORD);
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("psr_session=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(res.json.user.role).toBe("owner");
    expect(res.json.user.name).toBe("Andi Rahmat Saleh");

    const me = await api("GET", "/auth/me", { token: res.json.token });
    expect(me.status).toBe(200);
    expect(me.json.user.role).toBe("owner");
    expect(me.json.site.name).toBe("Taman Pemakaman Pusara Sejahtera");
  });

  test("tanpa token atau token palsu ditolak 401", async () => {
    const noToken = await api("GET", "/orders");
    expect(noToken.status).toBe(401);
    expect(noToken.json.code).toBe("UNAUTHENTICATED");
    const fake = await api("GET", "/orders", { token: "token-palsu" });
    expect(fake.status).toBe(401);
  });

  test("endpoint tak dikenal mengembalikan 404 berformat konsisten", async () => {
    const res = await api("GET", "/tidak-ada", { token: tokens.owner });
    expect(res.status).toBe(404);
    expect(res.json.code).toBe("ROUTE_NOT_FOUND");
    expect(Array.isArray(res.json.errors)).toBe(true);
    expect(res.headers.get("x-request-id")).toBeTruthy();
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("logout mencabut sesi", async () => {
    const fresh = await login("manajer@pusarasejahtera.id", DEMO_PASSWORD);
    const token = fresh.json.token;
    expect((await api("GET", "/auth/me", { token })).status).toBe(200);
    const out = await api("POST", "/auth/logout", { token });
    expect(out.status).toBe(200);
    expect((await api("GET", "/auth/me", { token })).status).toBe(401);
  });

  test("JSON rusak ditolak 400 INVALID_JSON", async () => {
    const res = await api("POST", "/auth/login", { rawBody: "{bukan json", headers: { "content-type": "application/json" } });
    expect(res.status).toBe(400);
    expect(res.json.code).toBe("INVALID_JSON");
  });
});

describe("publik & permintaan booking", () => {
  test("GET /public/site memakai cache dan memuat ringkasan ketersediaan", async () => {
    const first = await api("GET", "/public/site");
    expect(first.status).toBe(200);
    expect(first.headers.get("x-cache")).toBe("MISS");
    expect(first.json.site.name).toContain("Pusara");
    expect(first.json.plotTypes.map((type: any) => type.name)).toEqual(["Medium", "Large"]);
    expect(first.json.clusters.length).toBe(4);
    expect(first.json.availability.total).toBe(141);
    const second = await api("GET", "/public/site");
    expect(second.headers.get("x-cache")).toBe("HIT");
  });

  test("GET /public/plots hanya mengembalikan kavling tersedia dan memvalidasi filter", async () => {
    const res = await api("GET", "/public/plots");
    expect(res.status).toBe(200);
    expect(res.json.items.length).toBe(141);
    const invalid = await api("GET", "/public/plots?clusterId=bukan-uuid");
    expect(invalid.status).toBe(422);
    expect(invalid.json.code).toBe("VALIDATION_ERROR");
  });

  test("permintaan publik valid tersimpan, kavling terjual ditolak", async () => {
    const available = await plotByCode("TPS-KNG-B-001");
    const created = await api("POST", "/public/booking-requests", {
      body: {
        name: "Ibrahim Saleh",
        phone: "081242001001",
        email: "ibrahim.saleh@contoh.id",
        plotId: available.id,
        message: "Mohon informasi skema cicilan.",
      },
    });
    expect(created.status).toBe(201);
    expect(created.json.code).toMatch(/^REQ-\d{4}-\d{4}$/);
    expect(created.json.status).toBe("new");
    state.publicRequestId = created.json.id;

    const soldPlot = (await api("GET", "/plots?status=sold", { token: tokens.owner })).json.items[0];
    const rejected = await api("POST", "/public/booking-requests", {
      body: { name: "Orang Uji", phone: "081242001099", plotId: soldPlot.id },
    });
    expect(rejected.status).toBe(422);
    expect(rejected.json.code).toBe("PLOT_NOT_AVAILABLE");

    const badPhone = await api("POST", "/public/booking-requests", {
      body: { name: "Orang Uji", phone: "abc" },
    });
    expect(badPhone.status).toBe(422);
    expect(badPhone.json.errors.some((e: any) => e.path === "phone")).toBe(true);
  });

  test("GET /reference memuat data referensi yang dibutuhkan formulir", async () => {
    const res = await api("GET", "/reference", { token: tokens.manager });
    expect(res.status).toBe(200);
    expect(res.json.degrees.length).toBeGreaterThan(0);
    expect(res.json.paymentMethods.length).toBe(4);
    expect(res.json.provinces.length).toBe(1);
    expect(res.json.cities.length).toBe(3);
    state.transferMethodId = res.json.paymentMethods.find((method: any) => method.code === "TRANSFER").id;
    state.cashMethodId = res.json.paymentMethods.find((method: any) => method.code === "CASH").id;
  });
});

describe("status tampilan petak (derived dari pembayaran)", () => {
  test("seed 4 klaster x 2 blok: 160 kavling, tiap blok seragam (A Medium, B Large)", async () => {
    const types = await api("GET", "/plot-types", { token: tokens.owner });
    expect(types.json.items.map((type: any) => type.name)).toEqual(["Medium", "Large"]);
    const medium = types.json.items.find((type: any) => type.name === "Medium");
    const large = types.json.items.find((type: any) => type.name === "Large");
    expect(medium).toMatchObject({ widthCm: 120, heightCm: 200, price: 7_500_000, isActive: true });
    expect(large).toMatchObject({ widthCm: 150, heightCm: 200, price: 9_000_000, isActive: true });

    const res = await api("GET", "/plots", { token: tokens.owner });
    expect(res.status).toBe(200);
    const items = res.json.items as any[];
    expect(items.length).toBe(160);
    const byCode = new Map(items.map((plot) => [plot.code, plot]));
    const blocks = new Set(items.map((plot) => `${plot.cluster.code}-${plot.block.name}`));
    expect(blocks.size).toBe(8);
    for (const plot of items) {
      expect(plot.block.capacity).toBe(20);
      expect(plot.type.name).toBe(plot.block.name === "A" ? "Medium" : "Large");
    }
    expect(byCode.get("TPS-ASK-A-001").type.price).toBe(7_500_000);
    expect(byCode.get("TPS-ASK-A-011").type).toMatchObject({ name: "Medium", widthCm: 120, heightCm: 200 });
    expect(byCode.get("TPS-ASK-B-001").type).toMatchObject({ name: "Large", widthCm: 150, heightCm: 200 });
    expect(byCode.get("TPS-ASK-B-011").type).toMatchObject({ name: "Large", price: 9_000_000 });
    expect(byCode.get("TPS-ASK-B-020").type).toMatchObject({ name: "Large", widthCm: 150, heightCm: 200 });
    for (const plot of items) {
      expect(["available", "reserved", "sold", "blocked"]).toContain(plot.status);
      expect(["available", "reserved", "payment", "paid", "blocked"]).toContain(plot.displayStatus);
    }
  });

  test("ringkasan derived: tersedia 141, dipesan 4, proses pembayaran 4, lunas 7, diblokir 4", async () => {
    const res = await api("GET", "/plots", { token: tokens.owner });
    const counts: Record<string, number> = {};
    for (const plot of res.json.items as any[]) counts[plot.displayStatus] = (counts[plot.displayStatus] ?? 0) + 1;
    expect(counts).toEqual({ available: 141, reserved: 4, payment: 4, paid: 7, blocked: 4 });

    const expectations: [string, number][] = [
      ["available", 141],
      ["reserved", 4],
      ["payment", 4],
      ["paid", 7],
      ["blocked", 4],
    ];
    for (const [state, total] of expectations) {
      const filtered = await api("GET", `/plots?state=${state}`, { token: tokens.owner });
      expect(filtered.status).toBe(200);
      expect(filtered.json.items.length).toBe(total);
      expect(filtered.json.items.every((plot: any) => plot.displayStatus === state)).toBe(true);
    }
    const invalid = await api("GET", "/plots?state=entah", { token: tokens.owner });
    expect(invalid.status).toBe(422);
  });

  test("petak proses pembayaran, dipesan, lunas, overdue, cicilan aktif, dan diblokir dibedakan dari data nyata", async () => {
    const all = (await api("GET", "/plots", { token: tokens.owner })).json.items as any[];
    const byCode = new Map(all.map((plot) => [plot.code, plot]));

    // Proses pembayaran: order aktif masih reserved di DB, ada payment pending.
    for (const [code, pendingAmount] of [
      ["TPS-AGR-A-007", 7_500_000],
      ["TPS-ASK-B-013", 3_000_000],
      ["TPS-CMP-B-014", 9_000_000],
      ["TPS-KNG-B-015", 3_000_000],
    ] as const) {
      const plot = byCode.get(code);
      expect(plot.status).toBe("reserved");
      expect(plot.displayStatus).toBe("payment");
      expect(plot.activeOrder).toBeTruthy();
      expect(plot.billing.pendingAmount).toBe(pendingAmount);
      expect(plot.pendingPayment).toMatchObject({ amount: pendingAmount, invoiceCode: expect.stringMatching(/^INV-\d{4}-\d{4}$/) });
      expect(plot.pendingPayment.methodName).toBeTruthy();
      expect(plot.pendingPayment.paidAt).toBeTruthy();
    }

    // Dipesan belum ada pembayaran.
    const booking = byCode.get("TPS-CMP-A-005");
    expect(booking.status).toBe("reserved");
    expect(booking.displayStatus).toBe("reserved");
    expect(booking.billing).toMatchObject({ billedAmount: 7_500_000, paidAmount: 0, outstandingAmount: 7_500_000, pendingAmount: 0 });
    expect(booking.pendingPayment).toBeNull();

    // Dipesan: DP cicilan ditolak sehingga tidak ada pending tersisa.
    const rejectedDp = byCode.get("TPS-KNG-A-006");
    expect(rejectedDp.displayStatus).toBe("reserved");
    expect(rejectedDp.billing.pendingAmount).toBe(0);
    expect(rejectedDp.pendingPayment).toBeNull();

    // Dipesan tetapi lewat tempo (overdue) tetap dihitung tunggakan.
    const overdue = byCode.get("TPS-AGR-B-012");
    expect(overdue.displayStatus).toBe("reserved");
    expect(overdue.billing.overdueAmount).toBeGreaterThan(0);
    expect(overdue.pendingPayment).toBeNull();

    // Cicilan aktif tanpa pending: dibayar sebagian, sisa berjalan.
    const installment = byCode.get("TPS-ASK-B-011");
    expect(installment.status).toBe("reserved");
    expect(installment.displayStatus).toBe("reserved");
    expect(installment.billing).toMatchObject({
      billedAmount: 9_000_000,
      paidAmount: 4_000_000,
      outstandingAmount: 5_000_000,
      pendingAmount: 0,
      overdueAmount: 0,
      invoiceCount: 13,
      paidInvoiceCount: 3,
    });

    // Lunas: status DB sold dan order selesai.
    const paid = byCode.get("TPS-ASK-A-001");
    expect(paid.status).toBe("sold");
    expect(paid.displayStatus).toBe("paid");
    expect(paid.activeOrder.status).toBe("completed");
    expect(paid.billing).toMatchObject({ paidAmount: paid.billing.billedAmount, outstandingAmount: 0, pendingAmount: 0 });
    expect(paid.pendingPayment).toBeNull();

    // Diblokir dan tersedia tidak memiliki order aktif.
    for (const code of ["TPS-ASK-B-020", "TPS-CMP-B-020", "TPS-KNG-A-010", "TPS-AGR-A-006"]) {
      const plot = byCode.get(code);
      expect(plot.status).toBe("blocked");
      expect(plot.displayStatus).toBe("blocked");
      expect(plot.activeOrder).toBeNull();
      expect(plot.billing).toBeNull();
      expect(plot.pendingPayment).toBeNull();
    }
    for (const code of ["TPS-ASK-A-003", "TPS-ASK-A-004", "TPS-CMP-A-004", "TPS-ASK-A-005", "TPS-CMP-A-006", "TPS-CMP-A-007"]) {
      const plot = byCode.get(code);
      expect(plot.status).toBe("available");
      expect(plot.displayStatus).toBe("available");
      expect(plot.activeOrder).toBeNull();
      expect(plot.billing).toBeNull();
    }
  });

  test("detail kavling memuat ringkasan pembayaran order dan daftar invoice", async () => {
    const all = (await api("GET", "/plots", { token: tokens.owner })).json.items as any[];
    const byCode = new Map(all.map((plot) => [plot.code, plot]));

    const pendingPlot = byCode.get("TPS-AGR-A-007");
    const pendingDetail = await api("GET", `/plots/${pendingPlot.id}`, { token: tokens.manager });
    expect(pendingDetail.status).toBe(200);
    expect(pendingDetail.json.plot.displayStatus).toBe("payment");
    expect(pendingDetail.json.plot.pendingPayment.id).toBe(pendingPlot.pendingPayment.id);
    expect(pendingDetail.json.orders.length).toBe(1);
    const pendingOrder = pendingDetail.json.orders[0];
    expect(pendingOrder.billingState).toBe("payment");
    expect(pendingOrder.billing).toMatchObject({ billedAmount: 7_500_000, paidAmount: 0, pendingAmount: 7_500_000 });
    expect(pendingOrder.invoices.length).toBe(1);
    expect(pendingOrder.invoices[0]).toMatchObject({ kind: "full", status: "issued", totalAmount: 7_500_000, paidAmount: 0, remaining: 7_500_000 });
    expect(pendingOrder.invoices[0].id).toBe(pendingPlot.pendingPayment.invoiceId);

    const installmentPlot = byCode.get("TPS-ASK-B-011");
    const installmentDetail = await api("GET", `/plots/${installmentPlot.id}`, { token: tokens.manager });
    const installmentOrder = installmentDetail.json.orders[0];
    expect(installmentOrder.billingState).toBe("partial");
    expect(installmentOrder.billing.paidAmount).toBe(4_000_000);
    expect(installmentOrder.invoices.length).toBe(13);
    expect(installmentOrder.invoices.filter((invoice: any) => invoice.status === "paid").length).toBe(3);
    expect(installmentOrder.invoices.every((invoice: any) => invoice.remaining === invoice.totalAmount - invoice.paidAmount)).toBe(true);

    const unpaidPlot = byCode.get("TPS-CMP-A-005");
    const unpaidDetail = await api("GET", `/plots/${unpaidPlot.id}`, { token: tokens.manager });
    expect(unpaidDetail.json.orders[0].billingState).toBe("unpaid");

    const paidPlot = byCode.get("TPS-ASK-A-001");
    const paidDetail = await api("GET", `/plots/${paidPlot.id}`, { token: tokens.manager });
    expect(paidDetail.json.plot.displayStatus).toBe("paid");
    expect(paidDetail.json.orders[0].billingState).toBe("paid");
    expect(paidDetail.json.burial).toBeTruthy();
  });
});

describe("klaster, blok, tipe, dan kavling", () => {
  test("owner membuat klaster dan blok; validasi kode, duplikat, dan RBAC", async () => {
    const forbidden = await api("POST", "/clusters", { token: tokens.finance, body: { code: "FIN", name: "Tidak Boleh" } });
    expect(forbidden.status).toBe(403);

    const badCode = await api("POST", "/clusters", { token: tokens.owner, body: { code: "terlalupanjang", name: "Uji" } });
    expect(badCode.status).toBe(422);

    const created = await api("POST", "/clusters", {
      token: tokens.owner,
      body: { code: "MLT", name: "Melati", description: "Klaster uji integrasi." },
    });
    expect(created.status).toBe(201);
    expect(created.json.code).toBe("MLT");
    state.clusterId = created.json.id;

    const dup = await api("POST", "/clusters", { token: tokens.owner, body: { code: "MLT", name: "Melati Lain" } });
    expect(dup.status).toBe(409);
    expect(dup.json.code).toBe("CLUSTER_CODE_TAKEN");

    const block = await api("POST", `/clusters/${state.clusterId}/blocks`, {
      token: tokens.manager,
      body: { name: "a", capacity: 3 },
    });
    expect(block.status).toBe(201);
    expect(block.json.name).toBe("A");
    expect(block.json.capacity).toBe(3);
    state.blockId = block.json.id;
  });

  test("batch kavling menghormati kapasitas blok dan menghasilkan kode berurutan", async () => {
    const types = (await api("GET", "/plot-types", { token: tokens.owner })).json.items;
    state.typeMedium = types.find((type: any) => type.name === "Medium");
    state.typeLarge = types.find((type: any) => type.name === "Large");

    const first = await api("POST", "/plots/batch", {
      token: tokens.manager,
      body: { blockId: state.blockId, plotTypeId: state.typeMedium.id, count: 2 },
    });
    expect(first.status).toBe(201);
    expect(first.json.plots.map((plot: any) => plot.code)).toEqual(["TPS-MLT-A-001", "TPS-MLT-A-002"]);

    const tooMany = await api("POST", "/plots/batch", {
      token: tokens.manager,
      body: { blockId: state.blockId, plotTypeId: state.typeMedium.id, count: 2 },
    });
    expect(tooMany.status).toBe(422);
    expect(tooMany.json.code).toBe("BLOCK_CAPACITY_EXCEEDED");

    const third = await api("POST", "/plots/batch", {
      token: tokens.manager,
      body: { blockId: state.blockId, plotTypeId: state.typeLarge.id, count: 1 },
    });
    expect(third.status).toBe(201);
    expect(third.json.plots[0].code).toBe("TPS-MLT-A-003");

    const full = await api("POST", "/plots/batch", {
      token: tokens.manager,
      body: { blockId: state.blockId, plotTypeId: state.typeMedium.id, count: 1 },
    });
    expect(full.status).toBe(422);
    state.plotMlt1 = first.json.plots[0];
    state.plotMlt2 = first.json.plots[1];
  });

  test("blokir, buka blokir, dan ganti tipe kavling dengan validasi status", async () => {
    const noReason = await api("PATCH", `/plots/${state.plotMlt1.id}`, { token: tokens.manager, body: { action: "block" } });
    expect(noReason.status).toBe(422);

    const blocked = await api("PATCH", `/plots/${state.plotMlt1.id}`, {
      token: tokens.manager,
      body: { action: "block", reason: "Perbaikan patok batas" },
    });
    expect(blocked.status).toBe(200);
    expect(blocked.json.status).toBe("blocked");

    const blockedList = await api("GET", `/plots?status=blocked&clusterId=${state.clusterId}`, { token: tokens.owner });
    expect(blockedList.json.items.length).toBe(1);
    expect(blockedList.json.items[0].code).toBe("TPS-MLT-A-001");
    expect(blockedList.json.items[0].blockReason).toBe("Perbaikan patok batas");

    const blockedTwice = await api("PATCH", `/plots/${state.plotMlt1.id}`, {
      token: tokens.manager,
      body: { action: "block", reason: "Coba lagi" },
    });
    expect(blockedTwice.status).toBe(409);
    expect(blockedTwice.json.code).toBe("INVALID_PLOT_STATE");

    const unblocked = await api("PATCH", `/plots/${state.plotMlt1.id}`, { token: tokens.manager, body: { action: "unblock" } });
    expect(unblocked.status).toBe(200);
    expect(unblocked.json.status).toBe("available");

    const retyped = await api("PATCH", `/plots/${state.plotMlt2.id}`, {
      token: tokens.manager,
      body: { plotTypeId: state.typeLarge.id },
    });
    expect(retyped.status).toBe(200);
    expect(retyped.json.plotTypeName).toBe("Large");
    state.plotMlt2 = { ...state.plotMlt2, plot_type_id: state.typeLarge.id };
  });

  test("blok dan klaster yang masih memiliki kavling tidak dapat dihapus", async () => {
    const blockDelete = await api("DELETE", `/blocks/${state.blockId}`, { token: tokens.owner });
    expect(blockDelete.status).toBe(409);
    expect(blockDelete.json.code).toBe("BLOCK_HAS_PLOTS");
    const clusterDelete = await api("DELETE", `/clusters/${state.clusterId}`, { token: tokens.owner });
    expect(clusterDelete.status).toBe(409);
    expect(clusterDelete.json.code).toBe("CLUSTER_HAS_PLOTS");
  });

  test("tipe kavling dipakai tidak dapat dihapus, dapat dinonaktifkan", async () => {
    const used = await api("DELETE", `/plot-types/${state.typeMedium.id}`, { token: tokens.owner });
    expect(used.status).toBe(409);
    expect(used.json.code).toBe("PLOT_TYPE_IN_USE");
  });
});

describe("pelanggan", () => {
  test("tambah pelanggan dengan kontak darurat dan validasi hierarki wilayah", async () => {
    const res = await api("POST", "/customers", {
      token: tokens.manager,
      body: {
        fullName: "Sultan Alamsyah",
        identityTypeId: 1,
        identityNumber: "7371990101800099",
        phone: "081355550001",
        email: "sultan.alamsyah@contoh.id",
        address: "Jl. Uji Integrasi No. 1",
        provinceId: 73,
        cityId: 7306,
        districtId: 7306030,
        emergencyContacts: [
          { name: "Nur Aisyah", phone: "081355550002", relationshipId: 2, isPrimary: false },
          { name: "Ahmad Zaki", phone: "081355550003", relationshipId: 3, isPrimary: true },
        ],
      },
    });
    expect(res.status).toBe(201);
    expect(res.json.customer.code).toMatch(/^CUS-\d{6}$/);
    expect(res.json.customer.provinceName).toBe("Sulawesi Selatan");
    expect(res.json.customer.cityName).toBe("Kabupaten Gowa");
    expect(res.json.customer.districtName).toBe("Somba Opu");
    expect(res.json.emergencyContacts.length).toBe(2);
    expect(res.json.emergencyContacts[0].name).toBe("Ahmad Zaki");
    expect(res.json.emergencyContacts[0].isPrimary).toBe(true);
    expect(res.json.emergencyContacts[1].isPrimary).toBe(false);
    state.customerUji = res.json.customer;

    const badRegion = await api("POST", "/customers", {
      token: tokens.manager,
      body: { fullName: "Wilayah Salah", phone: "081355550004", provinceId: 73, cityId: 7371, districtId: 7306030 },
    });
    expect(badRegion.status).toBe(422);

    const duplicate = await api("POST", "/customers", {
      token: tokens.manager,
      body: { fullName: "Duplikat NIK", phone: "081355550005", identityTypeId: 1, identityNumber: "7371990101800099" },
    });
    expect(duplicate.status).toBe(422);
    expect(duplicate.json.code).toBe("DUPLICATE_IDENTITY");
  });

  test("finance tidak dapat menambah pelanggan", async () => {
    const res = await api("POST", "/customers", { token: tokens.finance, body: { fullName: "Tidak Boleh", phone: "081355550099" } });
    expect(res.status).toBe(403);
  });

  test("ubah, arsipkan, dan pulihkan pelanggan", async () => {
    const id = state.customerUji.id;
    const updated = await api("PATCH", `/customers/${id}`, {
      token: tokens.manager,
      body: { fullName: "Sultan Alamsyah Wijaya", notes: "Diperbarui saat uji." },
    });
    expect(updated.status).toBe(200);
    expect(updated.json.customer.fullName).toBe("Sultan Alamsyah Wijaya");

    const archived = await api("PATCH", `/customers/${id}`, { token: tokens.manager, body: { archived: true } });
    expect(archived.status).toBe(200);
    expect(archived.json.customer.archivedAt).toBeTruthy();

    const activeList = await api("GET", "/customers?q=Sultan", { token: tokens.manager });
    expect(activeList.json.items.length).toBe(0);
    const archivedList = await api("GET", "/customers?archived=archived&q=Sultan", { token: tokens.manager });
    expect(archivedList.json.items.length).toBe(1);

    const restored = await api("PATCH", `/customers/${id}`, { token: tokens.manager, body: { archived: false } });
    expect(restored.status).toBe(200);
    expect(restored.json.customer.archivedAt).toBeNull();
  });

  test("pelanggan dengan pesanan aktif tidak dapat diarsipkan", async () => {
    const customers = (await api("GET", "/customers?q=Sitti Aminah", { token: tokens.manager })).json.items;
    const res = await api("DELETE", `/customers/${customers[0].id}`, { token: tokens.manager });
    expect(res.status).toBe(409);
    expect(res.json.code).toBe("CUSTOMER_HAS_ACTIVE_ORDER");
  });
});

describe("pemesanan kavling", () => {
  test("pesanan penuh: Idempotency-Key wajib, replay konsisten, konflik dan kavling terpakai ditolak", async () => {
    const plot = await plotByCode("TPS-ASK-A-003");
    const customer = state.customerUji;
    const body = { plotId: plot.id, customerId: customer.id, scheme: "full", adminFee: 100_000, notes: "Uji pesanan penuh." };

    const noKey = await api("POST", "/orders", { token: tokens.manager, body });
    expect(noKey.status).toBe(422);
    expect(noKey.json.errors.some((e: any) => e.path === "idempotency-key")).toBe(true);

    const forbidden = await api("POST", "/orders", { token: tokens.finance, body, headers: { "idempotency-key": "test-full-fin" } });
    expect(forbidden.status).toBe(403);

    const created = await api("POST", "/orders", { token: tokens.manager, body, headers: { "idempotency-key": "test-full-1" } });
    expect(created.status).toBe(201);
    expect(created.json.replayed).toBe(false);
    expect(created.json.code).toMatch(/^ORD-\d{4}-\d{4}$/);
    state.orderFull = created.json;

    const replay = await api("POST", "/orders", { token: tokens.manager, body, headers: { "idempotency-key": "test-full-1" } });
    expect(replay.status).toBe(200);
    expect(replay.json.replayed).toBe(true);
    expect(replay.json.id).toBe(created.json.id);

    const conflict = await api("POST", "/orders", {
      token: tokens.manager,
      body: { ...body, adminFee: 200_000 },
      headers: { "idempotency-key": "test-full-1" },
    });
    expect(conflict.status).toBe(409);
    expect(conflict.json.code).toBe("IDEMPOTENCY_CONFLICT");

    const taken = await api("POST", "/orders", {
      token: tokens.manager,
      body,
      headers: { "idempotency-key": "test-full-2" },
    });
    expect(taken.status).toBe(409);
    expect(taken.json.code).toBe("PLOT_NOT_AVAILABLE");

    const detail = await api("GET", `/orders/${created.json.id}`, { token: tokens.manager });
    expect(detail.status).toBe(200);
    expect(detail.json.order.status).toBe("booking");
    expect(detail.json.order.totalAmount).toBe(7_600_000);
    expect(detail.json.order.unitPrice).toBe(7_500_000);
    expect(detail.json.invoices.length).toBe(1);
    expect(detail.json.invoices[0].kind).toBe("full");
    expect(detail.json.invoices[0].status).toBe("issued");
    expect(detail.json.invoices[0].totalAmount).toBe(7_600_000);
    expect(detail.json.agreement).toBeNull();
    state.invoiceFull = detail.json.invoices[0];

    const plotDetail = await api("GET", `/plots/${plot.id}`, { token: tokens.manager });
    expect(plotDetail.json.plot.status).toBe("reserved");
    expect(plotDetail.json.plot.activeOrder.id).toBe(created.json.id);
  });

  test("pesanan cicilan: DP minimum, batas DP, tenor tervalidasi, dan pembulatan angsuran terakhir", async () => {
    const plot = await plotByCode("TPS-ASK-A-004");
    const customer = state.customerUji;
    const base = { plotId: plot.id, customerId: customer.id, scheme: "installment", tenor: 7 };

    const tooLow = await api("POST", "/orders", {
      token: tokens.manager,
      body: { ...base, downPayment: 700_000 },
      headers: { "idempotency-key": "test-inst-low" },
    });
    expect(tooLow.status).toBe(422);
    expect(tooLow.json.code).toBe("DOWN_PAYMENT_TOO_LOW");
    expect(tooLow.json.errors[0].path).toBe("downPayment");

    const exactMinimum = await api("POST", "/orders", {
      token: tokens.manager,
      body: { ...base, downPayment: 749_999 },
      headers: { "idempotency-key": "test-inst-low-2" },
    });
    expect(exactMinimum.status).toBe(422);

    const tooHigh = await api("POST", "/orders", {
      token: tokens.manager,
      body: { ...base, downPayment: 7_500_000 },
      headers: { "idempotency-key": "test-inst-high" },
    });
    expect(tooHigh.status).toBe(422);
    expect(tooHigh.json.code).toBe("DOWN_PAYMENT_TOO_HIGH");

    const badTenor = await api("POST", "/orders", {
      token: tokens.manager,
      body: { ...base, tenor: 37, downPayment: 5_000_000 },
      headers: { "idempotency-key": "test-inst-tenor" },
    });
    expect(badTenor.status).toBe(422);

    const created = await api("POST", "/orders", {
      token: tokens.manager,
      body: { ...base, downPayment: 5_000_000 },
      headers: { "idempotency-key": "test-inst-1" },
    });
    expect(created.status).toBe(201);
    state.orderInst = created.json;

    const detail = await api("GET", `/orders/${created.json.id}`, { token: tokens.manager });
    expect(detail.status).toBe(200);
    expect(detail.json.order.status).toBe("booking");
    expect(detail.json.agreement.downPayment).toBe(5_000_000);
    expect(detail.json.agreement.tenor).toBe(7);
    expect(detail.json.agreement.installmentAmount).toBe(357_142);
    expect(detail.json.agreement.finalInstallmentAmount).toBe(357_148);
    expect(detail.json.invoices.length).toBe(8);
    expect(detail.json.schedules.length).toBe(7);
    const amounts = detail.json.schedules.map((s: any) => s.amountDue);
    expect(amounts.slice(0, 6)).toEqual([357_142, 357_142, 357_142, 357_142, 357_142, 357_142]);
    expect(amounts[6]).toBe(357_148);
    expect(amounts.reduce((a: number, b: number) => a + b, 0)).toBe(2_500_000);
    expect(detail.json.agreement.downPayment + amounts.reduce((a: number, b: number) => a + b, 0)).toBe(7_500_000);
    state.orderInstDetail = detail.json;

    const plotDetail = await api("GET", `/plots/${plot.id}`, { token: tokens.manager });
    expect(plotDetail.json.plot.status).toBe("reserved");
  });

  test("pesanan dengan pelanggan baru dibuat sekaligus", async () => {
    const plot = await plotByCode("TPS-CMP-A-004");
    const created = await api("POST", "/orders", {
      token: tokens.manager,
      body: {
        plotId: plot.id,
        scheme: "full",
        customer: {
          fullName: "Ratna Kusuma Dewi",
          phone: "081388880001",
          email: "ratna.kusuma@contoh.id",
          provinceId: 73,
          cityId: 7371,
          districtId: 7371120,
          emergencyContacts: [{ name: "Bayu Pratama", phone: "081388880002", relationshipId: 1 }],
        },
      },
      headers: { "idempotency-key": "test-inline-customer" },
    });
    expect(created.status).toBe(201);
    const detail = await api("GET", `/orders/${created.json.id}`, { token: tokens.manager });
    expect(detail.json.order.customer.fullName).toBe("Ratna Kusuma Dewi");
    expect(detail.json.order.customer.code).toMatch(/^CUS-\d{6}$/);
    expect(detail.json.invoices[0].totalAmount).toBe(7_500_000);
  });
});

describe("pembayaran, verifikasi, dan void", () => {
  test("aturan tagihan penuh: parsial dan overpayment ditolak, manager hanya mencatat pending, finance mengonfirmasi", async () => {
    const invoiceId = state.invoiceFull.id;
    const total = state.invoiceFull.totalAmount;

    const partial = await api("POST", `/invoices/${invoiceId}/payments`, {
      token: tokens.finance,
      body: { amount: 1_000_000, paymentMethodId: state.transferMethodId },
      headers: { "idempotency-key": "test-pay-full-partial" },
    });
    expect(partial.status).toBe(422);
    expect(partial.json.code).toBe("PARTIAL_NOT_ALLOWED");

    const over = await api("POST", `/invoices/${invoiceId}/payments`, {
      token: tokens.finance,
      body: { amount: total + 1, paymentMethodId: state.transferMethodId },
      headers: { "idempotency-key": "test-pay-full-over" },
    });
    expect(over.status).toBe(422);
    expect(over.json.code).toBe("OVERPAYMENT");

    const noKey = await api("POST", `/invoices/${invoiceId}/payments`, {
      token: tokens.manager,
      body: { amount: total, paymentMethodId: state.transferMethodId },
    });
    expect(noKey.status).toBe(422);
    expect(noKey.json.errors.some((e: any) => e.path === "idempotency-key")).toBe(true);

    const futureDate = await api("POST", `/invoices/${invoiceId}/payments`, {
      token: tokens.manager,
      body: { amount: total, paymentMethodId: state.transferMethodId, paidAt: addDays(state.today, 2) },
      headers: { "idempotency-key": "test-pay-full-future" },
    });
    expect(futureDate.status).toBe(422);
    expect(futureDate.json.code).toBe("PAYMENT_DATE_IN_FUTURE");

    const pending = await api("POST", `/invoices/${invoiceId}/payments`, {
      token: tokens.manager,
      body: { amount: total, paymentMethodId: state.transferMethodId, reference: "TRF-UJI-001", status: "confirmed" },
      headers: { "idempotency-key": "test-pay-full-mgr" },
    });
    expect(pending.status).toBe(201);
    expect(pending.json.status).toBe("pending");
    state.paymentFullPending = pending.json;

    const afterPending = await api("GET", `/invoices/${invoiceId}`, { token: tokens.finance });
    expect(afterPending.json.invoice.status).toBe("issued");
    expect(afterPending.json.invoice.paidAmount).toBe(0);
    expect(afterPending.json.payments.length).toBe(1);
    expect(afterPending.json.payments[0].status).toBe("pending");

    const managerConfirm = await api("POST", `/payments/${pending.json.id}/confirm`, { token: tokens.manager });
    expect(managerConfirm.status).toBe(403);

    const confirmed = await api("POST", `/payments/${pending.json.id}/confirm`, { token: tokens.finance });
    expect(confirmed.status).toBe(200);
    expect(confirmed.json.status).toBe("confirmed");

    const invoice = await api("GET", `/invoices/${invoiceId}`, { token: tokens.finance });
    expect(invoice.json.invoice.status).toBe("paid");
    expect(invoice.json.invoice.paidAmount).toBe(total);
    expect(invoice.json.invoice.paidAt).toBeTruthy();

    const order = await api("GET", `/orders/${state.orderFull.id}`, { token: tokens.manager });
    expect(order.json.order.status).toBe("completed");
    expect(order.json.order.completedAt).toBeTruthy();
    expect(order.json.invoices[0].status).toBe("paid");
    expect(order.json.payments[0].status).toBe("confirmed");

    const plot = await api("GET", `/plots/${state.orderFull.plot?.id ?? order.json.order.plot.id}`, { token: tokens.manager });
    expect(plot.json.plot.status).toBe("sold");

    const confirmAgain = await api("POST", `/payments/${pending.json.id}/confirm`, { token: tokens.finance });
    expect(confirmAgain.status).toBe(409);
    expect(confirmAgain.json.code).toBe("PAYMENT_NOT_PENDING");

    const onPaid = await api("POST", `/invoices/${invoiceId}/payments`, {
      token: tokens.finance,
      body: { amount: 1, paymentMethodId: state.cashMethodId },
      headers: { "idempotency-key": "test-pay-paid" },
    });
    expect(onPaid.status).toBe(409);
    expect(onPaid.json.code).toBe("INVOICE_NOT_PAYABLE");

    const replay = await api("POST", `/invoices/${invoiceId}/payments`, {
      token: tokens.manager,
      body: { amount: total, paymentMethodId: state.transferMethodId, reference: "TRF-UJI-001", status: "confirmed" },
      headers: { "idempotency-key": "test-pay-full-mgr" },
    });
    expect(replay.status).toBe(200);
    expect(replay.json.replayed).toBe(true);
    expect(replay.json.id).toBe(pending.json.id);

    const conflict = await api("POST", `/invoices/${invoiceId}/payments`, {
      token: tokens.manager,
      body: { amount: total, paymentMethodId: state.transferMethodId, reference: "TRF-BEDA" },
      headers: { "idempotency-key": "test-pay-full-mgr" },
    });
    expect(conflict.status).toBe(409);
    expect(conflict.json.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  test("cicilan: DP penuh, angsuran parsial, overpayment memperhitungkan pending, lalu pelunasan", async () => {
    const orderId = state.orderInst.id;
    let detail = (await api("GET", `/orders/${orderId}`, { token: tokens.manager })).json;
    const dpInvoice = detail.invoices.find((inv: any) => inv.kind === "down_payment");
    const inst1 = detail.invoices.find((inv: any) => inv.kind === "installment" && inv.installmentNo === 1);
    const inst2 = detail.invoices.find((inv: any) => inv.kind === "installment" && inv.installmentNo === 2);
    state.inst1 = inst1;
    state.inst2 = inst2;

    const dpPartial = await api("POST", `/invoices/${dpInvoice.id}/payments`, {
      token: tokens.finance,
      body: { amount: 4_999_000, paymentMethodId: state.transferMethodId },
      headers: { "idempotency-key": "test-inst-dp-partial" },
    });
    expect(dpPartial.status).toBe(422);
    expect(dpPartial.json.code).toBe("PARTIAL_NOT_ALLOWED");

    const dpRecorded = await api("POST", `/invoices/${dpInvoice.id}/payments`, {
      token: tokens.manager,
      body: { amount: 5_000_000, paymentMethodId: state.transferMethodId, reference: "TRF-INST-DP" },
      headers: { "idempotency-key": "test-inst-dp" },
    });
    expect(dpRecorded.status).toBe(201);
    const dpConfirmed = await api("POST", `/payments/${dpRecorded.json.id}/confirm`, { token: tokens.finance });
    expect(dpConfirmed.status).toBe(200);

    detail = (await api("GET", `/orders/${orderId}`, { token: tokens.manager })).json;
    expect(detail.order.status).toBe("active");
    const dpAfter = detail.invoices.find((inv: any) => inv.id === dpInvoice.id);
    expect(dpAfter.status).toBe("paid");
    expect(detail.agreement.status).toBe("active");

    const partial = await api("POST", `/invoices/${inst1.id}/payments`, {
      token: tokens.finance,
      body: { amount: 100_000, paymentMethodId: state.cashMethodId },
      headers: { "idempotency-key": "test-inst1-part" },
    });
    expect(partial.status).toBe(201);
    expect(partial.json.status).toBe("confirmed");
    let inv1 = await api("GET", `/invoices/${inst1.id}`, { token: tokens.finance });
    expect(inv1.json.invoice.status).toBe("partially_paid");
    expect(inv1.json.invoice.paidAmount).toBe(100_000);

    const overRemaining = await api("POST", `/invoices/${inst1.id}/payments`, {
      token: tokens.finance,
      body: { amount: 257_143, paymentMethodId: state.transferMethodId },
      headers: { "idempotency-key": "test-inst1-over" },
    });
    expect(overRemaining.status).toBe(422);
    expect(overRemaining.json.code).toBe("OVERPAYMENT");

    const rest = await api("POST", `/invoices/${inst1.id}/payments`, {
      token: tokens.finance,
      body: { amount: 257_142, paymentMethodId: state.transferMethodId },
      headers: { "idempotency-key": "test-inst1-rest" },
    });
    expect(rest.status).toBe(201);
    inv1 = await api("GET", `/invoices/${inst1.id}`, { token: tokens.finance });
    expect(inv1.json.invoice.status).toBe("paid");
    expect(inv1.json.invoice.remaining).toBe(0);

    // Pending milik manager mengurangi sisa yang boleh dicatat finance.
    const inst2Pending = await api("POST", `/invoices/${inst2.id}/payments`, {
      token: tokens.manager,
      body: { amount: inst2.totalAmount, paymentMethodId: state.transferMethodId },
      headers: { "idempotency-key": "test-inst2-mgr" },
    });
    expect(inst2Pending.status).toBe(201);
    expect(inst2Pending.json.status).toBe("pending");

    const blockedByPending = await api("POST", `/invoices/${inst2.id}/payments`, {
      token: tokens.finance,
      body: { amount: inst2.totalAmount, paymentMethodId: state.transferMethodId },
      headers: { "idempotency-key": "test-inst2-fin" },
    });
    expect(blockedByPending.status).toBe(422);
    expect(blockedByPending.json.code).toBe("OVERPAYMENT");

    const rejected = await api("POST", `/payments/${inst2Pending.json.id}/reject`, {
      token: tokens.finance,
      body: { reason: "Referensi transfer belum sesuai mutasi bank." },
    });
    expect(rejected.status).toBe(200);
    expect(rejected.json.status).toBe("rejected");
    const rejectAgain = await api("POST", `/payments/${inst2Pending.json.id}/reject`, {
      token: tokens.finance,
      body: { reason: "Sudah ditolak sebelumnya." },
    });
    expect(rejectAgain.status).toBe(409);
    expect(rejectAgain.json.code).toBe("PAYMENT_NOT_PENDING");

    const inst2Paid = await api("POST", `/invoices/${inst2.id}/payments`, {
      token: tokens.finance,
      body: { amount: inst2.totalAmount, paymentMethodId: state.transferMethodId },
      headers: { "idempotency-key": "test-inst2-fin2" },
    });
    expect(inst2Paid.status).toBe(201);
    const inst2Detail = await api("GET", `/invoices/${inst2.id}`, { token: tokens.finance });
    expect(inst2Detail.json.invoice.status).toBe("paid");
    state.inst2PaymentId = inst2Paid.json.id;
  });

  test("void pembayaran mengembalikan status tagihan dan pesanan", async () => {
    const voided = await api("POST", `/payments/${state.inst2PaymentId}/void`, {
      token: tokens.finance,
      body: { reason: "Salah mencatat nominal angsuran." },
    });
    expect(voided.status).toBe(200);
    expect(voided.json.status).toBe("voided");

    const invoice = await api("GET", `/invoices/${state.inst2.id}`, { token: tokens.finance });
    expect(invoice.json.invoice.status).toBe("issued");
    expect(invoice.json.invoice.paidAmount).toBe(0);
    expect(invoice.json.invoice.remaining).toBe(state.inst2.totalAmount);

    const order = await api("GET", `/orders/${state.orderInst.id}`, { token: tokens.manager });
    expect(order.json.order.status).toBe("active");

    const again = await api("POST", `/payments/${state.inst2PaymentId}/void`, {
      token: tokens.finance,
      body: { reason: "Coba void ulang." },
    });
    expect(again.status).toBe(409);
    expect(again.json.code).toBe("PAYMENT_NOT_CONFIRMED");

    const managerVoid = await api("POST", `/payments/${state.inst2PaymentId}/void`, {
      token: tokens.manager,
      body: { reason: "Manager tidak boleh." },
    });
    expect(managerVoid.status).toBe(403);
  });

  test("void tagihan: tagihan berpembayaran terkonfirmasi ditolak, tagihan angsuran tanpa pembayaran bisa di-void", async () => {
    const order = (await api("GET", `/orders/${state.orderInst.id}`, { token: tokens.finance })).json;
    const dpInvoice = order.invoices.find((inv: any) => inv.kind === "down_payment");
    const rejected = await api("POST", `/invoices/${dpInvoice.id}/void`, {
      token: tokens.finance,
      body: { reason: "Tidak boleh karena ada pembayaran." },
    });
    expect(rejected.status).toBe(409);
    expect(rejected.json.code).toBe("PAYMENT_EXISTS");

    const voided = await api("POST", `/invoices/${state.inst2.id}/void`, {
      token: tokens.finance,
      body: { reason: "Tagihan angsuran ganda, diterbitkan ulang manual." },
    });
    expect(voided.status).toBe(200);
    expect(voided.json.status).toBe("void");

    const payVoid = await api("POST", `/invoices/${state.inst2.id}/payments`, {
      token: tokens.finance,
      body: { amount: 1_000, paymentMethodId: state.cashMethodId },
      headers: { "idempotency-key": "test-pay-void-invoice" },
    });
    expect(payVoid.status).toBe(409);
    expect(payVoid.json.code).toBe("INVOICE_NOT_PAYABLE");

    const after = await api("GET", `/orders/${state.orderInst.id}`, { token: tokens.finance });
    expect(after.json.order.status).toBe("active");
    state.orderInstDetail = after.json;
  });

  test("pembatalan pesanan: alasan wajib, pesanan berbayar ditolak, booking tanpa bayaran mengembalikan kavling", async () => {
    const plot = await plotByCode("TPS-ASK-A-005");
    const created = await api("POST", "/orders", {
      token: tokens.manager,
      body: { plotId: plot.id, customerId: state.customerUji.id, scheme: "full" },
      headers: { "idempotency-key": "test-cancel-1" },
    });
    expect(created.status).toBe(201);
    const orderId = created.json.id;

    const noReason = await api("POST", `/orders/${orderId}/cancel`, { token: tokens.manager, body: {} });
    expect(noReason.status).toBe(422);

    const paidCancel = await api("POST", `/orders/${state.orderFull.id}/cancel`, {
      token: tokens.manager,
      body: { reason: "Pesanan sudah dibayar tidak boleh dibatalkan." },
    });
    expect(paidCancel.status).toBe(409);
    expect(paidCancel.json.code).toBe("PAYMENT_EXISTS");

    const cancelled = await api("POST", `/orders/${orderId}/cancel`, {
      token: tokens.manager,
      body: { reason: "Calon pembeli mengurungkan niat." },
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.json.status).toBe("cancelled");

    const detail = await api("GET", `/orders/${orderId}`, { token: tokens.manager });
    expect(detail.json.order.status).toBe("cancelled");
    expect(detail.json.order.cancelReason).toBe("Calon pembeli mengurungkan niat.");
    expect(detail.json.invoices[0].status).toBe("void");
    const plotAfter = await api("GET", `/plots/${plot.id}`, { token: tokens.manager });
    expect(plotAfter.json.plot.status).toBe("available");

    const cancelAgain = await api("POST", `/orders/${orderId}/cancel`, {
      token: tokens.manager,
      body: { reason: "Coba batalkan lagi." },
    });
    expect(cancelAgain.status).toBe(409);
    expect(cancelAgain.json.code).toBe("ORDER_NOT_ACTIVE");
  });
});

describe("permintaan booking & konversi", () => {
  test("permintaan dapat diubah statusnya dan dikonversi menjadi pesanan", async () => {
    const contacted = await api("PATCH", `/requests/${state.publicRequestId}`, {
      token: tokens.manager,
      body: { status: "contacted" },
    });
    expect(contacted.status).toBe(200);
    expect(contacted.json.status).toBe("contacted");

    const invalidStatus = await api("PATCH", `/requests/${state.publicRequestId}`, {
      token: tokens.manager,
      body: { status: "converted" },
    });
    expect(invalidStatus.status).toBe(422);

    const plot = await plotByCode("TPS-CMP-A-006");
    const order = await api("POST", "/orders", {
      token: tokens.manager,
      body: { plotId: plot.id, customerId: state.customerUji.id, scheme: "full", requestId: state.publicRequestId },
      headers: { "idempotency-key": "test-request-convert" },
    });
    expect(order.status).toBe(201);

    const list = await api("GET", "/requests", { token: tokens.manager });
    const converted = list.json.items.find((item: any) => item.id === state.publicRequestId);
    expect(converted.status).toBe("converted");
    expect(converted.convertedOrder.id).toBe(order.json.id);
    expect(list.json.counts.converted).toBeGreaterThanOrEqual(2);

    const locked = await api("PATCH", `/requests/${state.publicRequestId}`, {
      token: tokens.manager,
      body: { status: "closed" },
    });
    expect(locked.status).toBe(409);
    expect(locked.json.code).toBe("REQUEST_ALREADY_CONVERTED");

    const detail = await api("GET", `/orders/${order.json.id}`, { token: tokens.manager });
    expect(detail.json.order.requestId).toBe(state.publicRequestId);
  });
});

describe("sapuan billing (worker job)", () => {
  test("booking lewat batas waktu menjadi expired dan kavling kembali tersedia", async () => {
    const plot = await plotByCode("TPS-CMP-A-007");
    const created = await api("POST", "/orders", {
      token: tokens.manager,
      body: { plotId: plot.id, customerId: state.customerUji.id, scheme: "full" },
      headers: { "idempotency-key": "test-expire-1" },
    });
    expect(created.status).toBe(201);
    const orderId = created.json.id;
    await sql`update orders set expires_at = now() - interval '1 hour' where id = ${orderId}`;
    await sql`update invoices set due_date = ${addDays(state.today, -1)}::date where order_id = ${orderId}`;

    const sweep = await runBillingSweep();
    expect(sweep.expiredBookings).toBeGreaterThanOrEqual(1);

    const detail = await api("GET", `/orders/${orderId}`, { token: tokens.manager });
    expect(detail.json.order.status).toBe("expired");
    expect(detail.json.invoices[0].status).toBe("void");
    const plotAfter = await api("GET", `/plots/${plot.id}`, { token: tokens.manager });
    expect(plotAfter.json.plot.status).toBe("available");

    const second = await runBillingSweep();
    expect(second.expiredBookings).toBe(0);
  });

  test("invoice lewat jatuh tempo menjadi overdue, agreement dan jadwal ikut diperbarui, idempoten", async () => {
    const detail = (await api("GET", `/orders/${state.orderInst.id}`, { token: tokens.finance })).json;
    const target = detail.invoices.find((inv: any) => inv.kind === "installment" && inv.installmentNo === 3);
    expect(target.status).toBe("issued");
    await sql`update invoices set due_date = ${addDays(state.today, -2)}::date where id = ${target.id}`;
    await sql`update installment_schedules set due_date = ${addDays(state.today, -2)}::date where invoice_id = ${target.id}`;

    const sweep = await runBillingSweep();
    expect(sweep.overdueInvoices).toBeGreaterThanOrEqual(1);

    const invoice = await api("GET", `/invoices/${target.id}`, { token: tokens.finance });
    expect(invoice.json.invoice.status).toBe("overdue");
    expect(invoice.json.invoice.daysOverdue).toBe(2);

    const after = (await api("GET", `/orders/${state.orderInst.id}`, { token: tokens.finance })).json;
    const schedule = after.schedules.find((s: any) => s.installmentNo === 3);
    expect(schedule.status).toBe("overdue");
    expect(after.agreement.status).toBe("overdue");
    expect(after.order.status).toBe("active");

    const second = await runBillingSweep();
    expect(second.overdueInvoices).toBe(0);
    const still = await api("GET", `/invoices/${target.id}`, { token: tokens.finance });
    expect(still.json.invoice.status).toBe("overdue");
  });
});

describe("pengguna, pengaturan, laporan, dan audit", () => {
  test("manajemen pengguna menghormati peran developer, owner, dan proteksi akun", async () => {
    const financeList = await api("GET", "/users", { token: tokens.finance });
    expect(financeList.status).toBe(403);

    const ownerList = await api("GET", "/users", { token: tokens.owner });
    expect(ownerList.status).toBe(200);
    const developer = ownerList.json.items.find((user: any) => user.role === "developer");
    expect(developer.email).toBe("nuxtcraft@gmail.com");
    expect(ownerList.json.items.length).toBeGreaterThanOrEqual(4);

    const ownerCreateDev = await api("POST", "/users", {
      token: tokens.owner,
      body: { name: "Developer Lain", email: "dev.lain@pusarasejahtera.id", password: "RahasiaSekali1!", role: "developer" },
    });
    expect(ownerCreateDev.status).toBe(403);

    const ownerTouchDev = await api("PATCH", `/users/${developer.id}`, { token: tokens.owner, body: { isActive: false } });
    expect(ownerTouchDev.status).toBe(403);

    const developerTouchDev = await api("PATCH", `/users/${developer.id}`, { token: tokens.developer, body: { role: "manager" } });
    expect(developerTouchDev.status).toBe(409);
    expect(developerTouchDev.json.code).toBe("CANNOT_MODIFY_SELF");

    const createdManager = await api("POST", "/users", {
      token: tokens.owner,
      body: { name: "Petugas Baru", email: "petugas.baru@pusarasejahtera.id", password: "PetugasBaru2026!", role: "manager" },
    });
    expect(createdManager.status).toBe(201);
    const managerLogin = await login("petugas.baru@pusarasejahtera.id", "PetugasBaru2026!");
    expect(managerLogin.status).toBe(200);
    const newManagerToken = managerLogin.json.token;

    const reset = await api("PATCH", `/users/${createdManager.json.id}`, {
      token: tokens.owner,
      body: { password: "PasswordBaru2026!" },
    });
    expect(reset.status).toBe(200);
    expect((await api("GET", "/auth/me", { token: newManagerToken })).status).toBe(401);
    expect((await login("petugas.baru@pusarasejahtera.id", "PetugasBaru2026!")).status).toBe(401);
    expect((await login("petugas.baru@pusarasejahtera.id", "PasswordBaru2026!")).status).toBe(200);

    const createdFinance = await api("POST", "/users", {
      token: tokens.developer,
      body: { name: "Staf Keuangan Baru", email: "finance.baru@pusarasejahtera.id", password: "FinanceBaru2026!", role: "finance" },
    });
    expect(createdFinance.status).toBe(201);
    const deactivated = await api("PATCH", `/users/${createdFinance.json.id}`, {
      token: tokens.developer,
      body: { isActive: false },
    });
    expect(deactivated.status).toBe(200);
    expect(deactivated.json.isActive).toBe(false);
    expect((await login("finance.baru@pusarasejahtera.id", "FinanceBaru2026!")).status).toBe(401);
  });

  test("profil lokasi: manager hanya baca, owner mengubah dengan validasi", async () => {
    const read = await api("GET", "/site", { token: tokens.manager });
    expect(read.status).toBe(200);
    expect(read.json.site.name).toBe("Taman Pemakaman Pusara Sejahtera");
    expect(read.json.banks.length).toBe(2);

    const forbidden = await api("PUT", "/site", {
      token: tokens.manager,
      body: { name: "Diubah Manager", address: "Jl. Tidak Boleh" },
    });
    expect(forbidden.status).toBe(403);

    const invalid = await api("PUT", "/site", {
      token: tokens.owner,
      body: { name: "Nama", address: "Alamat Uji", website: "ftp://salah", timezone: "Mars/Olympus" },
    });
    expect(invalid.status).toBe(422);
    expect(invalid.json.errors.some((e: any) => e.path === "website")).toBe(true);
    expect(invalid.json.errors.some((e: any) => e.path === "timezone")).toBe(true);

    const updated = await api("PUT", "/site", {
      token: tokens.owner,
      body: {
        name: "Taman Pemakaman Pusara Sejahtera",
        address: read.json.site.address,
        phone: "0411-8899-210",
        email: "layanan@pusarasejahtera.id",
        website: "https://pusarasejahtera.id",
        description: "Profil lokasi diperbarui melalui pengujian integrasi.",
        timezone: "Asia/Makassar",
      },
    });
    expect(updated.status).toBe(200);
    expect(updated.json.site.description).toContain("pengujian integrasi");

    const ref = await api("GET", "/reference", { token: tokens.owner });
    const bca = ref.json.banks.find((bank: any) => bank.short_name === "BCA");
    const addedBank = await api("POST", "/site/banks", {
      token: tokens.owner,
      body: { bankId: bca.id, accountNumber: "1234567890", accountHolder: "Yayasan Pusara Sejahtera" },
    });
    expect(addedBank.status).toBe(201);
    expect(addedBank.json.isPrimary).toBe(false);
    const removedBank = await api("DELETE", `/site/banks/${addedBank.json.id}`, { token: tokens.owner });
    expect(removedBank.status).toBe(200);
  });

  test("dashboard merangkum metrik setelah transaksi uji", async () => {
    const res = await api("GET", "/dashboard", { token: tokens.manager });
    expect(res.status).toBe(200);
    expect(res.json.metrics.totalPlots).toBe(163);
    expect(res.json.metrics.soldPlots).toBe(8);
    expect(res.json.metrics.availablePlots).toBeGreaterThan(100);
    expect(res.json.clusters.length).toBe(5);
    expect(res.json.revenueTrend.length).toBe(6);
    expect(res.json.metrics.revenueMonth).toBeGreaterThan(0);
  });

  test("laporan ringkasan dan ekspor CSV", async () => {
    const summary = await api("GET", `/reports/summary?from=${addDays(state.today, -60)}&to=${state.today}`, {
      token: tokens.finance,
    });
    expect(summary.status).toBe(200);
    expect(summary.json.period.to).toBe(state.today);
    expect(summary.json.summary.revenue).toBeGreaterThan(0);
    expect(summary.json.byMethod.length).toBeGreaterThan(0);
    expect(summary.json.aging.current + summary.json.aging.days1to30).toBeGreaterThan(0);

    const badRange = await api("GET", `/reports/summary?from=${state.today}&to=${addDays(state.today, -5)}`, {
      token: tokens.finance,
    });
    expect(badRange.status).toBe(422);

    const csv = await api("GET", `/reports/export?type=invoices&from=${addDays(state.today, -90)}&to=${state.today}`, {
      token: tokens.finance,
    });
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toContain("pusara-invoices-");
    expect(csv.text.charCodeAt(0)).toBe(0xfeff);
    expect(csv.text).toContain("Kode Tagihan");
    expect(csv.text).toContain("Kode Pesanan");

    const csvPayments = await api("GET", `/reports/export?type=payments&status=confirmed`, { token: tokens.finance });
    expect(csvPayments.status).toBe(200);
    expect(csvPayments.text).toContain("Kode Pembayaran");
    expect(csvPayments.text).toContain("confirmed");

    const invalidExport = await api("GET", "/reports/export?type=lain", { token: tokens.finance });
    expect(invalidExport.status).toBe(422);
  });

  test("audit log hanya untuk peran keuangan dan developer", async () => {
    const forbidden = await api("GET", "/audit-logs", { token: tokens.manager });
    expect(forbidden.status).toBe(403);

    const logs = await api("GET", "/audit-logs?limit=100", { token: tokens.finance });
    expect(logs.status).toBe(200);
    const actions = logs.json.items.map((item: any) => item.action);
    expect(actions).toContain("order.created");
    expect(actions).toContain("payment.confirmed");
    expect(actions).toContain("payment.voided");
    expect(actions).toContain("invoice.voided");
    expect(actions).toContain("customer.created");

    const filtered = await api("GET", "/audit-logs?entityType=payment&limit=10", { token: tokens.developer });
    expect(filtered.status).toBe(200);
    expect(filtered.json.items.every((item: any) => item.entityType === "payment")).toBe(true);
    const badLimit = await api("GET", "/audit-logs?limit=999", { token: tokens.finance });
    expect(badLimit.status).toBe(422);
  });
});

describe("pengaturan akun & two-factor authentication", () => {
  const initialPassword = "Rahasia2026!";
  const nextPassword = "BaruRahasia2026!";
  let email = "rina.uji@pusarasejahtera.id";
  let token = "";
  let secret = "";
  let recoveryCodes: string[] = [];

  test("developer membuat akun staf untuk pengujian", async () => {
    const created = await api("POST", "/users", {
      token: tokens.developer,
      body: { name: "Rina Pratama", email, password: initialPassword, role: "manager" },
    });
    expect(created.status).toBe(201);
    expect(created.json.role).toBe("manager");
  });

  test("profil akun dapat dibaca dan diperbarui tanpa membocorkan rahasia", async () => {
    const first = await login(email, initialPassword);
    expect(first.status).toBe(200);
    token = first.json.token;
    expect(first.json.user.email).toBe(email);

    const profile = await api("GET", "/auth/profile", { token });
    expect(profile.status).toBe(200);
    expect(profile.json.profile.name).toBe("Rina Pratama");
    expect(profile.json.profile.email).toBe(email);
    expect(profile.json.profile.password_hash).toBeUndefined();
    expect(profile.json.twoFactor.enabled).toBe(false);
    expect(profile.json.twoFactor.recoveryCodesRemaining).toBe(0);

    const updated = await api("PATCH", "/auth/profile", {
      token,
      body: { name: "Rina Pratama Putri" },
    });
    expect(updated.status).toBe(200);
    expect(updated.json.profile.name).toBe("Rina Pratama Putri");

    const me = await api("GET", "/auth/me", { token });
    expect(me.json.user.name).toBe("Rina Pratama Putri");

    const duplicate = await api("PATCH", "/auth/profile", {
      token,
      body: { email: "pemilik@pusarasejahtera.id" },
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.json.code).toBe("EMAIL_TAKEN");

    const newEmail = "rina.putri@pusarasejahtera.id";
    const changedEmail = await api("PATCH", "/auth/profile", { token, body: { email: newEmail } });
    expect(changedEmail.status).toBe(200);
    expect(changedEmail.json.profile.email).toBe(newEmail);
    email = newEmail;
  });

  test("ganti kata sandi memverifikasi kata sandi saat ini dan mencabut sesi lain", async () => {
    const second = await login(email, initialPassword);
    expect(second.status).toBe(200);
    const otherToken = second.json.token;

    const wrongCurrent = await api("POST", "/auth/password", {
      token,
      body: { currentPassword: "salah-sekali", newPassword: nextPassword, confirmPassword: nextPassword },
    });
    expect(wrongCurrent.status).toBe(422);
    expect(wrongCurrent.json.errors.some((item: any) => item.path === "currentPassword")).toBe(true);

    const mismatch = await api("POST", "/auth/password", {
      token,
      body: { currentPassword: initialPassword, newPassword: nextPassword, confirmPassword: "berbeda123" },
    });
    expect(mismatch.status).toBe(422);
    expect(mismatch.json.errors.some((item: any) => item.path === "confirmPassword")).toBe(true);

    const ok = await api("POST", "/auth/password", {
      token,
      body: { currentPassword: initialPassword, newPassword: nextPassword, confirmPassword: nextPassword },
    });
    expect(ok.status).toBe(200);
    expect(ok.json.ok).toBe(true);

    expect((await api("GET", "/auth/me", { token })).status).toBe(200);
    expect((await api("GET", "/auth/me", { token: otherToken })).status).toBe(401);
    expect((await login(email, initialPassword)).status).toBe(401);
    const relogin = await login(email, nextPassword);
    expect(relogin.status).toBe(200);
    token = relogin.json.token;
  });

  test("setup 2FA memerlukan kata sandi dan menghasilkan QR SVG", async () => {
    const wrong = await api("POST", "/auth/2fa/setup", { token, body: { password: "salah-sekali" } });
    expect(wrong.status).toBe(422);
    expect(wrong.json.errors.some((item: any) => item.path === "password")).toBe(true);

    const setup = await api("POST", "/auth/2fa/setup", { token, body: { password: nextPassword } });
    expect(setup.status).toBe(200);
    expect(setup.json.secret).toMatch(/^[A-Z2-7]{16,}$/);
    expect(setup.json.otpauthUrl).toStartWith("otpauth://totp/Pusara:");
    expect(setup.json.otpauthUrl).toContain(`secret=${setup.json.secret}`);
    expect(setup.json.qrSvg).toContain("<svg");
    expect(setup.json.issuer).toBe("Pusara");
    secret = setup.json.secret;
  });

  test("enable 2FA memverifikasi kode 6 digit dan menghasilkan 8 recovery codes", async () => {
    const wrongCode = await api("POST", "/auth/2fa/enable", { token, body: { code: "abcdef" } });
    expect(wrongCode.status).toBe(422);

    const currentCode = totpCode(secret, currentTotpStep());
    const wrong = await api("POST", "/auth/2fa/enable", {
      token,
      body: { code: currentCode === "000000" ? "111111" : "000000" },
    });
    expect(wrong.status).toBe(422);
    expect(wrong.json.errors.some((item: any) => item.path === "code")).toBe(true);

    const enabled = await api("POST", "/auth/2fa/enable", { token, body: { code: currentCode } });
    expect(enabled.status).toBe(200);
    expect(enabled.json.enabled).toBe(true);
    expect(enabled.json.recoveryCodes).toHaveLength(8);
    recoveryCodes = enabled.json.recoveryCodes;
    expect(recoveryCodes[0]).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const profile = await api("GET", "/auth/profile", { token });
    expect(profile.json.twoFactor.enabled).toBe(true);
    expect(profile.json.twoFactor.recoveryCodesRemaining).toBe(8);
  });

  test("login meminta verifikasi 2FA, menolak replay, dan menerima recovery code", async () => {
    const challenged = await login(email, nextPassword);
    expect(challenged.status).toBe(200);
    expect(challenged.json.twoFactorRequired).toBe(true);
    expect(challenged.json.challengeToken).toBeTruthy();
    expect(challenged.json.user).toBeUndefined();
    expect(challenged.headers.get("set-cookie")).toBeNull();

    const bad = await api("POST", "/auth/2fa/verify", {
      body: { challengeToken: challenged.json.challengeToken, code: "000000" },
    });
    expect(bad.status).toBe(401);

    const fresh = await login(email, nextPassword);
    const nextStep = currentTotpStep() + 1;
    const verified = await api("POST", "/auth/2fa/verify", {
      body: { challengeToken: fresh.json.challengeToken, code: totpCode(secret, nextStep) },
    });
    expect(verified.status).toBe(200);
    expect(verified.json.user.email).toBe(email);
    expect(verified.json.token).toBeTruthy();
    token = verified.json.token;

    const replayLogin = await login(email, nextPassword);
    const replay = await api("POST", "/auth/2fa/verify", {
      body: { challengeToken: replayLogin.json.challengeToken, code: totpCode(secret, nextStep) },
    });
    expect(replay.status).toBe(401);
    expect(replay.json.code).toBe("INVALID_TWO_FACTOR_CODE");

    const recoveryLogin = await login(email, nextPassword);
    const usedCode = recoveryCodes[0].toLowerCase();
    const withRecovery = await api("POST", "/auth/2fa/verify", {
      body: { challengeToken: recoveryLogin.json.challengeToken, code: usedCode },
    });
    expect(withRecovery.status).toBe(200);
    expect(withRecovery.json.user.email).toBe(email);
    token = withRecovery.json.token;

    const remaining = await api("GET", "/auth/2fa/recovery-codes", { token });
    expect(remaining.status).toBe(200);
    expect(remaining.json.remaining).toBe(7);
    expect(remaining.json.codes).not.toContain(recoveryCodes[0]);

    const reused = await login(email, nextPassword);
    const reusedRecovery = await api("POST", "/auth/2fa/verify", {
      body: { challengeToken: reused.json.challengeToken, code: recoveryCodes[0] },
    });
    expect(reusedRecovery.status).toBe(401);

    const expired = await api("POST", "/auth/2fa/verify", { body: { challengeToken: "token-tidak-ada", code: "123456" } });
    expect(expired.status).toBe(401);
    expect(expired.json.code).toBe("TWO_FACTOR_CHALLENGE_EXPIRED");
  });

  test("recovery codes dapat dibuat ulang dan 2FA dapat dinonaktifkan dengan kata sandi", async () => {
    const wrong = await api("POST", "/auth/2fa/recovery-codes/regenerate", { token, body: { password: "salah" } });
    expect(wrong.status).toBe(422);

    const regenerated = await api("POST", "/auth/2fa/recovery-codes/regenerate", {
      token,
      body: { password: nextPassword },
    });
    expect(regenerated.status).toBe(200);
    expect(regenerated.json.recoveryCodes).toHaveLength(8);
    expect(regenerated.json.recoveryCodes).not.toEqual(recoveryCodes);

    const listed = await api("GET", "/auth/2fa/recovery-codes", { token });
    expect(listed.json.remaining).toBe(8);
    expect(listed.json.codes).toEqual(regenerated.json.recoveryCodes);

    const disableWrong = await api("POST", "/auth/2fa/disable", { token, body: { password: "salah" } });
    expect(disableWrong.status).toBe(422);

    const disabled = await api("POST", "/auth/2fa/disable", { token, body: { password: nextPassword } });
    expect(disabled.status).toBe(200);
    expect(disabled.json.enabled).toBe(false);

    const noChallenge = await login(email, nextPassword);
    expect(noChallenge.status).toBe(200);
    expect(noChallenge.json.twoFactorRequired).toBeUndefined();
    expect(noChallenge.json.user.email).toBe(email);
    expect(noChallenge.headers.get("set-cookie")).toContain("psr_session=");

    const unauthenticated = await api("GET", "/auth/profile");
    expect(unauthenticated.status).toBe(401);
  });
});

describe("rate limit longgar & lockout brute force per akun", () => {
  async function clearAccountKeys(email: string) {
    await redis.del(accountFailureKey(email), accountLockKey(email), accountLevelKey(email));
  }

  test("batas global dan jaringan longgar; login dan 2FA memakai batas wajar", () => {
    expect(GLOBAL_RATE_LIMIT.limit).toBeGreaterThanOrEqual(20_000);
    expect(GLOBAL_RATE_LIMIT.windowSeconds).toBe(60);
    expect(NETWORK_RATE_LIMIT.limit).toBeGreaterThanOrEqual(3_000);
    expect(NETWORK_RATE_LIMIT.windowSeconds).toBe(60);
    expect(LOGIN_IP_LIMIT).toEqual({ limit: 10, windowSeconds: 60 });
    expect(LOGIN_IP_BURST_LIMIT).toEqual({ limit: 5, windowSeconds: 10 });
    expect(TWO_FACTOR_VERIFY_LIMIT).toEqual({ limit: 10, windowSeconds: 600 });
    expect(ACCOUNT_FAILURE_LIMIT).toBe(10);

    expect(networkIdentity("203.0.113.45")).toBe("203.0.113.0/24");
    expect(networkIdentity("::ffff:203.0.113.45")).toBe("203.0.113.0/24");
    expect(networkIdentity("2001:db8:1234:5678:9abc::1")).toBe("2001:db8:1234:5678::/64");
    expect(networkIdentity("unknown")).toBe("unknown");
  });

  test("10 kegagalan login mengunci akun 15 menit lalu 1 jam dan 24 jam, tanpa membocorkan akun", async () => {
    const email = "lockout.uji@pusarasejahtera.id";
    await clearAccountKeys(email);
    try {
      for (let i = 0; i < 9; i++) {
        const res = await login(email, "salah-terus");
        expect(res.status).toBe(401);
        expect(res.json.message).toBe("Email atau kata sandi salah.");
      }
      expect(await accountLockRemaining(email)).toBe(0);

      const tenth = await login(email, "salah-terus");
      expect(tenth.status).toBe(401);
      const firstLock = await accountLockRemaining(email);
      expect(firstLock).toBeGreaterThan(15 * 60 - 10);
      expect(firstLock).toBeLessThanOrEqual(15 * 60);

      const blocked = await login(email, "salah-terus");
      expect(blocked.status).toBe(429);
      expect(blocked.json.code).toBe("RATE_LIMITED");
      expect(blocked.json.message).toBe("Terlalu banyak percobaan masuk. Coba lagi beberapa saat lagi.");
      expect(blocked.json.message).not.toContain("pusarasejahtera");
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);

      // Lock berakhir: 10 kegagalan berikutnya menaikkan durasi ke 1 jam.
      await redis.del(accountLockKey(email));
      for (let i = 0; i < 9; i++) {
        expect((await login(email, "salah-terus")).status).toBe(401);
      }
      expect((await login(email, "salah-terus")).status).toBe(401);
      const secondLock = await accountLockRemaining(email);
      expect(secondLock).toBeGreaterThan(60 * 60 - 10);
      expect(secondLock).toBeLessThanOrEqual(60 * 60);

      // Pengulangan berikutnya menjadi 24 jam.
      await redis.del(accountLockKey(email));
      for (let i = 0; i < 9; i++) {
        expect((await login(email, "salah-terus")).status).toBe(401);
      }
      expect((await login(email, "salah-terus")).status).toBe(401);
      const thirdLock = await accountLockRemaining(email);
      expect(thirdLock).toBeGreaterThan(24 * 60 * 60 - 10);
      expect(thirdLock).toBeLessThanOrEqual(24 * 60 * 60);
    } finally {
      await clearAccountKeys(email);
    }
  });

  test("login berhasil mereset penghitung kegagalan akun", async () => {
    const email = "lockout.reset@pusarasejahtera.id";
    const password = "ResetLock2026!";
    const created = await api("POST", "/users", {
      token: tokens.developer,
      body: { name: "Uji Reset Lockout", email: email.toUpperCase(), password, role: "finance" },
    });
    expect(created.status).toBe(201);
    await clearAccountKeys(email);
    try {
      for (let i = 0; i < 9; i++) {
        expect((await login(email, "salah-terus")).status).toBe(401);
      }
      const ok = await login(email.toUpperCase(), password);
      expect(ok.status).toBe(200);
      expect(await accountLockRemaining(email)).toBe(0);

      // Setelah reset, 9 kegagalan baru belum boleh mengunci akun.
      for (let i = 0; i < 9; i++) {
        expect((await login(email, "salah-terus")).status).toBe(401);
      }
      expect(await accountLockRemaining(email)).toBe(0);
      expect((await login(email, "salah-terus")).status).toBe(401);
      expect(await accountLockRemaining(email)).toBeGreaterThan(0);
    } finally {
      await clearAccountKeys(email);
    }
  });

  test("kegagalan verifikasi 2FA ikut mengunci akun", async () => {
    const email = "lockout.2fa@pusarasejahtera.id";
    const password = "ResetLock2026!";
    await clearAccountKeys(email);
    try {
      const created = await api("POST", "/users", {
        token: tokens.developer,
        body: { name: "Uji Lockout 2FA", email, password, role: "finance" },
      });
      expect(created.status).toBe(201);
      const first = await login(email, password);
      expect(first.status).toBe(200);
      const setup = await api("POST", "/auth/2fa/setup", { token: first.json.token, body: { password } });
      expect(setup.status).toBe(200);
      const enabled = await api("POST", "/auth/2fa/enable", {
        token: first.json.token,
        body: { code: totpCode(setup.json.secret, currentTotpStep()) },
      });
      expect(enabled.status).toBe(200);

      const challenged = await login(email, password);
      expect(challenged.status).toBe(200);
      expect(challenged.json.twoFactorRequired).toBe(true);
      const challengeToken = challenged.json.challengeToken;
      for (let i = 0; i < 9; i++) {
        const bad = await api("POST", "/auth/2fa/verify", { body: { challengeToken, code: "invalid-code" } });
        expect(bad.status).toBe(401);
        expect(bad.json.code).toBe("INVALID_TWO_FACTOR_CODE");
      }
      expect(await accountLockRemaining(email)).toBe(0);
      const tenth = await api("POST", "/auth/2fa/verify", { body: { challengeToken, code: "invalid-code" } });
      expect(tenth.status).toBe(401);
      expect(await accountLockRemaining(email)).toBeGreaterThan(0);

      const lockedVerify = await api("POST", "/auth/2fa/verify", { body: { challengeToken, code: "invalid-code" } });
      expect(lockedVerify.status).toBe(429);
      expect(lockedVerify.json.code).toBe("RATE_LIMITED");
      const lockedLogin = await login(email, password);
      expect(lockedLogin.status).toBe(429);
      expect(lockedLogin.json.message).toBe("Terlalu banyak percobaan masuk. Coba lagi beberapa saat lagi.");
    } finally {
      await clearAccountKeys(email);
    }
  });
});

import { asHttpError, serverApi } from "$lib/server/api";
import type { OrderListItem, RequestsPayload } from "$lib/types";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  const sp = event.url.searchParams;
  const tab = sp.get("tab") === "permintaan" ? "permintaan" : "pesanan";
  const status = sp.get("status") ?? "";
  const q = sp.get("q") ?? "";

  const orderQs = new URLSearchParams();
  if (tab === "pesanan" && status) orderQs.set("status", status);
  if (tab === "pesanan" && q) orderQs.set("q", q);
  const requestQs = new URLSearchParams();
  if (tab === "permintaan" && status) requestQs.set("status", status);

  try {
    const [orders, requests] = await Promise.all([
      serverApi<{ items: OrderListItem[] }>(event, `/orders${orderQs.toString() ? `?${orderQs.toString()}` : ""}`),
      serverApi<RequestsPayload>(event, `/requests?${requestQs.toString() ? requestQs.toString() : "status=all"}`),
    ]);
    return { orders: orders.items, requests, filters: { tab, status, q } };
  } catch (error) {
    asHttpError(error);
  }
};

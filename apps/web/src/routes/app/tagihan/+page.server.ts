import { asHttpError, serverApi } from "$lib/server/api";
import type { InvoiceListItem } from "$lib/types";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  const sp = event.url.searchParams;
  const filters = {
    status: sp.get("status") ?? "",
    from: sp.get("from") ?? "",
    to: sp.get("to") ?? "",
    q: sp.get("q") ?? "",
  };
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) qs.set(key, value);
  }
  try {
    const result = await serverApi<{ items: InvoiceListItem[] }>(event, `/invoices${qs.toString() ? `?${qs.toString()}` : ""}`);
    return { items: result.items, filters };
  } catch (error) {
    asHttpError(error);
  }
};

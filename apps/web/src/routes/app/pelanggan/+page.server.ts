import { asHttpError, serverApi } from "$lib/server/api";
import type { CustomerListItem } from "$lib/types";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  const sp = event.url.searchParams;
  const q = sp.get("q") ?? "";
  const archived = ["active", "archived", "all"].includes(sp.get("archived") ?? "") ? (sp.get("archived") as string) : "active";
  const qs = new URLSearchParams({ archived });
  if (q) qs.set("q", q);
  try {
    const result = await serverApi<{ items: CustomerListItem[] }>(event, `/customers?${qs.toString()}`);
    return { items: result.items, filters: { q, archived } };
  } catch (error) {
    asHttpError(error);
  }
};

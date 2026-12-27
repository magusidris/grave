import { asHttpError, serverApi } from "$lib/server/api";
import type { AuditItem, ClusterItem, ReferenceData, SitePayload, UserItem } from "$lib/types";
import type { PageServerLoad } from "./$types";

const TABS = ["lokasi", "wilayah", "pengguna", "referensi"] as const;

export const load: PageServerLoad = async (event) => {
  const user = event.locals.user!;
  const isAdmin = user.role === "developer" || user.role === "owner";
  const isFinance = isAdmin || user.role === "finance";

  const requested = event.url.searchParams.get("tab") ?? "lokasi";
  const allowed = TABS.filter((tab) => {
    if (tab === "pengguna") return isAdmin;
    return true;
  });
  const tab = (allowed as readonly string[]).includes(requested) ? requested : "lokasi";

  try {
    const [site, reference, clusters] = await Promise.all([
      serverApi<SitePayload>(event, "/site"),
      serverApi<ReferenceData>(event, "/reference"),
      serverApi<{ items: ClusterItem[] }>(event, "/clusters"),
    ]);

    let users: UserItem[] = [];
    if (isAdmin) {
      const result = await serverApi<{ items: UserItem[] }>(event, "/users");
      users = result.items;
    }

    let audit: AuditItem[] = [];
    if (isFinance) {
      try {
        const result = await serverApi<{ items: AuditItem[] }>(event, "/audit-logs?limit=50");
        audit = result.items;
      } catch {
        audit = [];
      }
    }

    return { site, reference, clusters: clusters.items, users, audit, tab };
  } catch (error) {
    asHttpError(error);
  }
};

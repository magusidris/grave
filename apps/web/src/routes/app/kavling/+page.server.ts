import { asHttpError, serverApi } from "$lib/server/api";
import type { ClusterItem, PlotItem, PlotTypeItem } from "$lib/types";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  const sp = event.url.searchParams;
  const filters = {
    clusterId: sp.get("clusterId") ?? "",
    blockId: sp.get("blockId") ?? "",
    typeId: sp.get("typeId") ?? "",
    status: sp.get("status") ?? "",
    state: sp.get("state") ?? "",
    q: sp.get("q") ?? "",
  };
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) qs.set(key, value);
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";

  try {
    const [plots, clusters, plotTypes] = await Promise.all([
      serverApi<{ items: PlotItem[] }>(event, `/plots${suffix}`),
      serverApi<{ items: ClusterItem[] }>(event, "/clusters"),
      serverApi<{ items: PlotTypeItem[] }>(event, "/plot-types"),
    ]);
    return { plots: plots.items, clusters: clusters.items, plotTypes: plotTypes.items, filters };
  } catch (error) {
    asHttpError(error);
  }
};

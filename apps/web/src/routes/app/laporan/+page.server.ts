import { asHttpError, serverApi } from "$lib/server/api";
import type { ReportSummary } from "$lib/types";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  const sp = event.url.searchParams;
  const filters = { from: sp.get("from") ?? "", to: sp.get("to") ?? "" };
  const qs = new URLSearchParams();
  if (filters.from) qs.set("from", filters.from);
  if (filters.to) qs.set("to", filters.to);
  try {
    const report = await serverApi<ReportSummary>(event, `/reports/summary${qs.toString() ? `?${qs.toString()}` : ""}`);
    return { report, filters };
  } catch (error) {
    asHttpError(error);
  }
};

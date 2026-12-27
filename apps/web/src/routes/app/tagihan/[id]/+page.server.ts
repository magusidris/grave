import { asHttpError, serverApi } from "$lib/server/api";
import type { InvoiceDetail, ReferenceData, SitePayload } from "$lib/types";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  try {
    const [detail, reference, site] = await Promise.all([
      serverApi<InvoiceDetail>(event, `/invoices/${event.params.id}`),
      serverApi<ReferenceData>(event, "/reference"),
      serverApi<SitePayload>(event, "/site"),
    ]);
    return { detail, reference, site };
  } catch (error) {
    asHttpError(error);
  }
};

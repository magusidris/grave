import { asHttpError, serverApi, ServerApiError } from "$lib/server/api";
import type { CustomerDetail, CustomerListItem, PlotItem, ReferenceData, RequestItem, RequestsPayload } from "$lib/types";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  const sp = event.url.searchParams;
  const plotId = sp.get("plotId") ?? "";
  const customerId = sp.get("customerId") ?? "";
  const requestId = sp.get("requestId") ?? "";

  try {
    const [plots, customers, reference] = await Promise.all([
      serverApi<{ items: PlotItem[] }>(event, "/plots?status=available"),
      serverApi<{ items: CustomerListItem[] }>(event, "/customers?archived=active"),
      serverApi<ReferenceData>(event, "/reference"),
    ]);

    let request: RequestItem | null = null;
    if (requestId) {
      const requests = await serverApi<RequestsPayload>(event, "/requests?status=all");
      request = requests.items.find((item) => item.id === requestId) ?? null;
    }

    let presetCustomer: CustomerDetail | null = null;
    if (customerId) {
      try {
        presetCustomer = await serverApi<CustomerDetail>(event, `/customers/${customerId}`);
      } catch (error) {
        if (error instanceof ServerApiError && (error.status === 400 || error.status === 404)) {
          presetCustomer = null;
        } else {
          throw error;
        }
      }
    }

    return { plots: plots.items, customers: customers.items, reference, request, presetCustomer, plotId, customerId, requestId };
  } catch (error) {
    asHttpError(error);
  }
};

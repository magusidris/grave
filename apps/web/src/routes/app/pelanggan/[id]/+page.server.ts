import { asHttpError, serverApi } from "$lib/server/api";
import type { CustomerDetail, ReferenceData } from "$lib/types";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  try {
    const [detail, reference] = await Promise.all([
      serverApi<CustomerDetail>(event, `/customers/${event.params.id}`),
      serverApi<ReferenceData>(event, "/reference"),
    ]);
    return { detail, reference };
  } catch (error) {
    asHttpError(error);
  }
};

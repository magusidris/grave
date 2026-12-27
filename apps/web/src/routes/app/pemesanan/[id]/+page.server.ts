import { asHttpError, serverApi } from "$lib/server/api";
import type { OrderDetail } from "$lib/types";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  try {
    const detail = await serverApi<OrderDetail>(event, `/orders/${event.params.id}`);
    return { detail };
  } catch (error) {
    asHttpError(error);
  }
};

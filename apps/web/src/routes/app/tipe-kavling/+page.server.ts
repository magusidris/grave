import { asHttpError, serverApi } from "$lib/server/api";
import type { PlotTypeItem } from "$lib/types";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  try {
    const result = await serverApi<{ items: PlotTypeItem[] }>(event, "/plot-types");
    return { items: result.items };
  } catch (error) {
    asHttpError(error);
  }
};

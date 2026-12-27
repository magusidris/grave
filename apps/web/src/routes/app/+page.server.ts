import { asHttpError, serverApi } from "$lib/server/api";
import type { DashboardData } from "$lib/types";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  try {
    const dashboard = await serverApi<DashboardData>(event, "/dashboard");
    return { dashboard };
  } catch (error) {
    asHttpError(error);
  }
};

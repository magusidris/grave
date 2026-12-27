import { asHttpError, serverApi } from "$lib/server/api";
import type { ReferenceData } from "$lib/types";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  try {
    const reference = await serverApi<ReferenceData>(event, "/reference");
    return { reference };
  } catch (error) {
    asHttpError(error);
  }
};

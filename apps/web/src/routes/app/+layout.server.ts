import { redirect } from "@sveltejs/kit";
import type { LayoutServerLoad } from "./$types";

export const load: LayoutServerLoad = async ({ locals }) => {
  if (!locals.user || !locals.site) throw redirect(303, "/masuk");
  return { user: locals.user, site: locals.site };
};

import { Elysia } from "elysia";
import { sql } from "../db/client";
import { requireUser } from "../middleware/auth";

export const referenceRoutes = new Elysia({ tags: ["reference"] }).get("/reference", async ({ request }) => {
  await requireUser(request);
  const [degrees, identityTypes, relationships, banks, paymentMethods, provinces, cities, districts] = await Promise.all([
    sql<{ id: number; name: string }[]>`select id, name from degrees order by id`,
    sql<{ id: number; name: string }[]>`select id, name from identity_types order by id`,
    sql<{ id: number; name: string }[]>`select id, name from relationships order by id`,
    sql<{ id: number; name: string; short_name: string }[]>`select id, name, short_name from banks order by name`,
    sql<{ id: number; code: string; name: string }[]>`
      select id, code, name from payment_methods where is_active order by id`,
    sql<{ id: number; name: string }[]>`select id, name from provinces order by name`,
    sql<{ id: number; province_id: number; name: string }[]>`select id, province_id, name from cities order by name`,
    sql<{ id: number; city_id: number; name: string }[]>`select id, city_id, name from districts order by name`,
  ]);
  return { degrees, identityTypes, relationships, banks, paymentMethods, provinces, cities, districts };
});
